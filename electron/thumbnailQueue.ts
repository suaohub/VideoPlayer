import { getDb } from './db';
import { recordThumbnailFailure, clearThumbnailFailure } from './thumbnailFailures';
import { buildThumbnailAsync, isValidThumbnailFile, thumbnailFilePathFromUrl, VideoMetadata } from './thumbnail';
import * as fs from 'fs';
import * as os from 'os';
import { isAudioFile, isTextFile, isComicExt, VIDEO_EXTS } from './media';
import { probeMediaMetadata, MediaMetadata } from './mediaMetadata';

// 缩略图后台生成队列：限并发、非阻塞，逐个生成后更新 DB 并通过事件通知渲染进程。

export interface ThumbnailReadyPayload {
  id: number;
  thumbnail_path: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
}

export interface ThumbnailProgress {
  batchId: number;
  done: number;
  completed: number;
  failed: number;
  skipped: number;
  total: number;
  active: number;
  pending: number;
  paused: boolean;
  boosted: boolean;
  finished: boolean;
}

// 事件回调由 main.ts 注册（解耦，队列不直接依赖 BrowserWindow）
type ReadyListener = (payload: ThumbnailReadyPayload) => void;
type ProgressListener = (progress: ThumbnailProgress) => void;
export interface MediaMetadataReadyPayload extends MediaMetadata { id: number; }
type MetadataListener = (payload: MediaMetadataReadyPayload) => void;

let onReady: ReadyListener | null = null;
let onProgress: ProgressListener | null = null;
let onMetadataReady: MetadataListener | null = null;

export function setThumbnailListeners(ready: ReadyListener, progress: ProgressListener, metadataReady?: MetadataListener) {
  onReady = ready;
  onProgress = progress;
  onMetadataReady = metadataReady ?? null;
}

// 缩略图属于后台任务，不能与 mpv 播放争抢磁盘、CPU 和解码器。
// 单个 ffmpeg 任务仍然受控，避免把播放和磁盘 IO 压满；在常见 8 核机器上
// 从 2 路提高到 4 路，首屏批量出图速度明显更快，低配机器仍保持 2 路。
const CONCURRENCY = Math.min(4, Math.max(2, Math.floor((os.cpus().length || 4) / 2)));
let boostMode = false;

export function setThumbnailGenerationBoost(value: boolean) {
  boostMode = value;
  // Apply the new limit to the existing queue immediately, without re-enqueuing failed items.
  pump();
  emitProgress();
}

// 待处理队列（去重：已在队列或处理中的 id 不重复加入）
const pending: number[] = [];
const queued = new Set<number>();
// 本轮进程中已经确认无法生成的记录不再被“刷新媒体库”反复加入队列。
// 手动点击健康中心的“生成预览”会显式清除这组阻塞记录并重试。
const blocked = new Map<number, 'missing' | 'failed' | 'skip'>();
let active = 0;
let paused = false;
let playbackActive = false;
const thumbnailControllers = new Set<AbortController>();
const batchControllers = new Set<AbortController>();

// 与导入等操作的 paused 独立，避免其他任务结束时意外解除播放保护。
export function setPlaybackIoActive(value: boolean) {
  playbackActive = value;
  if (value) {
    for (const controller of thumbnailControllers) controller.abort();
    for (const controller of batchControllers) controller.abort();
  }
  emitProgress();
  metadataBatch?.emit();
  if (!value) pump();
}
export interface MetadataGenerationProgress { total: number; completed: number; failed: number; active: number; done: boolean; paused: boolean; }
interface MetadataBatch { total: number; completion: Promise<{ total: number; completed: number; failed: number }>; listeners: Set<(progress: MetadataGenerationProgress) => void>; emit: () => void; }
let metadataBatch: MetadataBatch | null = null;


