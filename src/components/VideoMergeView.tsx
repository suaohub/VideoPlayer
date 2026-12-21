import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, type CollisionDetection } from '@dnd-kit/core';
import { ArrowLeft, Film, GripVertical, Layers3, ListPlus, Plus, RotateCcw, Scissors, Timer, Zap } from 'lucide-react';
import { api } from '../api';
import { clipDuration, uniqueMergeVideos, type MergeRequest } from '../mergeGroups';
import { defaultMergeName, normalizeMergeName } from '../mergeNaming';
import { defaultMergeOutput, mergePathKey, planMergeOutput, type MergeInspection, type MergeSourceInfo } from '../mergeOutput';
import type { Video } from '../types';
import { MergeTaskStatus, type MergeTaskStatusProps } from './MergeTaskStatus';
import { MergeDropdown } from './MergeDropdown';
import { VideoMergeLane, type MergeLane, type MergeLaneClip, type MergeSort } from './VideoMergeLane';
import { MergeClipCard } from './VideoMergeSequence';
import './VideoMergeView.css';

const codecFilters = ['全部', 'H.264', 'HEVC', 'AV1'];
const SPLIT_DURATION_OPTIONS = [10, 15, 20, 30, 60] as const;
const SPLIT_COUNT_OPTIONS = [5, 10, 15, 20, 30] as const;
const SPLIT_SIZE_GB_OPTIONS = [1, 2, 4, 8] as const;
const emptyPaths: ReadonlySet<string> = new Set();
type MergeGroupMode = 'codec' | 'lossless';
type MergeSplitMode = 'off' | 'duration' | 'count' | 'size';

function splitClips(clips: MergeLaneClip[], mode: MergeSplitMode, limit: number): MergeLaneClip[][] {
  if (mode === 'off' || limit <= 0 || clips.length <= 2) return [clips];
  const metric = (clip: MergeLaneClip) => (
    mode === 'duration' ? (clip.duration ?? 0)
      : mode === 'size' ? (clip.video.size > 0 ? clip.video.size : 0)
        : 1
  );
  const maxUnit = mode === 'duration' ? limit * 60 : mode === 'size' ? limit * 1024 * 1024 * 1024 : limit;
  const total = clips.reduce((sum, clip) => sum + metric(clip), 0);
  if (total <= maxUnit) return [clips];

  const chunks: MergeLaneClip[][] = [];
  let current: MergeLaneClip[] = [];
  let currentTotal = 0;
  for (const clip of clips) {
    const value = metric(clip);
    if (current.length > 0 && currentTotal + value > maxUnit) {
      chunks.push(current);
      current = [clip];
      currentTotal = value;
    } else {
      current.push(clip);
      currentTotal += value;
    }
  }
  if (current.length > 0) chunks.push(current);
  // 避免最后只剩孤零零的 1 个片段无法合并：尽量从前一卷匀 1 个过来，或并入前一卷。
  if (chunks.length >= 2 && chunks[chunks.length - 1].length === 1) {
    const lastChunk = chunks[chunks.length - 1];
    const prevChunk = chunks[chunks.length - 2];
    if (prevChunk.length >= 3) {
      lastChunk.unshift(prevChunk.pop()!);
    } else {
      prevChunk.push(lastChunk[0]);
      chunks.pop();
    }
  }
  return chunks;
}

function losslessLaneMeta(clip: MergeLaneClip): { id: string; label: string } {
  if (clip.source?.copyKey) {
    const orientation = clip.source.width >= clip.source.height ? '横屏' : '竖屏';
    const fps = Math.round(clip.source.fps);
    return {
      id: `lossless:${clip.source.copyKey}`,
      label: `${clip.codec} ${orientation} ${clip.source.width}×${clip.source.height} ${fps}fps`,
    };
  }
  const w = clip.source?.width ?? clip.video.width;
  const h = clip.source?.height ?? clip.video.height;
  if (w && h) {
    const orientation = w >= h ? '横屏' : '竖屏';
    return {
      id: `lossless:${clip.codec}:${w}x${h}`,
      label: `${clip.codec} ${orientation} ${w}×${h}`,
    };
  }
  return { id: codecLaneId(clip.codec), label: clip.codec };
}

