import { useMemo, useState, type ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { CircleAlert, Combine, Film, FolderOpen, ListOrdered, Loader2, Pencil, Settings2, Zap } from 'lucide-react';
import { durationLabel, formatBytes, type MergeRequest } from '../mergeGroups';
import { defaultMergeName, normalizeMergeName, sourceDirectory } from '../mergeNaming';
import { defaultMergeOutput, mergePathKey, planMergeOutput, type MergeOutputSettings, type MergeSourceInfo } from '../mergeOutput';
import type { Video } from '../types';
import { VideoMergeOutput } from './VideoMergeOutput';
import { MergeDropdown } from './MergeDropdown';

export type MergeSort = 'manual' | 'name' | 'mtime' | 'duration' | 'size';

export interface MergeLaneClip {
  video: Video;
  codec: string;
  duration: number | null;
  source?: MergeSourceInfo;
  error?: string;
}

export interface MergeLane {
  id: string;
  name: string;
  sort: MergeSort;
  clips: MergeLaneClip[];
  visible: MergeLaneClip[];
  volumeSuffix?: string;
}

interface Props {
  lane: MergeLane;
  dropTarget: boolean;
  hidden: boolean;
  dragging: boolean;
  cancelling: boolean;
  queuedPaths: ReadonlySet<string>;
  onName: (name: string) => void;
  onSort: (sort: MergeSort) => void;
  onSubmit: (request: MergeRequest) => void;
  onChooseOutput?: (directory?: string) => Promise<string | null>;
  onRetry: (clips: MergeLaneClip[]) => void;
  renderClip: (clip: MergeLaneClip) => ReactNode;
}

export function VideoMergeLane({ lane, dropTarget, hidden, dragging, cancelling, queuedPaths, onName, onSort, onSubmit, onChooseOutput, onRetry, renderClip }: Props) {
  const { id, name, sort, clips, visible, volumeSuffix } = lane;
  const { setNodeRef } = useDroppable({ id, data: { laneId: id, type: 'lane' } });
  const [outputName, setOutputName] = useState<string | null>(null);
  const [directory, setDirectory] = useState<string | null>(null);
  const [settings, setSettings] = useState<MergeOutputSettings>(defaultMergeOutput);
  const [choosing, setChoosing] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const first = clips[0]?.video;
  const baseProposedName = first ? defaultMergeName(first.name) : '';
  const defaultWithVolume = volumeSuffix && baseProposedName
    ? baseProposedName.replace(/\.mp4$/i, `${volumeSuffix}.mp4`)
    : baseProposedName;
  const proposedName = outputName ?? defaultWithVolume;
  const outputDirectory = directory ?? (first ? sourceDirectory(first.path) : '');
  let filename = '', filenameError = '';
  if (first) {
    try { filename = normalizeMergeName(proposedName); }
    catch (error) { filenameError = error instanceof Error ? error.message : String(error); }
  }

  const summary = useMemo(() => {
    const sources: MergeSourceInfo[] = [];
    const failures: MergeLaneClip[] = [];
    const codecs = new Set<string>();
    let bytes = 0, duration = 0, unknown = 0;
    for (const clip of clips) {
      if (clip.source) sources.push(clip.source);
      if (clip.error) failures.push(clip);
      if (clip.codec !== '未知编码') codecs.add(clip.codec);
      if (clip.video.size > 0) bytes += clip.video.size;
      if (clip.duration == null) unknown++;
      else duration += clip.duration;
    }
    return { sources, failures, mixed: codecs.size > 1, bytes, duration, unknown };
  }, [clips]);
  const { plan, planError } = useMemo(() => {
    if (clips.length < 2 || summary.sources.length !== clips.length) return { plan: null, planError: '' };
    try { return { plan: planMergeOutput(summary.sources, settings), planError: '' }; }
    catch (error) { return { plan: null, planError: error instanceof Error ? error.message : String(error) }; }
  }, [clips.length, settings, summary.sources]);
  const waiting = clips.length - summary.sources.length - summary.failures.length;
  const queued = clips.some(clip => queuedPaths.has(mergePathKey(clip.video.path)));
  const compress = plan?.compress ?? false;
  const needsEncode = summary.mixed || (plan != null && !plan.copy);
  const issue = filenameError || planError || (plan?.needsHdrConfirmation ? '请在输出设置中确认 HDR 转 SDR。' : '');
  const ready = !!plan && visible.length > 0 && !issue && !queued && !cancelling && !dragging && !choosing;
  const videos = useMemo(() => clips.map(clip => clip.video), [clips]);

  const choose = async () => {
    if (!onChooseOutput || choosing) return;
    setChoosing(true);
    setDirectoryError('');
    try {
      const next = await onChooseOutput(outputDirectory || undefined);
      if (next) setDirectory(next);
    } catch {
      setDirectoryError('无法打开目录选择器，请重试。');
    } finally { setChoosing(false); }
  };

  return <article ref={setNodeRef} hidden={hidden} data-merge-lane={id} aria-label={name.trim() || '未命名分组'}
    className={'merge-lane' + (dropTarget ? ' is-drop-target' : '') + (needsEncode ? ' is-encode' : '')}>
    <header className="merge-lane-head">
      <div className="merge-lane-top">
        <label className="merge-lane-name">
          <input aria-label="分组名称" value={name} placeholder="未命名分组" onChange={event => onName(event.target.value)} />
          <Pencil size={13} className="merge-lane-edit-icon" aria-hidden="true" />
        </label>
        {plan?.copy
          ? <span className="merge-compat is-copy" title="编码、分辨率、帧率和音轨等规格均已检查"><Zap size={12} />无损秒拼</span>
          : needsEncode
            ? <span className="merge-compat is-encode" title={compress ? '本组将重新编码为 HEVC' : plan?.differences.join(' · ') || (summary.mixed ? '包含不同视频编码' : '需要统一片段规格')}>
              <CircleAlert size={12} />{compress ? 'HEVC 压缩' : '需转码'}
            </span>
            : null}
      </div>

      <div className="merge-lane-subrow">
        <div className="merge-lane-meta">
          <span><strong>{clips.length}</strong> 段</span>
          <span className="merge-meta-sep" aria-hidden="true">·</span>
          <span title={summary.unknown ? summary.unknown + ' 个片段时长待获取' : undefined}>
            {clips.length ? durationLabel(summary.duration || null) : '00:00'}{summary.unknown > 0 && summary.duration > 0 ? '+' : ''}
          </span>
          <span className="merge-meta-sep" aria-hidden="true">·</span>
          <span title="按原片大小合计估算，转码后以实际成品为准">{clips.length ? formatBytes(summary.bytes) : '—'}</span>
        </div>

        <MergeDropdown
          label="分组排序"
          variant="compact"
          align="right"
          icon={<ListOrdered size={13} />}
          value={sort}
          disabled={dragging || clips.length < 2}
          options={[
            { value: 'manual', label: '自定义' },
            { value: 'name', label: '按名称' },
            { value: 'mtime', label: '按时间' },
            { value: 'duration', label: '按时长' },
            { value: 'size', label: '按大小' },
          ]}
          onChange={value => onSort(value as MergeSort)}
        />
      </div>
    </header>
    <div className="merge-lane-scroll">
      {visible.length > 0 && visible.length !== clips.length && <p className="merge-lane-message">显示 {visible.length} / {clips.length} 个片段，提交时包含本组全部片段。</p>}
      {visible.length ? <ol className="merge-lane-clips">{visible.map(renderClip)}</ol>
        : <div className="merge-lane-empty"><Film size={23} strokeWidth={1.5} /><span>{clips.length ? '本组没有符合编码筛选的片段' : '将视频拖到这里'}</span></div>}

      {clips.length >= 2 && <details className="merge-lane-output">
        <summary><Settings2 size={15} />输出设置</summary>
        <div className="merge-lane-output-body">
          <label className="merge-field"><span>输出文件名</span><input value={proposedName} aria-invalid={!!filenameError}
            onChange={event => setOutputName(event.target.value)} /></label>
          {filename && filename !== proposedName.trim() && <small>导出为 {filename}</small>}
          <span className="merge-view-output-path" title={outputDirectory}><FolderOpen size={14} />{outputDirectory}</span>
          {onChooseOutput && <div className="merge-output-actions">
            <button type="button" disabled={choosing} onClick={() => { void choose(); }}>选择目录</button>
            {directory && <button type="button" disabled={choosing} onClick={() => setDirectory(null)}>恢复默认目录</button>}
          </div>}
          {directoryError && <p className="merge-view-error" role="alert">{directoryError}</p>}
          {waiting === 0 && summary.failures.length === 0 && <VideoMergeOutput
            videos={videos} sources={summary.sources} value={settings} onChange={setSettings} />}
        </div>
      </details>}
      {summary.failures.length > 0 && <details className="merge-lane-errors">
        <summary>{summary.failures.length} 个片段检查失败</summary>
        {summary.failures.map(clip => <p key={clip.video.id}>{clip.video.name} · {clip.error}</p>)}
        <button type="button" onClick={() => onRetry(summary.failures)}>重新检查</button>
      </details>}
    </div>
    <footer className="merge-lane-footer">
      {issue && <p className="merge-view-error" role="alert">{issue}</p>}
      {waiting > 0 && clips.length >= 2 && <small>检查素材 {clips.length - waiting} / {clips.length}</small>}
      {clips.length === 1 && <small>至少需要 2 个片段</small>}
      <button type="button" className={'merge-lane-submit' + (needsEncode ? ' is-encode' : '')} disabled={!ready}
        onClick={() => onSubmit({ videos, outputName: filename, outputDirectory: directory ?? undefined, outputSettings: settings, label: name.trim() || '未命名分组' })}>
        {waiting > 0 && clips.length >= 2 && !queued ? <Loader2 size={16} className="spin" /> : <Combine size={16} />}
        {queued ? '已提交后台合并' : compress ? '确认合并本组（压缩）' : needsEncode ? '确认合并本组（转码）' : '确认合并本组'}
      </button>
    </footer>
  </article>;
}