// Explicit health-center action: retry missing video codecs without idle delays.
export function generateMetadataFullSpeed(onProgress?: (progress: MetadataGenerationProgress) => void) {
  if (metadataBatch) {
    if (onProgress) metadataBatch.listeners.add(onProgress);
    return metadataBatch;
  }
  const db = getDb();
  const rows = db.prepare(`SELECT id, path, size, mtime FROM videos
    WHERE (metadata_scanned_at IS NULL OR video_codec IS NULL OR video_codec = '' OR duration IS NULL OR width IS NULL OR height IS NULL)
      AND LOWER(ext) IN (${[...VIDEO_EXTS].map(() => '?').join(',')})`)
    .all(...VIDEO_EXTS) as Array<{ id: number; path: string; size: number; mtime: number }>;
  let index = 0;
  const retryRows: typeof rows = [];
  let completed = 0;
  let failed = 0;
  let active = 0;
  const listeners = new Set(onProgress ? [onProgress] : []);
  const emit = (done = false) => {
    const progress = { total: rows.length, completed, failed, active, done, paused: playbackActive && !done };
    for (const listener of listeners) listener(progress);
  };
  emit(rows.length === 0);
  const completion = Promise.resolve().then(async () => {
    const update = db.prepare(`UPDATE videos SET video_codec = ?, video_bit_depth = ?, audio_codec = ?,
      audio_channels = ?, audio_channel_layout = ?, metadata_scanned_at = ?,
      duration = COALESCE(?, duration), width = COALESCE(?, width), height = COALESCE(?, height), aspect_ratio = COALESCE(?, aspect_ratio)
      WHERE id = ? AND path = ? AND size IS ? AND mtime IS ?`);
    await Promise.all(Array.from({ length: Math.min(rows.length, Math.max(1, Math.min(8, os.cpus().length))) }, async () => {
      while (index < rows.length || retryRows.length > 0) {
        while (playbackActive) await new Promise(resolve => setTimeout(resolve, 250));
        const row = retryRows.shift() ?? rows[index++];
        if (!row) break;
        const controller = new AbortController();
        batchControllers.add(controller);
        active++;
        emit();
        try {
          const metadata = await probeMediaMetadata(row.path, controller.signal);
          if (controller.signal.aborted) { retryRows.push(row); continue; }
          if (!metadata?.video_codec) { failed++; continue; }
          const result = update.run(metadata.video_codec, metadata.video_bit_depth, metadata.audio_codec,
            metadata.audio_channels, metadata.audio_channel_layout, Date.now(), metadata.duration, metadata.width, metadata.height,
            metadata.aspect_ratio, row.id, row.path, row.size, row.mtime);
          if (!result.changes) { failed++; continue; }
          completed++;
          onMetadataReady?.({ id: row.id, ...metadata });
        } catch {
          if (controller.signal.aborted) retryRows.push(row);
          else failed++;
        }
        finally { batchControllers.delete(controller); active--; emit(); }
      }
    }));
    return { total: rows.length, completed, failed };
  }).finally(() => {
    emit(true);
    metadataBatch = null;
  });
  metadataBatch = { total: rows.length, completion, listeners, emit };
  return metadataBatch;
}

// 进度统计（一轮批次内累计）
let doneCount = 0;
let totalCount = 0;
let batchId = 0;
let completedCount = 0;
let failedCount = 0;
let skippedCount = 0;

// 把一批视频 id 加入队列。priorityIds 里的排到最前（首屏优先出图）。
export function enqueueThumbnails(ids: number[], priorityIds: number[] = []) {
  const prioritySet = new Set(priorityIds);
  // 优先项在前，其余在后
  const ordered = [
    ...ids.filter((id) => prioritySet.has(id)),
    ...ids.filter((id) => !prioritySet.has(id)),
  ];

  for (const id of ordered) {
    if (queued.has(id)) continue;
    if (blocked.has(id)) continue;
    if (active === 0 && pending.length === 0 && doneCount === totalCount) {
      batchId++;
      doneCount = totalCount = completedCount = failedCount = skippedCount = 0;
    }
    queued.add(id);
    pending.push(id);
    totalCount++;
  }

  emitProgress();
  pump();
}