function codecLabel(value: string | null | undefined): string {
  const codec = value?.trim().toLowerCase();
  if (!codec || codec === 'unknown') return '未知编码';
  if (codec === 'h264' || codec === 'h.264' || codec === 'avc' || codec === 'avc1') return 'H.264';
  if (codec === 'hevc' || codec === 'h265' || codec === 'h.265' || codec === 'hvc1' || codec === 'hev1') return 'HEVC';
  return codec.toUpperCase();
}

type InspectionResult = { source: MergeSourceInfo } | { error: string };
const inspectionKey = (video: Video) => JSON.stringify([video.path, video.size, video.mtime]);

interface Draft {
  custom: string[];
  names: Record<string, string>;
  assignments: Record<number, string>;
  order: Record<string, number[]>;
  sorts: Record<string, MergeSort>;
}

const newDraft = (): Draft => ({ custom: [], names: {}, assignments: {}, order: {}, sorts: {} });
const codecLaneId = (codec: string) => 'codec:' + codec;
const hitTest: CollisionDetection = args => {
  const point = args.pointerCoordinates;
  if (!point) return [];
  const target = document.elementFromPoint(point.x, point.y);
  const clip = target?.closest<HTMLElement>('[data-merge-clip]')?.dataset.mergeClip;
  const lane = target?.closest<HTMLElement>('[data-merge-lane]')?.dataset.mergeLane;
  const hits = pointerWithin(args);
  return hits.filter(hit => hit.id === Number(clip) || hit.id === lane)
    .sort((first, second) => Number(typeof first.id === 'string') - Number(typeof second.id === 'string'));
};

