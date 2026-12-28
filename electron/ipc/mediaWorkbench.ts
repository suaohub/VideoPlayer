import { app, dialog, ipcMain } from 'electron';
import { existsSync } from 'fs';
import { stat as statAsync } from 'fs/promises';
import { basename, isAbsolute, join, resolve } from 'path';
import type { MergeOutputSettings } from '../../src/mergeOutput';
import type { CompressSettings, TrimBatchRequest, TrimScanOptions } from '../../src/types';
import { compressVideoFile } from '../compress';
import { getDb } from '../db';
import {
  cancelDuplicateScanTask,
  getDuplicateScanState,
  setDuplicateGroupIgnoredTask,
  startDuplicateScanTask,
  syncDuplicateScanMarkedIds,
} from '../duplicateScanTask';
import { measureFileStorage } from '../fileStorage';
import { getHoverPreviewSprite } from '../hoverPreview';
import { executeIntroOutroTrimBatch, scanIntroOutroGroups } from '../introOutroTrim';
import { logError } from '../logger';
import { resolveBinary, resolveHevcFfmpegCandidates } from '../mediaTools';
import { chooseMergeOutput, inspectMergeSources, mergeVideoFiles, validateMergePaths } from '../merge';
import { invalidateLibraryPathCache } from '../pathGuard';
import {
  clearVideoSkipMarkers,
  getFileAnalysis,
  getVideoSkipMarkersByPaths,
  markMergedSourcesForDeletion,
  saveVideoSkipMarkers,
} from '../queries';
import { importFiles } from '../scanner';
import { registerBackgroundTaskCanceler, upsertBackgroundTask } from '../taskManager';
import { normalizeComparePathKey, type IpcContext } from './context';

function getToolRoots(defaultUserData: string): string[] {
  const appDataUserData = process.env.APPDATA ? join(process.env.APPDATA, 'videoplayer') : '';
  return [
    app.isPackaged ? process.resourcesPath : app.getAppPath(),
    app.getPath('userData'),
    defaultUserData,
    appDataUserData,
  ];
}