// 强制将指定视频重新加入缩略图队列（例如裁剪覆盖原片后自动重建缩略图）。
export function requeueThumbnails(ids: number[]) {
  const uniqueIds = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return;
  for (const id of uniqueIds) {
    blocked.delete(id);
  }
  enqueueThumbnails(uniqueIds, uniqueIds);
}

export function getThumbnailProgress(): ThumbnailProgress {
  return { batchId, done: doneCount, completed: completedCount, failed: failedCount, skipped: skippedCount,
    total: totalCount, active, pending: pending.length, paused: paused || playbackActive, boosted: boostMode,
    finished: totalCount > 0 && doneCount === totalCount && active === 0 && pending.length === 0 };
}

function emitProgress() {
  onProgress?.(getThumbnailProgress());
}

function pump() {
  if (paused || playbackActive) return;
  const concurrency = boostMode ? Math.min(8, Math.max(1, os.cpus().length || CONCURRENCY)) : CONCURRENCY;
  while (!paused && !playbackActive && active < concurrency && pending.length > 0) {
    const id = pending.shift()!;
    const controller = new AbortController();
    thumbnailControllers.add(controller);
    active++;
    let outcome: ThumbnailOutcome = 'failed';
    processOne(id, controller.signal).then((result) => { outcome = result; }).catch((error) => {
      console.warn('[thumbnailQueue] unexpected failure:', id, error);
    }).finally(() => {
      active--;
      thumbnailControllers.delete(controller);
      if (controller.signal.aborted) pending.unshift(id);
      else {
        queued.delete(id);
        doneCount++;
        if (outcome === 'completed') completedCount++;
        else if (outcome === 'failed') failedCount++;
        else skippedCount++;
      }
      if (active === 0 && pending.length === 0) boostMode = false;
      emitProgress();
      pump();
    });
  }
  emitProgress();
}

// 播放期间暂停启动新的缩略图任务，已运行任务会自然结束。
export function setThumbnailGenerationPaused(value: boolean) {
  paused = value;
  emitProgress();
  if (!paused) pump();
}

type ThumbnailOutcome = 'completed' | 'failed' | 'skipped';