export function VideoMergeView({ videos, onMerge, onCancel, onPlay, onChooseOutput, inspectSources = api.inspectMergeSources,
  task = { state: 'idle', count: 0, progress: null }, queuedPaths = emptyPaths, cancelling = false, hidden = false }: {
  videos: Video[];
  onPlay: (video: Video, playlist: Video[]) => void;
  onMerge: (request: MergeRequest) => void;
  onCancel: () => void;
  onChooseOutput?: (currentDirectory?: string) => Promise<string | null>;
  inspectSources?: (paths: string[]) => Promise<MergeInspection>;
  task?: MergeTaskStatusProps;
  queuedPaths?: ReadonlySet<string>;
  cancelling?: boolean;
  hidden?: boolean;
}) {
  // A finished export refreshes the library. Keep the current draft's material set stable
  // while its original clips are still present, but resync if the view mounted before the
  // folder loaded, if previously tracked clips were deleted/moved to trash, or if re-entering
  // after the source set shrank.
  const [materialIds, setMaterialIds] = useState(() => new Set(uniqueMergeVideos(videos).map(video => video.id)));
  const prevHiddenRef = useRef(hidden);
  useEffect(() => {
    const current = uniqueMergeVideos(videos);
    const reopened = prevHiddenRef.current && !hidden;
    prevHiddenRef.current = hidden;
    const currentIds = new Set(current.map(video => video.id));
    if (current.length === 0) {
      setMaterialIds(previous => (previous.size === 0 ? previous : new Set()));
      setRemoved(previous => (previous.size === 0 ? previous : new Set()));
      return;
    }
    setMaterialIds(previous => {
      if (previous.size === 0) return currentIds;
      let overlap = 0;
      for (const id of previous) {
        if (currentIds.has(id)) overlap++;
      }
      if (overlap === 0 || (overlap < 2 && current.length >= 2) || (reopened && overlap < previous.size)) {
        return currentIds;
      }
      return previous;
    });
    setRemoved(previous => {
      if (previous.size === 0) return previous;
      const next = new Set([...previous].filter(id => currentIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [videos, hidden]);
  const library = useMemo(() => uniqueMergeVideos(videos).filter(video => materialIds.has(video.id)), [materialIds, videos]);
  const [draft, setDraft] = useState(newDraft);
  const [excludeLong, setExcludeLong] = useState(true);
  const [minutes, setMinutes] = useState(5);
  const [groupMode, setGroupMode] = useState<MergeGroupMode>('codec');
  const [splitMode, setSplitMode] = useState<MergeSplitMode>('duration');
  const [splitDurationMin, setSplitDurationMin] = useState<number>(20);
  const [splitCountMax, setSplitCountMax] = useState<number>(15);
  const [splitSizeGb, setSplitSizeGb] = useState<number>(4);
  const [codecFilter, setCodecFilter] = useState('全部');
  const [removed, setRemoved] = useState<ReadonlySet<number>>(() => new Set());
  const [inspection, setInspection] = useState<Record<string, InspectionResult>>({});
  const inspectionCache = useRef<Record<string, InspectionResult>>({});
  const probing = useRef(new Set<string>());
  const nextGroup = useRef(1);
  const boardRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [over, setOver] = useState<{ lane: string; clip?: number } | null>(null);
  const sensor = useSensor(PointerSensor, { activationConstraint: { distance: 6 } });

  const probeCandidates = useMemo(() => library.filter(video => !removed.has(video.id)
    && (!excludeLong || (clipDuration(video.duration) ?? 0) <= minutes * 60)), [library, removed, excludeLong, minutes]);

  useEffect(() => {
    if (hidden) return;
    for (const video of probeCandidates) {
      if (probing.current.size >= 2) break;
      const key = inspectionKey(video);
      if (inspection[key] || probing.current.has(key)) continue;
      probing.current.add(key);
      void (async () => {
        let result: InspectionResult;
        try {
          const inspected = await inspectSources([video.path]);
          const source = inspected.sources.find(item => mergePathKey(item.path) === mergePathKey(video.path));
          result = source ? { source } : { error: inspected.failures[0]?.error ?? '未读到视频信息，请重新检查' };
        } catch (error) {
          result = { error: error instanceof Error ? error.message : String(error) };
        }
        probing.current.delete(key);
        inspectionCache.current = { ...inspectionCache.current, [key]: result };
        setInspection(inspectionCache.current);
      })();
    }
  }, [hidden, inspectSources, probeCandidates, inspection]);

  const { eligible, longCount, removedCount } = useMemo(() => {
    const eligible: MergeLaneClip[] = [];
    let longCount = 0, removedCount = 0;
    for (const video of library) {
      const inspected = inspection[inspectionKey(video)];
      const source = inspected && 'source' in inspected ? inspected.source : undefined;
      const duration = clipDuration(source?.duration ?? video.duration);
      if (removed.has(video.id)) removedCount++;
      else if (excludeLong && duration != null && duration > minutes * 60) longCount++;
      else eligible.push({ video, source, duration, codec: codecLabel(source?.codec ?? video.video_codec),
        error: inspected && 'error' in inspected ? inspected.error : undefined });
    }
    return { eligible, longCount, removedCount };
  }, [library, removed, inspection, excludeLong, minutes]);

  const lanes = useMemo(() => {
    const byLane = new Map<string, MergeLane>();
    const defaultLabels = new Map<string, string>();
    const ensureLane = (id: string, fallbackName?: string) => {
      let lane = byLane.get(id);
      if (!lane) {
        const label = fallbackName ?? defaultLabels.get(id) ?? id.replace(/^codec:|^custom:|^lossless:/, '');
        lane = { id, name: draft.names[id] ?? label, sort: draft.sorts[id] ?? 'manual', clips: [], visible: [] };
        byLane.set(id, lane);
      }
      return lane;
    };
    if (groupMode === 'codec') {
      const codecs = new Set(eligible.map(clip => clip.codec));
      for (const codec of [...codecFilters.slice(1).filter(value => codecs.delete(value)), ...codecs].sort((a, b) => {
        const rank = (codec: string) => codecFilters.includes(codec) ? codecFilters.indexOf(codec) : codec === '未知编码' ? 10 : 5;
        return rank(a) - rank(b) || a.localeCompare(b, 'zh-CN');
      })) ensureLane(codecLaneId(codec), codec);
    } else {
      for (const clip of eligible) {
        const meta = losslessLaneMeta(clip);
        defaultLabels.set(meta.id, meta.label);
      }
    }
    for (const id of draft.custom) ensureLane(id);
    for (const clip of eligible) {
      const assigned = draft.assignments[clip.video.id];
      const targetId = assigned ?? (groupMode === 'lossless' ? losslessLaneMeta(clip).id : codecLaneId(clip.codec));
      ensureLane(targetId).clips.push(clip);
    }

    const sortClips = (lane: MergeLane) => {
      if (lane.sort === 'name') {
        lane.clips.sort((a, b) => a.video.name.localeCompare(b.video.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
      } else if (lane.sort === 'mtime') {
        lane.clips.sort((a, b) => (a.video.mtime || 0) - (b.video.mtime || 0));
      } else if (lane.sort === 'duration') {
        lane.clips.sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity));
      } else if (lane.sort === 'size') {
        lane.clips.sort((a, b) => (b.video.size || 0) - (a.video.size || 0));
      } else if (draft.order[lane.id]) {
        const rank = new Map(draft.order[lane.id].map((id, index) => [id, index]));
        lane.clips.sort((a, b) => (rank.get(a.video.id) ?? Infinity) - (rank.get(b.video.id) ?? Infinity));
      }
    };

    const result: MergeLane[] = [];
    const activeSplitLimit = splitMode === 'duration' ? splitDurationMin : splitMode === 'count' ? splitCountMax : splitMode === 'size' ? splitSizeGb : 0;
    for (const lane of byLane.values()) {
      sortClips(lane);
      const isCustom = draft.custom.includes(lane.id);
      const chunks = !isCustom && splitMode !== 'off' ? splitClips(lane.clips, splitMode, activeSplitLimit) : [lane.clips];
      if (chunks.length <= 1) {
        lane.visible = codecFilter === '全部' ? lane.clips : lane.clips.filter(clip => clip.codec === codecFilter);
        result.push(lane);
      } else {
        chunks.forEach((chunkClips, idx) => {
          const partNum = idx + 1;
          const partId = `${lane.id}#part${partNum}`;
          const partName = draft.names[partId] ?? `${lane.name} · 第 ${partNum} 卷`;
          const partLane: MergeLane = {
            id: partId,
            name: partName,
            sort: draft.sorts[partId] ?? lane.sort,
            clips: chunkClips,
            visible: codecFilter === '全部' ? chunkClips : chunkClips.filter(clip => clip.codec === codecFilter),
            volumeSuffix: `_第${partNum}卷`,
          };
          result.push(partLane);
        });
      }
    }
    return result;
  }, [eligible, draft, codecFilter, groupMode, splitMode, splitDurationMin, splitCountMax, splitSizeGb]);

  const moveClip = (id: number, fromId: string, toId: string, beforeId?: number) => {
    if (id === beforeId) return;
    const from = lanes.find(lane => lane.id === fromId), to = lanes.find(lane => lane.id === toId);
    if (!from || !to) return;
    const baseLaneId = (laneId: string) => laneId.replace(/#part\d+$/, '');
    const fromBase = baseLaneId(fromId);
    const toBase = baseLaneId(toId);
    const sameBase = fromBase === toBase;
    const baseClips = (base: string) => lanes.filter(lane => baseLaneId(lane.id) === base).flatMap(lane => lane.clips.map(clip => clip.video.id));
    const fromIds = baseClips(fromBase);
    const toIds = baseClips(toBase);
    if (!fromIds.includes(id)) return;
    const fromOrder = fromIds.filter(value => value !== id);
    const toOrder = sameBase ? fromOrder : toIds;
    const position = beforeId == null ? toOrder.length : toOrder.indexOf(beforeId);
    if (position < 0) return;
    toOrder.splice(position, 0, id);
    setDraft(previous => {
      const order = { ...previous.order };
      // Retain the relative order of clips that are currently excluded.
      const affected = sameBase ? [[toBase, toOrder, toIds]] as const : [[fromBase, fromOrder, fromIds], [toBase, toOrder, toIds]] as const;
      for (const [lane, sequence, visibleIds] of affected) {
        const replaced = new Set(visibleIds);
        const hidden = (order[lane] ?? []).filter(value => !replaced.has(value) && value !== id);
        order[lane] = [...sequence, ...hidden];
      }
      return { ...previous, assignments: { ...previous.assignments, [id]: toBase }, order,
        sorts: { ...previous.sorts, [fromBase]: 'manual', [toBase]: 'manual' } };
    });
  };

  const laneHidden = (lane: MergeLane) => codecFilter !== '全部' && !lane.visible.length
    && !draft.custom.includes(lane.id) && codecLaneId(codecFilter) !== lane.id;

  const retry = (clips: MergeLaneClip[]) => {
    const next = { ...inspectionCache.current };
    for (const clip of clips) delete next[inspectionKey(clip.video)];
    inspectionCache.current = next;
    setInspection(next);
  };

  const addGroup = () => {
    const id = 'custom:分组 ' + nextGroup.current++;
    setDraft(previous => ({ ...previous, custom: [...previous.custom, id] }));
    requestAnimationFrame(() => {
      const board = boardRef.current;
      const lane = board?.querySelector<HTMLElement>('[data-merge-lane="' + id + '"]');
      lane?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      lane?.querySelector('input')?.focus({ preventScroll: true });
    });
  };

  const readyLanes = useMemo(() => {
    return lanes.filter(lane => {
      if (laneHidden(lane) || lane.clips.length < 2 || lane.visible.length === 0) return false;
      if (lane.clips.some(clip => queuedPaths.has(mergePathKey(clip.video.path)))) return false;
      const sources = lane.clips.map(clip => clip.source).filter((item): item is MergeSourceInfo => Boolean(item));
      if (sources.length !== lane.clips.length) return false;
      try {
        const plan = planMergeOutput(sources, defaultMergeOutput());
        return !plan.needsHdrConfirmation;
      } catch {
        return false;
      }
    });
  }, [lanes, queuedPaths, codecFilter, draft.custom]);

  const queueAllReadyLanes = () => {
    if (cancelling || active != null || readyLanes.length === 0) return;
    for (const lane of readyLanes) {
      const videosInLane = lane.clips.map(clip => clip.video);
      const first = videosInLane[0];
      if (!first) continue;
      const base = defaultMergeName(first.name);
      const rawName = lane.volumeSuffix ? base.replace(/\.mp4$/i, `${lane.volumeSuffix}.mp4`) : base;
      let outputName = base;
      try { outputName = normalizeMergeName(rawName); } catch { /* fallback to base */ }
      onMerge({
        videos: videosInLane,
        outputName,
        outputSettings: defaultMergeOutput(),
        label: lane.name.trim() || '未命名分组',
      });
    }
  };

  const visibleLaneCount = lanes.filter(lane => !laneHidden(lane)).length;
  const dragged = active == null ? undefined : eligible.find(clip => clip.video.id === active);
  const finishDrag = () => { setActive(null); setOver(null); };

  return <section className="merge-view" aria-label="视频合并工作台" hidden={hidden}>
    <header className="merge-workbench-head">
      <div className="merge-head-title">
        <div className="merge-head-icon"><Layers3 size={17} aria-hidden="true" /></div>
        <div>
          <h1>视频合并</h1>
          <span className="merge-head-summary">{visibleLaneCount} 个分组 · {eligible.length} 个待合并片段</span>
        </div>
      </div>

      <div className="merge-head-center">
        <div className="merge-segmented" role="group" aria-label="自动分组方式">
          <button type="button" aria-pressed={groupMode === 'codec'} onClick={() => { setGroupMode('codec'); setDraft(newDraft()); }}>按编码</button>
          <button type="button" aria-pressed={groupMode === 'lossless'} onClick={() => { setGroupMode('lossless'); setDraft(newDraft()); }} title="按分辨率、帧率与编码严格分组，优先极速无损直拼"><Zap size={13} />按无损兼容</button>
        </div>

        <div className="merge-segmented merge-codec-filters" role="group" aria-label="按视频编码筛选">
          {codecFilters.map(codec => <button key={codec} type="button" aria-pressed={codec === codecFilter}
            onClick={() => setCodecFilter(codec)}>{codec}</button>)}
        </div>
      </div>

      <div className="merge-head-actions">
        <MergeTaskStatus {...task} />
        {readyLanes.length >= 2 && (
          <button type="button" className="merge-queue-all" disabled={active != null || cancelling} onClick={queueAllReadyLanes} title="将当前所有就绪分组按顺序加入后台合并队列">
            <ListPlus size={15} />全部加入队列 ({readyLanes.length})
          </button>
        )}
        <button type="button" className="merge-add-lane" disabled={active != null} onClick={addGroup}><Plus size={15} />新建分组</button>
        <button type="button" className="merge-exit" onClick={onCancel}><ArrowLeft size={15} />退出</button>
      </div>
    </header>

    <div className="merge-workbench-tools">
      <div className="merge-chip-group merge-short-mode">
        <label className="merge-duration-switch">
          <input type="checkbox" role="switch" checked={excludeLong} onChange={event => setExcludeLong(event.target.checked)} />
          <span className="merge-switch-track" aria-hidden="true" />
          <Timer size={13} className="merge-chip-icon" aria-hidden="true" />
          <span>排除长视频</span>
        </label>
        <MergeDropdown
          label="长视频时长阈值"
          variant="compact"
          value={String(minutes)}
          disabled={!excludeLong}
          options={[1, 3, 5, 10, 15, 30].map(value => ({ value: String(value), label: `> ${value} 分钟` }))}
          onChange={value => setMinutes(Number(value))}
        />
        <span className="merge-excluded" role="status">已排除 {longCount} 个</span>
      </div>

      <div className="merge-chip-group merge-split-mode" title="超过上限的分组会自动顺次切分为多卷，避免单个成品过长或过大">
        <MergeDropdown
          label="自动分卷方式"
          variant="compact"
          icon={<Scissors size={13} />}
          value={splitMode}
          options={[
            { value: 'duration', label: '按时长分卷' },
            { value: 'count', label: '按段数分卷' },
            { value: 'size', label: '按体积分卷' },
            { value: 'off', label: '不分卷' },
          ]}
          onChange={value => setSplitMode(value as MergeSplitMode)}
        />
        {splitMode === 'duration' && (
          <MergeDropdown
            label="单卷最大时长"
            variant="compact"
            value={String(splitDurationMin)}
            options={SPLIT_DURATION_OPTIONS.map(value => ({ value: String(value), label: `≤ ${value} 分钟` }))}
            onChange={value => setSplitDurationMin(Number(value))}
          />
        )}
        {splitMode === 'count' && (
          <MergeDropdown
            label="单卷最大段数"
            variant="compact"
            value={String(splitCountMax)}
            options={SPLIT_COUNT_OPTIONS.map(value => ({ value: String(value), label: `≤ ${value} 段` }))}
            onChange={value => setSplitCountMax(Number(value))}
          />
        )}
        {splitMode === 'size' && (
          <MergeDropdown
            label="单卷最大体积"
            variant="compact"
            value={String(splitSizeGb)}
            options={SPLIT_SIZE_GB_OPTIONS.map(value => ({ value: String(value), label: `≤ ${value} GB` }))}
            onChange={value => setSplitSizeGb(Number(value))}
          />
        )}
      </div>

      <div className="merge-tools-right">
        {removedCount > 0 && (
          <button type="button" className="merge-quiet-action is-accent" onClick={() => setRemoved(new Set())}>
            恢复已移出 ({removedCount})
          </button>
        )}
        <button type="button" className="merge-quiet-action" disabled={active != null} onClick={() => setDraft(newDraft())} title="重置所有手动拖拽与自定义分组">
          <RotateCcw size={13} />按编码自动重置分组
        </button>
      </div>
    </div>
    <DndContext sensors={[sensor]} collisionDetection={hitTest}
      accessibility={{ screenReaderInstructions: { draggable: '聚焦卡片后，上下方向键排序，左右方向键换组，Delete 移出合并。' } }}
      autoScroll={{ canScroll: node => node.classList.contains('merge-board') || node.classList.contains('merge-lane-scroll') }}
      onDragStart={({ active: item }) => setActive(Number(item.id))}
      onDragOver={({ over: item }) => setOver(item?.data.current ? { lane: item.data.current.laneId, clip: typeof item.id === 'number' ? item.id : undefined } : null)}
      onDragCancel={finishDrag}
      onDragEnd={({ active: item, over: target }) => {
        if (item.data.current && target?.data.current)
          moveClip(Number(item.id), item.data.current.laneId, target.data.current.laneId, typeof target.id === 'number' ? target.id : undefined);
        finishDrag();
      }}>
      <div className="merge-board" ref={boardRef} aria-label="视频分组">
        {lanes.map(lane => <VideoMergeLane key={lane.id} lane={lane} dropTarget={over?.lane === lane.id}
          hidden={laneHidden(lane)}
          dragging={active != null} cancelling={cancelling} queuedPaths={queuedPaths}
          onChooseOutput={onChooseOutput} onRetry={retry} onSubmit={onMerge}
          onName={name => setDraft(previous => ({ ...previous, names: { ...previous.names, [lane.id]: name } }))}
          onSort={sort => setDraft(previous => ({ ...previous, sorts: { ...previous.sorts, [lane.id]: sort } }))}
          renderClip={clip => <MergeClipCard key={clip.video.id} video={clip.video} laneId={lane.id} index={lane.clips.indexOf(clip)} codec={clip.codec}
            duration={clip.duration} width={clip.source?.width ?? clip.video.width} height={clip.source?.height ?? clip.video.height}
            dropTarget={over?.clip === clip.video.id && clip.video.id !== active}
            onPlay={() => onPlay(clip.video, lane.clips.map(item => item.video))}
            onRemove={() => setRemoved(previous => new Set([...previous, clip.video.id]))}
            onCardKeyDown={event => {
              if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              const key = event.key;
              if (!['Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) return;
              event.preventDefault();
              event.stopPropagation();
              if (key === 'Delete') {
                setRemoved(previous => new Set([...previous, clip.video.id]));
              } else if (key === 'ArrowUp' || key === 'ArrowDown') {
                const at = lane.visible.indexOf(clip);
                const target = lane.visible[at + (key === 'ArrowUp' ? -1 : 1)];
                if (target) moveClip(clip.video.id, lane.id, lane.id, target.video.id);
              } else {
                const visibleLanes = lanes.filter(item => !laneHidden(item));
                const target = visibleLanes[visibleLanes.indexOf(lane) + (key === 'ArrowLeft' ? -1 : 1)];
                if (!target) return;
                moveClip(clip.video.id, lane.id, target.id);
                requestAnimationFrame(() => boardRef.current?.querySelector<HTMLElement>('[data-merge-clip="' + clip.video.id + '"]')?.focus());
              }
            }} />} />)}
        {!eligible.some(clip => codecFilter === '全部' || clip.codec === codecFilter) && !draft.custom.length && (
          <div className="merge-board-empty">
            <Film size={26} strokeWidth={1.5} />
            <strong>
              {library.length === 0
                ? '当前目录暂无待合并片段'
                : longCount > 0 && excludeLong
                  ? `已有 ${longCount} 个视频因超过 ${minutes} 分钟被隐藏`
                  : '没有符合筛选条件的视频'}
            </strong>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {longCount > 0 && excludeLong && (
                <button type="button" className="merge-quiet-action is-accent" onClick={() => setExcludeLong(false)}>
                  显示全部长视频 ({longCount})
                </button>
              )}
              {codecFilter !== '全部' && (
                <button type="button" className="merge-quiet-action" onClick={() => setCodecFilter('全部')}>
                  显示全部编码
                </button>
              )}
              <button type="button" className="merge-exit" onClick={onCancel}>
                <ArrowLeft size={14} />返回媒体库查看成品
              </button>
            </div>
          </div>
        )}
      </div>
      {createPortal(<DragOverlay zIndex={2000} dropAnimation={null} style={{ pointerEvents: 'none' }}>
        {dragged && <div className="merge-drag-overlay"><GripVertical size={17} /><span>{dragged.video.name}</span></div>}
      </DragOverlay>, document.body)}
    </DndContext>
  </section>;
}
