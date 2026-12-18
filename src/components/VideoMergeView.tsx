import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, type CollisionDetection } from '@dnd-kit/core';
import { ArrowLeft, Film, GripVertical, Layers3, Plus, RotateCcw, Timer } from 'lucide-react';
import { api } from '../api';
import { clipDuration, uniqueMergeVideos, type MergeRequest } from '../mergeGroups';
import { mergePathKey, type MergeInspection, type MergeSourceInfo } from '../mergeOutput';
import type { Video } from '../types';
import { MergeTaskStatus, type MergeTaskStatusProps } from './MergeTaskStatus';
import { VideoMergeLane, type MergeLane, type MergeLaneClip, type MergeSort } from './VideoMergeLane';
import { MergeClipCard } from './VideoMergeSequence';
import './VideoMergeView.css';

const codecFilters = ['全部', 'H.264', 'HEVC', 'AV1'];
const emptyPaths: ReadonlySet<string> = new Set();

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
  // A finished export refreshes the library. Keep the current draft's material set stable.
  const [materialIds] = useState(() => new Set(videos.map(video => video.id)));
  const library = useMemo(() => uniqueMergeVideos(videos).filter(video => materialIds.has(video.id)), [materialIds, videos]);
  const [draft, setDraft] = useState(newDraft);
  const [excludeLong, setExcludeLong] = useState(true);
  const [minutes, setMinutes] = useState(5);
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
    const ensureLane = (id: string) => {
      let lane = byLane.get(id);
      if (!lane) {
        lane = { id, name: draft.names[id] ?? id.replace(/^codec:|^custom:/, ''), sort: draft.sorts[id] ?? 'manual', clips: [], visible: [] };
        byLane.set(id, lane);
      }
      return lane;
    };
    const codecs = new Set(eligible.map(clip => clip.codec));
    for (const codec of [...codecFilters.slice(1).filter(value => codecs.delete(value)), ...codecs].sort((a, b) => {
      const rank = (codec: string) => codecFilters.includes(codec) ? codecFilters.indexOf(codec) : codec === '未知编码' ? 10 : 5;
      return rank(a) - rank(b) || a.localeCompare(b, 'zh-CN');
    })) ensureLane(codecLaneId(codec));
    for (const id of draft.custom) ensureLane(id);
    for (const clip of eligible) ensureLane(draft.assignments[clip.video.id] ?? codecLaneId(clip.codec)).clips.push(clip);
    for (const lane of byLane.values()) {
      if (lane.sort === 'duration') lane.clips.sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity));
      else if (lane.sort === 'size') lane.clips.sort((a, b) => (b.video.size || 0) - (a.video.size || 0));
      else if (draft.order[lane.id]) {
        const rank = new Map(draft.order[lane.id].map((id, index) => [id, index]));
        lane.clips.sort((a, b) => (rank.get(a.video.id) ?? Infinity) - (rank.get(b.video.id) ?? Infinity));
      }
      lane.visible = codecFilter === '全部' ? lane.clips : lane.clips.filter(clip => clip.codec === codecFilter);
    }
    return [...byLane.values()];
  }, [eligible, draft, codecFilter]);

  const moveClip = (id: number, fromId: string, toId: string, beforeId?: number) => {
    if (id === beforeId) return;
    const from = lanes.find(lane => lane.id === fromId), to = lanes.find(lane => lane.id === toId);
    if (!from || !to) return;
    const fromIds = from.clips.map(clip => clip.video.id);
    const toIds = to.clips.map(clip => clip.video.id);
    if (!fromIds.includes(id)) return;
    const fromOrder = fromIds.filter(value => value !== id);
    const toOrder = from === to ? fromOrder : toIds;
    const position = beforeId == null ? toIds.length : toIds.indexOf(beforeId);
    if (position < 0) return;
    toOrder.splice(position, 0, id);
    setDraft(previous => {
      const order = { ...previous.order };
      // Retain the relative order of clips that are currently excluded.
      const affected = from === to ? [[toId, toOrder, toIds]] as const : [[fromId, fromOrder, fromIds], [toId, toOrder, toIds]] as const;
      for (const [lane, sequence, visibleIds] of affected) {
        const replaced = new Set(visibleIds);
        const hidden = (order[lane] ?? []).filter(value => !replaced.has(value) && value !== id);
        order[lane] = [...sequence, ...hidden];
      }
      return { ...previous, assignments: { ...previous.assignments, [id]: toId }, order,
        sorts: { ...previous.sorts, [fromId]: 'manual', [toId]: 'manual' } };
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

  const dragged = active == null ? undefined : eligible.find(clip => clip.video.id === active);
  const finishDrag = () => { setActive(null); setOver(null); };

  return <section className="merge-view" aria-label="视频合并工作台" hidden={hidden}>
    <header className="merge-workbench-head">
      <h1><Layers3 size={21} aria-hidden="true" />视频合并</h1>
      <div className="merge-head-actions">
        <MergeTaskStatus {...task} />
        <button type="button" className="merge-exit" onClick={onCancel}><ArrowLeft size={15} />退出合并模式</button>
      </div>
    </header>
    <div className="merge-workbench-tools">
      <div className="merge-filter-options">
        <div className="merge-short-mode">
          <span className="merge-short-badge"><Timer size={14} />短视频模式</span>
          <label className="merge-duration-switch">
            <input type="checkbox" role="switch" checked={excludeLong} onChange={event => setExcludeLong(event.target.checked)} />
            <span className="merge-switch-track" aria-hidden="true" />
            <span>长视频不进入合并</span>
          </label>
          <select aria-label="长视频时长阈值" value={minutes} disabled={!excludeLong} onChange={event => setMinutes(Number(event.target.value))}>
            {[1, 3, 5, 10, 15, 30].map(value => <option key={value} value={value}>{'> ' + value + ' 分钟'}</option>)}
          </select>
          <span className="merge-excluded" role="status">已排除 {longCount} 个</span>
        </div>
        <div className="merge-codec-filters" role="group" aria-label="按视频编码筛选">
          {codecFilters.map(codec => <button key={codec} type="button" aria-pressed={codec === codecFilter}
            onClick={() => setCodecFilter(codec)}>{codec}</button>)}
          {removedCount > 0 && <button type="button" className="merge-restore" onClick={() => setRemoved(new Set())}>恢复已移出的 {removedCount} 个片段</button>}
        </div>
      </div>
      <div className="merge-board-actions">
        <button type="button" disabled={active != null} onClick={() => setDraft(newDraft())}>
          <RotateCcw size={15} />按编码自动重置分组
        </button>
        <button type="button" className="merge-add-lane" disabled={active != null} onClick={addGroup}><Plus size={17} />新建空白分组</button>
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
          renderClip={clip => <MergeClipCard key={clip.video.id} video={clip.video} laneId={lane.id} codec={clip.codec}
            duration={clip.duration} width={clip.source?.width ?? clip.video.width} height={clip.source?.height ?? clip.video.height}
            dropTarget={over?.clip === clip.video.id && clip.video.id !== active}
            onPlay={() => onPlay(clip.video, lane.clips.map(item => item.video))}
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
        {!eligible.some(clip => codecFilter === '全部' || clip.codec === codecFilter) && !draft.custom.length &&
          <div className="merge-board-empty"><Film size={26} strokeWidth={1.5} /><strong>没有符合筛选条件的视频</strong></div>}
      </div>
      {createPortal(<DragOverlay zIndex={2000} dropAnimation={null} style={{ pointerEvents: 'none' }}>
        {dragged && <div className="merge-drag-overlay"><GripVertical size={17} /><span>{dragged.video.name}</span></div>}
      </DragOverlay>, document.body)}
    </DndContext>
  </section>;
}