async function processOne(id: number, signal: AbortSignal): Promise<ThumbnailOutcome> {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT path, size, mtime, ext, thumbnail_path, duration, width, height, aspect_ratio
      FROM videos WHERE id = ?
    `)
    .get(id) as {
      path: string;
      size: number | null;
      mtime: number | null;
      ext: string | null;
      thumbnail_path: string | null;
      duration: number | null;
      width: number | null;
      height: number | null;
      aspect_ratio: number | null;
    } | undefined;
  if (!row) return 'skipped';

  // 音频/文本没有视频画面，漫画缩略图直接指向首图，都不启动 ffmpeg 生成缩略图。
  // 记录为 skip，避免刷新扫描时每次都把这些记录重新计入缩略图队列。
  if (isAudioFile(row.path) || isTextFile(row.path) || isComicExt(row.ext)) {
    blocked.set(id, 'skip');
    return 'skipped';
  }

  // 已有缩略图且文件仍在磁盘上：跳过（不重跑 ffprobe/ffmpeg，也不重复发事件）。
  // 覆盖重开补图 + 重新导入已导入文件夹两种场景。
  if (row.thumbnail_path) {
    const file = thumbnailFilePathFromUrl(row.thumbnail_path);
    if (file && isValidThumbnailFile(file)) return 'skipped';
  }

  // 源视频当前够不着（比如所在磁盘/移动硬盘没挂载）：跳过，不 probe、不跑 ffmpeg。
  // 这类视频 thumbnail_path 仍为 NULL，下次盘插回来重启时会自然重试生成。
  if (!fs.existsSync(row.path)) {
    blocked.set(id, 'missing');
    recordThumbnailFailure(row.path, '源文件不存在或无法访问，请检查文件路径及磁盘连接。');
    return 'failed';
  }

  try {
    // 健康中心补图时直接复用数据库里的媒体信息，避免为了生成一张图再次启动 ffprobe。
    // 新导入文件只有在元数据缺失时才需要探测。
    const storedMetadata: VideoMetadata = {
      duration: row.duration,
      width: row.width,
      height: row.height,
      aspect_ratio: row.aspect_ratio,
    };
    const thumb = await buildThumbnailAsync(row.path, storedMetadata, { signal });
    signal.throwIfAborted();
    if (!thumb.thumbnail_path) {
      blocked.set(id, 'failed');
      recordThumbnailFailure(row.path, '未能生成有效的缩略图。');
      return 'failed';
    }
    const freshThumbUrl = thumb.thumbnail_path.startsWith('thumb://')
      ? `${thumb.thumbnail_path.split(/[?#]/, 1)[0]}?v=${Date.now()}`
      : thumb.thumbnail_path;
    const updated = db.prepare(`
      UPDATE videos
      SET thumbnail_path = COALESCE(?, thumbnail_path),
          duration = COALESCE(?, duration),
          width = COALESCE(?, width),
          height = COALESCE(?, height),
          aspect_ratio = COALESCE(?, aspect_ratio)
      WHERE id = ? AND path = ? AND size IS ? AND mtime IS ?
    `).run(freshThumbUrl, thumb.duration, thumb.width, thumb.height, thumb.aspect_ratio, id, row.path, row.size, row.mtime);
    if (!updated.changes) return 'skipped';

    onReady?.({
      id,
      thumbnail_path: freshThumbUrl,
      duration: thumb.duration,
      width: thumb.width,
      height: thumb.height,
      aspect_ratio: thumb.aspect_ratio,
    });
    blocked.delete(id);
    if (typeof clearThumbnailFailure === 'function') clearThumbnailFailure(row.path);
    return 'completed';
  } catch (error) {
    if (signal.aborted) return 'skipped';
    const current = db.prepare('SELECT path FROM videos WHERE id = ?').get(id) as { path: string } | undefined;
    if (!current || current.path !== row.path) return 'skipped';
    blocked.set(id, 'failed');
    console.warn('[thumbnailQueue] failed for id', id, error);
    recordThumbnailFailure(row.path, error instanceof Error ? error.message : String(error));
    return 'failed';
  }
}

// 把库里「还没生成缩略图」的视频入队（启动补图 / 手动触发用）。
// 只看 thumbnail_path IS NULL：已生成过缩略图的视频不会被重新处理，
// 即使它的 width/height/duration 因为当初 ffprobe 失败而为空——避免每次
// 启动都对同一批视频重跑一遍 ffprobe/ffmpeg（用户明确要求：已生成的重开时不重生成）。
export function enqueueMissingThumbnails(priorityIds: number[] = [], includeBroken = false) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, path, ext, thumbnail_path FROM videos
    WHERE thumbnail_path IS NULL OR thumbnail_path = ''
      OR ${includeBroken ? "(thumbnail_path LIKE 'thumb://%' OR thumbnail_path LIKE 'file:///%')" : '0'}
  `).all() as { id: number; path: string; ext: string | null; thumbnail_path: string | null }[];
  const missing = rows.filter((row) => {
    if (!row.thumbnail_path) return true;
    if (!includeBroken) return false;
    const file = thumbnailFilePathFromUrl(row.thumbnail_path);
    return Boolean(file && !isValidThumbnailFile(file));
  });
  if (includeBroken) {
    for (const row of missing) blocked.delete(row.id);
  }
  const candidateRows = missing.filter((row) => {
    if (isAudioFile(row.path) || isTextFile(row.path) || isComicExt(row.ext)) return false;
    // 健康中心的手动操作明确要求重试失败项；普通刷新不重复堆积同一批失败任务。
    if (blocked.has(row.id)) return false;
    return true;
  });
  enqueueThumbnails(candidateRows.map((row) => row.id), priorityIds);
}
