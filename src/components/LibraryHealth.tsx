import { useEffect, useState } from 'react';
import { api } from '../api';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Database,
  FolderOpen,
  HardDrive,
  ImageOff,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { MediaLibraryHealth, MetadataGenerationProgress, ThumbnailProgress } from '../types';
import './LibraryHealth.css';

interface LibraryHealthProps {
  health: MediaLibraryHealth | null;
  error: string | null;
  loading: boolean;
  generatingThumbnails: boolean;
  changingThumbnailSpeed: boolean;
  thumbnailProgress: ThumbnailProgress | null;
  generatingMetadata: boolean;
  metadataProgress: MetadataGenerationProgress | null;
  onDismissMetadata: () => void;
  onDismissThumbnails: () => void;
  onGenerateMetadata: () => void;
  onRefresh: () => void;
  onGenerateThumbnails: () => void;
  onGenerateThumbnailsBoost: () => void;
  onSetThumbnailBoost: (boost: boolean) => void;
  onOpenRecycleBin: () => void;
  onOpenOrganizePreview: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 4) return `${(bytes / (1024 ** 4)).toFixed(1)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / (1024 ** 3)).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / (1024 ** 2))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatCheckedAt(timestamp: number | undefined): string {
  if (!timestamp) return '尚未检查';
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function MetricCard({ label, value, note, icon, tone = 'neutral' }: {
  label: string;
  value: string;
  note: string;
  icon: React.ReactNode;
  tone?: 'neutral' | 'good' | 'warning' | 'danger';
}) {
  return (
    <div className={`health-metric-card health-tone-${tone}`}>
      <div className="health-metric-icon">{icon}</div>
      <div className="health-metric-copy"><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
    </div>
  );
}

function IssueCard({ icon, title, description, count, action, onAction, secondaryAction, onSecondaryAction, secondaryActionDisabled = false, tone = 'warning' }: {
  icon: React.ReactNode;
  title: string;
  description: string;
  count: string;
  action?: string;
  onAction?: () => void;
  secondaryAction?: string;
  onSecondaryAction?: () => void;
  secondaryActionDisabled?: boolean;
  tone?: 'warning' | 'danger' | 'neutral';
}) {
  return (
    <div className={`health-issue-card health-issue-${tone}`}>
      <div className="health-issue-icon">{icon}</div>
      <div className="health-issue-copy"><strong>{title}</strong><span>{description}</span></div>
      <div className="health-issue-value">{count}</div>
      {action && onAction && <button type="button" className="health-issue-action" onClick={onAction}>{action}<ChevronRight size={14} /></button>}
      {secondaryAction && onSecondaryAction && <button type="button" className="health-issue-action health-issue-action-boost" disabled={secondaryActionDisabled} onClick={onSecondaryAction}>{secondaryAction}<ChevronRight size={14} /></button>}
    </div>
  );
}

export function LibraryHealth({
  health,
  error,
  loading,
  generatingThumbnails,
  changingThumbnailSpeed,
  thumbnailProgress,
  generatingMetadata,
  metadataProgress,
  onDismissMetadata,
  onDismissThumbnails,
  onGenerateMetadata,
  onRefresh,
  onGenerateThumbnails,
  onGenerateThumbnailsBoost,
  onSetThumbnailBoost,
  onOpenRecycleBin,
  onOpenOrganizePreview,
}: LibraryHealthProps) {
  const hasResult = health != null && !error;
  const [showFailures, setShowFailures] = useState(false);
  const [failures, setFailures] = useState<Array<{ time: number; path: string; reason: string; detail: string }>>([]);
  const [failureError, setFailureError] = useState('');
  useEffect(() => {
    if (!showFailures) return;
    let disposed = false;
    const refresh = async () => {
      try {
        const rows = await api.getThumbnailFailures();
        if (!disposed) { setFailures(rows); setFailureError(''); }
      } catch (error) { if (!disposed) setFailureError(String(error)); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => { disposed = true; clearInterval(timer); };
  }, [showFailures]);
  const missing = health?.missingFiles ?? 0;
  const offline = health?.unmountedDrives.length ?? 0;
  const structureIssues = (health?.orphanVideoRecords ?? 0) + (health?.emptyFolders ?? 0);
  const issueCount = missing + (health?.missingThumbnails ?? 0) + (health?.markedForDeletion ?? 0) + (health?.organizePending ?? 0) + structureIssues + offline;
  const healthy = hasResult && !loading && issueCount === 0;
  const pendingValue = (value: number | undefined) => hasResult ? (value ?? 0).toLocaleString() : loading ? '…' : '—';
  const processedMetadata = metadataProgress ? metadataProgress.completed + metadataProgress.failed : 0;
  const metadataPercent = metadataProgress && metadataProgress.total > 0 ? Math.round(processedMetadata / metadataProgress.total * 100) : metadataProgress?.done ? 100 : 0;

  return (
    <div className="health-page">
      <div className="health-header">
        <div className="health-header-copy">
          <span className="health-eyebrow">MEDIA LIBRARY / DIAGNOSTICS</span>
          <h1>媒体库健康中心</h1>
          <p>只读检查媒体记录、文件可用性与整理状态，不会自动删除或移动任何内容。</p>
        </div>
        <div className="health-header-actions">
          <span className="health-last-checked">上次检查：{formatCheckedAt(health?.checkedAt)}</span>
          <button type="button" className="health-refresh-button" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : undefined} />
            {loading ? '检查中…' : '重新检查'}
          </button>
        </div>
      </div>

      <div className={`health-status-banner ${healthy ? 'is-healthy' : hasResult && issueCount > 0 ? 'has-issues' : 'is-idle'}`}>
        <div className="health-status-icon">{healthy ? <ShieldCheck size={21} /> : hasResult && issueCount > 0 ? <AlertTriangle size={21} /> : <Activity size={21} />}</div>
        <div><strong>{loading ? '正在检查媒体库…' : error ? '健康检查失败' : !health ? '尚未检查媒体库' : healthy ? '媒体库状态良好' : `发现 ${issueCount.toLocaleString()} 项待处理内容`}</strong><span>{error ? '请稍后重试；本次没有生成可用的诊断结果。' : healthy ? '当前没有发现需要处理的媒体库问题。' : '这些项目不会影响已有文件，建议按优先级逐项处理。'}</span></div>
        <span className="health-status-check">{error ? '检查失败' : health ? `已检查 ${health.totalFiles.toLocaleString()} 个媒体` : loading ? '扫描中…' : '等待检查'}</span>
      </div>

      <section className="health-section">
        <div className="health-section-heading"><div><span className="health-section-kicker">AT A GLANCE</span><h2>库内概览</h2></div></div>
        <div className="health-metric-grid">
          <MetricCard label="媒体记录" value={pendingValue(health?.totalFiles)} note={hasResult ? formatBytes(health?.totalBytes ?? 0) : '等待检查结果'} icon={<Database size={17} />} tone="neutral" />
          <MetricCard label="文件可用性" value={hasResult ? (missing > 0 ? `${missing.toLocaleString()} 个` : '正常') : '—'} note={hasResult ? (missing > 0 ? `${formatBytes(health?.missingBytes ?? 0)} 无法访问` : '所有记录路径可访问') : '等待检查结果'} icon={hasResult && missing > 0 ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />} tone={hasResult && missing > 0 ? 'danger' : 'good'} />
          <MetricCard label="离线盘符" value={hasResult ? (offline > 0 ? `${offline} 个` : '均已连接') : '—'} note={hasResult ? (offline > 0 ? '相关媒体暂时保留在库内' : '未发现离线盘符') : '等待检查结果'} icon={<HardDrive size={17} />} tone={hasResult && offline > 0 ? 'warning' : 'good'} />
          <MetricCard label="回收站文件" value={pendingValue(health?.markedForDeletion)} note={hasResult ? formatBytes(health?.markedForDeletionBytes ?? 0) : '等待检查结果'} icon={<Trash2 size={17} />} tone={hasResult && health?.markedForDeletion ? 'warning' : 'good'} />
        </div>
      </section>

      <section className="health-section">
        <div className="health-section-heading"><div><span className="health-section-kicker">ACTION ITEMS</span><h2>需要留意</h2></div><span className="health-section-note">共 {hasResult ? issueCount.toLocaleString() : '—'} 项</span></div>
        <div className="health-issue-list">
          <IssueCard icon={<Database size={17} />} title="视频编码信息" description={generatingMetadata ? (metadataProgress?.paused ? '播放期间暂停，退出播放后继续。' : '正在并行获取视频编码信息，同时补齐时长与分辨率。') : '仅在此手动生成编码、位深和音轨信息，不再空闲时自动扫描。'} count={metadataProgress ? `${processedMetadata.toLocaleString()} / ${metadataProgress.total.toLocaleString()}` : generatingMetadata ? '准备中…' : '手动生成'} action={generatingMetadata ? undefined : '生成视频编码信息'} onAction={generatingMetadata ? undefined : onGenerateMetadata} tone="neutral" />
          {metadataProgress && <div className="health-metadata-progress" role="status">
            <div className="health-metadata-progress-summary"><strong>{metadataProgress.done && <button className="health-progress-dismiss" aria-label="收起编码信息任务结果" title="收起结果" onClick={onDismissMetadata}><X size={13} /></button>}{metadataProgress.error ? '获取失败' : metadataProgress.done && metadataProgress.total === 0 ? '没有需要补充编码信息的视频' : metadataProgress.done ? '处理完成' : metadataProgress.paused ? '已暂停，等待播放结束' : '编码信息获取中'} · {metadataPercent}%</strong><span>成功 {metadataProgress.completed.toLocaleString()} · 失败 {metadataProgress.failed.toLocaleString()} · 正在处理 {metadataProgress.active}</span></div>
            <progress aria-label="视频编码信息获取进度" max={metadataProgress.total || 1} value={metadataProgress.total === 0 && metadataProgress.done ? 1 : processedMetadata} />
          </div>}
          <IssueCard icon={<AlertTriangle size={17} />} title="文件无法访问" description={offline > 0 ? '包含离线盘符；连接后重新检查。' : '数据库中有记录，但当前路径不可访问。'} count={pendingValue(missing) === '0' ? '0 个' : pendingValue(missing) + ' 个'} action={missing > 0 ? '连接后重检' : undefined} onAction={missing > 0 ? onRefresh : undefined} tone={missing > 0 ? 'danger' : 'neutral'} />
          <IssueCard icon={<ImageOff size={17} />} title="缺少预览缩略图" description="单个视频最多处理 30 秒，超时移出本轮队列并记录失败。" count={`${pendingValue(health?.missingThumbnails)} 个`} action={health?.missingThumbnails && !generatingThumbnails ? '生成预览' : undefined} onAction={health?.missingThumbnails && !generatingThumbnails ? onGenerateThumbnails : undefined} secondaryAction={generatingThumbnails ? (changingThumbnailSpeed ? '切换中…' : thumbnailProgress?.boosted ? '恢复普通速度' : '切换全速') : health?.missingThumbnails ? '全速生成' : undefined} onSecondaryAction={generatingThumbnails ? () => onSetThumbnailBoost(!thumbnailProgress?.boosted) : health?.missingThumbnails ? onGenerateThumbnailsBoost : undefined} secondaryActionDisabled={changingThumbnailSpeed} tone={health?.missingThumbnails ? 'warning' : 'neutral'} />
          {thumbnailProgress && thumbnailProgress.total > 0 && <div className="health-metadata-progress" role="status">
            <div className="health-metadata-progress-summary"><strong>{thumbnailProgress.finished && <button className="health-progress-dismiss" aria-label="收起缩略图任务结果" title="收起结果" onClick={onDismissThumbnails}><X size={13} /></button>}缩略图{thumbnailProgress.finished ? '处理结束' : thumbnailProgress.paused ? '已暂停' : thumbnailProgress.active > 0 ? '生成中' : '排队中'}{!thumbnailProgress.finished ? ` · ${thumbnailProgress.boosted ? '全速' : '普通速度'}` : ''} · {Math.round(thumbnailProgress.done / thumbnailProgress.total * 100)}%</strong><span>已处理 {thumbnailProgress.done.toLocaleString()} / {thumbnailProgress.total.toLocaleString()} · 成功 {thumbnailProgress.completed} · 失败 {thumbnailProgress.failed}{thumbnailProgress.skipped > 0 ? ` · 跳过 ${thumbnailProgress.skipped}` : ''} · 正在处理 {thumbnailProgress.active} · 排队 {thumbnailProgress.pending}</span></div>
            <progress aria-label="缩略图生成进度" max={thumbnailProgress.total} value={Math.min(thumbnailProgress.done, thumbnailProgress.total)} />
            {thumbnailProgress.failed > 0 && <div className="health-task-warning" role="status"><span>{thumbnailProgress.finished ? '本轮部分生成失败' : '本轮已有生成失败'}：{thumbnailProgress.failed} 个。可查看文件路径、超时或解码原因，处理后重新生成。</span><button type="button" onClick={() => { setShowFailures(true); document.getElementById('health-thumbnail-failures')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }}>查看失败日志<ChevronRight size={14} /></button></div>}
          </div>}
          <IssueCard icon={<Tags size={17} />} title="待整理分类" description="已经标记分类，等待执行整理操作。" count={`${pendingValue(health?.organizePending)} 个`} action={health?.organizePending ? '打开整理预览' : undefined} onAction={health?.organizePending ? onOpenOrganizePreview : undefined} tone={health?.organizePending ? 'warning' : 'neutral'} />
          <IssueCard icon={<Trash2 size={17} />} title="回收站" description="可恢复已标记删除的文件，也可永久删除。" count={`${pendingValue(health?.markedForDeletion)} 个`} action={health?.markedForDeletion ? '打开回收站' : undefined} onAction={health?.markedForDeletion ? onOpenRecycleBin : undefined} tone={health?.markedForDeletion ? 'warning' : 'neutral'} />
          <IssueCard icon={<Sparkles size={17} />} title="目录结构" description="孤立记录或空目录建议刷新媒体库后再处理。" count={`${hasResult ? structureIssues : '—'} 项`} action={structureIssues > 0 ? '重新检查' : undefined} onAction={structureIssues > 0 ? onRefresh : undefined} tone={structureIssues > 0 ? 'warning' : 'neutral'} />
        </div>
      </section>

      <section className="health-section">
        <div className="health-section-heading"><div><span className="health-section-kicker">STORAGE MAP</span><h2>磁盘状态</h2></div><span className="health-section-note">按文件所在盘符统计</span></div>
        {hasResult && health.unmountedDrives.length > 0 ? (
          <div className="health-drive-list">
            {health.unmountedDrives.map((drive) => <div className="health-drive-row is-offline" key={drive.drive}><HardDrive size={16} /><div><strong>{drive.drive}</strong><span>当前未连接，相关文件仍保留在媒体库</span></div><b>{drive.files.toLocaleString()} 个 · {formatBytes(drive.bytes)}</b></div>)}
          </div>
        ) : hasResult ? (
          <div className="health-empty-state"><CheckCircle2 size={17} /><span>所有已记录的磁盘当前均可访问。</span></div>
        ) : (
          <div className="health-empty-state"><Activity size={17} /><span>{error ? '本次检查失败，尚未得到磁盘状态。' : loading ? '正在检查已记录的磁盘…' : '等待检查结果。'}</span></div>
        )}
        {health && (health.orphanVideoRecords > 0 || health.emptyFolders > 0) && <div className="health-secondary-note"><Sparkles size={14} />发现 {health.orphanVideoRecords + health.emptyFolders} 条目录结构待清理，建议先刷新媒体库后再处理。</div>}
      </section>

      <section className="health-section" id="health-thumbnail-failures">
        <div className="health-section-heading"><div><h2>缩略图失败日志</h2><span className="health-section-note">保留最近 200 条，展开后每 2 秒刷新；成功重试后仍保留历史记录。</span></div><button type="button" className="health-refresh-button" onClick={() => setShowFailures(value => !value)}>{showFailures ? '收起日志' : '查看失败日志'}</button></div>
        {showFailures && <div className="health-failure-list">
          {failureError ? <p role="alert">读取失败：{failureError}</p> : failures.length === 0 ? <p>尚无失败记录。请重新尝试生成缩略图；旧版本没有保存的错误无法追溯。</p> : failures.map((failure, index) => <details key={`${failure.time}-${index}`} className="health-failure-entry">
            <summary><time>{new Date(failure.time).toLocaleString('zh-CN')}</time><strong>{failure.path}</strong><span>{failure.reason}</span></summary>
            <pre>{failure.detail}</pre>
          </details>)}
        </div>}
      </section>
      <div className="health-footer-note"><FolderOpen size={14} /><span>健康检查不会修改文件；“刷新媒体库”才会同步磁盘变化。</span></div>
    </div>
  );
}