export function registerMediaWorkbenchIpc(ctx: IpcContext): void {
  // ---------- 视频合并 ----------
  ipcMain.handle('select-merge-output-folder', async (_event, defaultPath?: string) => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: '选择合并视频的保存目录',
      defaultPath,
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle('mark-merged-sources-for-deletion', async (_event, sources: { id: number; path: string }[], outputPath: string) => {
    try {
      if (!(await statAsync(outputPath).catch(() => null))?.isFile()) throw new Error('找不到合并成品，未移入原片');
      return { success: true, count: markMergedSourcesForDeletion(sources) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('inspect-merge-sources', async (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.length > 500 || paths.some(p => typeof p !== 'string' || !isAbsolute(p))) {
      throw new Error('视频路径无效，单次最多检查 500 个片段');
    }
    return inspectMergeSources([...new Set(paths)], resolveBinary('ffprobe'));
  });

  ipcMain.handle('cancel-merge', (event) => {
    if (ctx.activeTasks.merge?.sender === event.sender) ctx.activeTasks.merge.controller.abort();
  });

  ipcMain.handle('merge-videos', async ({ sender }, videoPaths: string[], _totalDuration?: number, protectedPaths?: string[], outputName?: string, outputDirectory?: string, outputSettings?: MergeOutputSettings) => {
    if (!ctx.getMainWindow()) return { success: false, error: '窗口未就绪' };
    if (ctx.activeTasks.merge) return { success: false, error: '已有视频合并任务正在进行' };
    const controller = new AbortController();
    const abort = () => controller.abort();
    ctx.activeTasks.merge = { sender, controller };
    registerBackgroundTaskCanceler('video-merge', abort);
    upsertBackgroundTask({
      id: 'video-merge',
      kind: 'merge',
      title: '视频合并',
      detail: `共 ${videoPaths.length} 个片段`,
      status: 'running',
      progress: 0,
      canNavigate: true,
    }, true);
    sender.once('destroyed', abort);
    try {
      const paths = await validateMergePaths(videoPaths, controller.signal);
      if (protectedPaths !== undefined && (!Array.isArray(protectedPaths) || protectedPaths.some(p => typeof p !== 'string' || !p.trim()))) {
        throw new Error('视频路径无效');
      }
      const nextOutput = () => chooseMergeOutput(paths, outputName, outputDirectory);
      const systemFfmpeg = resolveBinary('ffmpeg');
      const hevcFfmpegCandidates = resolveHevcFfmpegCandidates(getToolRoots(ctx.defaultUserData));
      if (systemFfmpeg && existsSync(systemFfmpeg)) hevcFfmpegCandidates.push(systemFfmpeg);
      const uniqueFfmpegCandidates = [...new Set(hevcFfmpegCandidates)];
      const mergeFfmpeg = uniqueFfmpegCandidates[0] ?? systemFfmpeg;
      console.info('[merge] FFmpeg candidates:', uniqueFfmpegCandidates);
      const output = await mergeVideoFiles(paths, await nextOutput(), {
        ffmpeg: mergeFfmpeg,
        ffprobe: resolveBinary('ffprobe'),
        hevcFfmpegCandidates: uniqueFfmpegCandidates,
        protectedPaths: protectedPaths ?? paths,
        noOverwrite: true,
        signal: controller.signal,
        nextOutput,
        outputSettings,
        onProgress: (ratio, info) => {
          if (!sender.isDestroyed()) sender.send('merge-progress', ratio, info);
          const phaseLabel = info?.note || info?.phase || `共 ${videoPaths.length} 个片段`;
          upsertBackgroundTask({
            id: 'video-merge',
            kind: 'merge',
            title: '视频合并',
            detail: phaseLabel,
            status: 'running',
            progress: Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : null,
          });
        },
      });
      let warning: string | undefined;
      try {
        importFiles([output]);
        invalidateLibraryPathCache();
        if (!sender.isDestroyed()) sender.send('import-done');
      } catch (error) {
        warning = '合并文件已保存，但导入媒体库失败：' + String(error);
      }
      upsertBackgroundTask({
        id: 'video-merge',
        kind: 'merge',
        title: '视频合并',
        detail: basename(output),
        status: 'completed',
        progress: 1,
      }, true);
      return { success: true, path: output, warning };
    } catch (error) {
      if (controller.signal.aborted) {
        upsertBackgroundTask({ id: 'video-merge', kind: 'merge', title: '视频合并', detail: '已取消', status: 'canceled', progress: null }, true);
        return { success: false, canceled: true };
      }
      logError('merge', 'Video merge failed', error);
      upsertBackgroundTask({
        id: 'video-merge',
        kind: 'merge',
        title: '视频合并',
        detail: error instanceof Error ? error.message : String(error),
        status: 'failed',
        progress: null,
      }, true);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      sender.removeListener('destroyed', abort);
      registerBackgroundTaskCanceler('video-merge', null);
      ctx.activeTasks.merge = null;
    }
  });

  // ---------- 视频高画质压缩与双画面对比 ----------
  ipcMain.handle('cancel-compress', async () => {
    ctx.activeTasks.compress?.abort();
  });

  ipcMain.handle('compress-video', async (event, videoId: number, videoPath: string, settings: CompressSettings) => {
    if (ctx.activeTasks.compress) return { success: false, error: '当前已有压缩任务正在进行，请等待完成或先取消' };
    const controller = new AbortController();
    ctx.activeTasks.compress = controller;
    const sender = event.sender;
    const abort = () => controller.abort();
    const compressFileName = basename(videoPath);
    registerBackgroundTaskCanceler('video-compress', abort);
    upsertBackgroundTask({
      id: 'video-compress',
      kind: 'compress',
      title: '视频高画质压缩',
      detail: compressFileName,
      status: 'running',
      progress: 0,
      canNavigate: true,
    }, true);
    sender.once('destroyed', abort);
    try {
      const hevcFfmpegCandidates = resolveHevcFfmpegCandidates(getToolRoots(ctx.defaultUserData));
      const systemFfmpeg = resolveBinary('ffmpeg');
      const result = await compressVideoFile(videoPath, {
        ffmpeg: systemFfmpeg,
        ffprobe: resolveBinary('ffprobe'),
        hevcFfmpegCandidates,
        settings,
        signal: controller.signal,
        onProgress: (ratio, info) => {
          if (!sender.isDestroyed()) sender.send('compress-progress', ratio, info);
          upsertBackgroundTask({
            id: 'video-compress',
            kind: 'compress',
            title: '视频高画质压缩',
            detail: info?.phase ? `${compressFileName} · ${info.phase}` : compressFileName,
            status: 'running',
            progress: Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : null,
          });
        },
      });
      if (result.success && !result.skipped && result.path) {
        ctx.allowedComparePaths.add(normalizeComparePathKey(videoPath));
        ctx.allowedComparePaths.add(normalizeComparePathKey(result.path));
        let warning: string | undefined;
        try {
          importFiles([result.path]);
          invalidateLibraryPathCache();
          if (!sender.isDestroyed()) sender.send('import-done');
        } catch (error) {
          warning = '压缩文件已保存，但导入媒体库失败：' + String(error);
        }
        if (settings.originalAction === 'mark_delete' && Number.isFinite(videoId)) {
          try {
            markMergedSourcesForDeletion([{ id: videoId, path: videoPath }]);
          } catch (error) {
            warning = [warning, '原视频移入回收站失败：' + String(error)].filter(Boolean).join('；');
          }
        }
        upsertBackgroundTask({
          id: 'video-compress',
          kind: 'compress',
          title: '视频高画质压缩',
          detail: `${compressFileName} 已完成`,
          status: 'completed',
          progress: 1,
        }, true);
        return { ...result, warning };
      }
      upsertBackgroundTask({
        id: 'video-compress',
        kind: 'compress',
        title: '视频高画质压缩',
        detail: result.canceled ? '已取消' : (result.error ?? `${compressFileName} 已跳过`),
        status: result.canceled ? 'canceled' : result.success ? 'completed' : 'failed',
        progress: result.success ? 1 : null,
      }, true);
      return result;
    } catch (error) {
      if (controller.signal.aborted) {
        upsertBackgroundTask({ id: 'video-compress', kind: 'compress', title: '视频高画质压缩', detail: '已取消', status: 'canceled', progress: null }, true);
        return { success: false, canceled: true };
      }
      logError('compress', 'Video compression failed', error);
      upsertBackgroundTask({
        id: 'video-compress',
        kind: 'compress',
        title: '视频高画质压缩',
        detail: error instanceof Error ? error.message : String(error),
        status: 'failed',
        progress: null,
      }, true);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      sender.removeListener('destroyed', abort);
      registerBackgroundTaskCanceler('video-compress', null);
      ctx.activeTasks.compress = null;
    }
  });

  ipcMain.handle('allow-compare-paths', async (_event, paths: string[]) => {
    if (!Array.isArray(paths)) return { success: false, count: 0 };
    const stmt = getDb().prepare('SELECT 1 FROM videos WHERE path = ? COLLATE NOCASE LIMIT 1');
    let count = 0;
    for (const rawPath of paths) {
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
      const resolved = resolve(rawPath);
      if (stmt.get(rawPath) || stmt.get(resolved)) {
        ctx.allowedComparePaths.add(normalizeComparePathKey(resolved));
        count += 1;
      }
    }
    return { success: count > 0, count };
  });

  // ---------- 文件分析、悬停预览、重复查重 ----------
  ipcMain.handle('get-file-analysis', async () => {
    return measureFileStorage(getFileAnalysis() as import('../../src/fileAnalysis').FileAnalysisData);
  });

  ipcMain.handle('get-hover-preview', async (_event, videoId: number) => {
    try {
      return await getHoverPreviewSprite(videoId);
    } catch (error) {
      console.error('[get-hover-preview] failed:', error);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('cancel-duplicate-scan', async () => {
    cancelDuplicateScanTask();
  });

  ipcMain.handle('get-duplicate-scan-state', () => getDuplicateScanState());

  ipcMain.handle('sync-duplicate-scan-marked', (_event, videoIds: number[]) => {
    if (Array.isArray(videoIds)) syncDuplicateScanMarkedIds(videoIds);
  });

  ipcMain.handle('set-duplicate-group-ignored', (_event, groupKey: string, paths: string[], ignored: boolean) => {
    if (typeof groupKey === 'string' && groupKey.trim()) {
      setDuplicateGroupIgnoredTask(groupKey, Array.isArray(paths) ? paths : [], Boolean(ignored));
    }
  });

  ipcMain.handle('scan-duplicate-videos', async (_event, forceRestart = false) => {
    return startDuplicateScanTask(Boolean(forceRestart));
  });

  // ---------- 片头片尾智能识别、无损跳过与批量裁剪 ----------
  ipcMain.handle('cancel-intro-outro-scan', () => {
    ctx.activeTasks.trimScan?.abort();
  });

  ipcMain.handle('scan-intro-outro-groups', async (event, options: TrimScanOptions) => {
    if (ctx.activeTasks.trimScan) {
      ctx.activeTasks.trimScan.abort();
    }
    const controller = new AbortController();
    ctx.activeTasks.trimScan = controller;
    const sender = event.sender;
    const onDestroyed = () => controller.abort();
    registerBackgroundTaskCanceler('trim-scan', onDestroyed);
    upsertBackgroundTask({
      id: 'trim-scan',
      kind: 'trim',
      title: '片头片尾智能识别',
      detail: '准备扫描视频画面指纹',
      status: 'running',
      progress: 0,
      canNavigate: true,
    }, true);
    sender.once('destroyed', onDestroyed);
    try {
      const result = await scanIntroOutroGroups(options ?? { scanSide: 'both' }, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!sender.isDestroyed()) sender.send('intro-outro-scan-progress', progress);
          const total = Math.max(1, progress.total);
          upsertBackgroundTask({
            id: 'trim-scan',
            kind: 'trim',
            title: '片头片尾智能识别',
            detail: progress.message || `${progress.current}/${progress.total}`,
            status: 'running',
            progress: progress.total > 0 ? Math.min(1, progress.current / total) : null,
            current: progress.current,
            total: progress.total,
          });
        },
      });
      upsertBackgroundTask({
        id: 'trim-scan',
        kind: 'trim',
        title: '片头片尾智能识别',
        detail: result.canceled ? '已取消' : `已识别 ${result.totalGroups} 组（共 ${result.groupedVideos} 个视频）`,
        status: result.canceled ? 'canceled' : 'completed',
        progress: result.canceled ? null : 1,
      }, true);
      return result;
    } catch (error) {
      upsertBackgroundTask({
        id: 'trim-scan',
        kind: 'trim',
        title: '片头片尾智能识别',
        detail: error instanceof Error ? error.message : String(error),
        status: 'failed',
        progress: null,
      }, true);
      throw error;
    } finally {
      sender.removeListener('destroyed', onDestroyed);
      registerBackgroundTaskCanceler('trim-scan', null);
      if (ctx.activeTasks.trimScan === controller) ctx.activeTasks.trimScan = null;
    }
  });

  ipcMain.handle('cancel-intro-outro-trim-batch', () => {
    ctx.activeTasks.trimBatch?.abort();
  });

  ipcMain.handle('get-video-skip-markers', async (_event, paths: string[]) => {
    try {
      return getVideoSkipMarkersByPaths(Array.isArray(paths) ? paths : []);
    } catch (error) {
      console.error('[get-video-skip-markers] failed:', error);
      return {};
    }
  });

  ipcMain.handle('save-video-skip-markers', async (_event, entries: Array<{ path: string; introSec: number; outroSec: number }>) => {
    try {
      return { success: true, ...saveVideoSkipMarkers(Array.isArray(entries) ? entries : []) };
    } catch (error) {
      console.error('[save-video-skip-markers] failed:', error);
      return { success: false, savedCount: 0, error: String(error) };
    }
  });

  ipcMain.handle('clear-video-skip-markers', async (_event, paths: string[]) => {
    try {
      return { success: true, ...clearVideoSkipMarkers(Array.isArray(paths) ? paths : []) };
    } catch (error) {
      console.error('[clear-video-skip-markers] failed:', error);
      return { success: false, deletedCount: 0, error: String(error) };
    }
  });

  ipcMain.handle('execute-intro-outro-trim-batch', async (event, request: TrimBatchRequest) => {
    if (ctx.activeTasks.trimBatch) {
      ctx.activeTasks.trimBatch.abort();
    }
    const controller = new AbortController();
    ctx.activeTasks.trimBatch = controller;
    const sender = event.sender;
    const onDestroyed = () => controller.abort();
    registerBackgroundTaskCanceler('trim-batch', onDestroyed);
    upsertBackgroundTask({
      id: 'trim-batch',
      kind: 'trim',
      title: '片头片尾批量裁剪',
      detail: `共 ${request.items?.length ?? 0} 个视频`,
      status: 'running',
      progress: 0,
      current: 0,
      total: request.items?.length ?? 0,
      canNavigate: true,
    }, true);
    sender.once('destroyed', onDestroyed);
    try {
      const result = await executeIntroOutroTrimBatch(request, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!sender.isDestroyed()) sender.send('intro-outro-trim-progress', progress);
          const total = Math.max(1, progress.total);
          upsertBackgroundTask({
            id: 'trim-batch',
            kind: 'trim',
            title: '片头片尾批量裁剪',
            detail: `${progress.name}（${progress.current}/${progress.total}）`,
            status: 'running',
            progress: Math.min(1, progress.current / total),
            current: progress.current,
            total: progress.total,
          });
        },
      });
      upsertBackgroundTask({
        id: 'trim-batch',
        kind: 'trim',
        title: '片头片尾批量裁剪',
        detail: result.canceled
          ? '已取消'
          : `成功 ${result.succeeded} / ${result.total}${result.failed > 0 ? `（失败 ${result.failed}）` : ''}`,
        status: result.canceled ? 'canceled' : result.failed > 0 && result.succeeded === 0 ? 'failed' : 'completed',
        progress: result.canceled ? null : 1,
        current: result.succeeded,
        total: result.total,
      }, true);
      return result;
    } finally {
      sender.removeListener('destroyed', onDestroyed);
      registerBackgroundTaskCanceler('trim-batch', null);
      if (ctx.activeTasks.trimBatch === controller) ctx.activeTasks.trimBatch = null;
    }
  });
}
