import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAppFeedback } from './AppFeedback';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  ImageOff,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { CacheCategoryKey, CacheUsageSummary, DbBackupSummary, MediaLibraryHealth, MetadataGenerationProgress, ThumbnailProgress } from '../types';
import { MediaToolchainCard } from './MediaToolchainCard';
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
  onLocateFailurePath?: (filePath: string) => void | Promise<void>;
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
      <div className="health-metric-top">
        <span className="health-metric-label">{label}</span>
        <div className="health-metric-icon" aria-hidden="true">{icon}</div>
      </div>
      <strong className="health-metric-value">{value}</strong>
      <small className="health-metric-note">{note}</small>
    </div>
  );
}

function IssueCard({
  icon,
  title,
  description,
  count,
  action,
  onAction,
  secondaryAction,
  onSecondaryAction,
  secondaryActionDisabled = false,
  tone = 'warning',
}: {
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
      <div className="health-issue-icon" aria-hidden="true">{icon}</div>
      <div className="health-issue-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <div className="health-issue-right">
        <span className="health-issue-value">{count}</span>
        {(action || secondaryAction) && (
          <div className="health-issue-buttons">
            {action && onAction && (
              <button type="button" className="health-issue-action" onClick={onAction}>
                <span>{action}</span>
                <ChevronRight size={13} />
              </button>
            )}
            {secondaryAction && onSecondaryAction && (
              <button
                type="button"
                className="health-issue-action health-issue-action-boost"
                disabled={secondaryActionDisabled}
                onClick={onSecondaryAction}
              >
                <Zap size={12} />
                <span>{secondaryAction}</span>
              </button>
            )}
          </div>
        )}
      </div>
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
  onLocateFailurePath,
}: LibraryHealthProps) {
  const hasResult = health != null && !error;
  const { confirm: confirmDialog, notify } = useAppFeedback();
  const [showFailures, setShowFailures] = useState(false);
  const [failures, setFailures] = useState<Array<{ time: number; path: string; reason: string; detail: string }>>([]);
  const [failureError, setFailureError] = useState('');
  const [metaExiting, setMetaExiting] = useState(false);
  const [thumbExiting, setThumbExiting] = useState(false);
  const [cacheUsage, setCacheUsage] = useState<CacheUsageSummary | null>(null);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [clearingCacheKey, setClearingCacheKey] = useState<CacheCategoryKey | null>(null);
  const [backupSummary, setBackupSummary] = useState<DbBackupSummary | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const loadDbBackups = useCallback(async () => {
    try {
      const summary = await api.getDbBackups();
      setBackupSummary(summary);
    } catch {
      /* ignore backup listing errors */
    }
  }, []);

  useEffect(() => {
    void loadDbBackups();
  }, [loadDbBackups, health?.checkedAt]);

  const handleCreateBackup = useCallback(async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const res = await api.createDbBackup();
      if (res.success && res.backup) {
        notify(`已创建数据库快照：${res.backup.fileName}（${formatBytes(res.backup.sizeBytes)}）`, 'success');
        await loadDbBackups();
      } else {
        notify(`创建备份失败：${res.error ?? '未知错误'}`, 'danger');
      }
    } finally {
      setBackupBusy(false);
    }
  }, [backupBusy, loadDbBackups, notify]);

  const handleExportBackup = useCallback(async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const res = await api.exportDbBackup();
      if (res.canceled) return;
      if (res.success) {
        notify(`已导出数据库副本（${formatBytes(res.sizeBytes ?? 0)}）`, 'success');
      } else {
        notify(`导出失败：${res.error ?? '未知错误'}`, 'danger');
      }
    } finally {
      setBackupBusy(false);
    }
  }, [backupBusy, notify]);

  const handleRestoreBackup = useCallback(async (filePath?: string) => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const res = await api.restoreDbBackup(filePath);
      if (res.canceled) return;
      if (!res.success) {
        notify(`恢复失败：${res.error ?? '未知错误'}`, 'danger');
      }
    } finally {
      setBackupBusy(false);
    }
  }, [backupBusy, notify]);

  const loadCacheUsage = useCallback(async () => {
    setCacheLoading(true);
    try {
      const summary = await api.getCacheUsage();
      setCacheUsage(summary);
    } catch {
      /* ignore cache inspection errors */
    } finally {
      setCacheLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCacheUsage();
  }, [loadCacheUsage, health?.checkedAt]);

  const handleClearCacheBucket = useCallback(async (key: CacheCategoryKey, label: string, bytes: number) => {
    if (clearingCacheKey) return;
    if (key === 'whisperCache') {
      const ok = await confirmDialog({
        title: `清空「${label}」？`,
        message: `将释放约 ${formatBytes(bytes)} 磁盘空间。清理后再次使用「音频转文字」时会自动重新下载识别引擎与模型。`,
        tone: 'warning',
        confirmLabel: '确认清理',
        cancelLabel: '取消',
      });
      if (!ok) return;
    }
    setClearingCacheKey(key);
    try {
      const res = await api.clearCacheCategory(key);
      if (!res.success) {
        notify(`清理失败：${res.error ?? '未知错误'}`, 'danger');
      } else {
        notify(`已清理「${label}」：删除 ${res.deletedFiles.toLocaleString()} 个文件，释放 ${formatBytes(res.freedBytes)}`, 'success');
        await loadCacheUsage();
      }
    } finally {
      setClearingCacheKey(null);
    }
  }, [clearingCacheKey, confirmDialog, loadCacheUsage, notify]);

  // 成功任务在 3000ms 自动卸载前先播放 350ms 平滑收起淡出动画，避免突然闪灭
  useEffect(() => {
    if (!metadataProgress?.done || metadataProgress.failed > 0 || metadataProgress.error) {
      setMetaExiting(false);
      return;
    }
    const timer = window.setTimeout(() => setMetaExiting(true), 2550);
    return () => window.clearTimeout(timer);
  }, [metadataProgress?.done, metadataProgress?.failed, metadataProgress?.error, metadataProgress?.total]);

  useEffect(() => {
    if (!thumbnailProgress?.finished || thumbnailProgress.active > 0 || thumbnailProgress.pending > 0 || thumbnailProgress.failed > 0) {
      setThumbExiting(false);
      return;
    }
    const timer = window.setTimeout(() => setThumbExiting(true), 2550);
    return () => window.clearTimeout(timer);
  }, [thumbnailProgress?.batchId, thumbnailProgress?.finished, thumbnailProgress?.active, thumbnailProgress?.pending, thumbnailProgress?.failed]);

  useEffect(() => {
    if (!showFailures) return;
    let disposed = false;
    const refresh = async () => {
      try {
        const rows = await api.getThumbnailFailures();
        if (!disposed) { setFailures(rows); setFailureError(''); }
      } catch (err) { if (!disposed) setFailureError(String(err)); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => { disposed = true; clearInterval(timer); };
  }, [showFailures]);

  const missing = health?.missingFiles ?? 0;
  const offline = health?.unmountedDrives.length ?? 0;
  const structureIssues = (health?.orphanVideoRecords ?? 0) + (health?.emptyFolders ?? 0);
  const issueCount = missing + (health?.missingThumbnails ?? 0) + (health?.markedForDeletion ?? 0) + (health?.organizePending ?? 0) + structureIssues + offline;
  const healthy = hasResult && issueCount === 0;
  const pendingValue = (value: number | undefined) => (hasResult ? (value ?? 0).toLocaleString() : loading ? '…' : '—');
  const processedMetadata = metadataProgress ? metadataProgress.completed + metadataProgress.failed : 0;
  const metadataPercent = metadataProgress && metadataProgress.total > 0
    ? Math.round((processedMetadata / metadataProgress.total) * 100)
    : metadataProgress?.done ? 100 : 0;

  return (
    <div className="health-page">
      <div className="health-container">
        <header className="health-header">
          <div className="health-header-copy">
            <h1>媒体库健康中心</h1>
            <p>只读检测媒体记录、文件可用性与缩略图状态，不会自动删除或移动任何文件。</p>
          </div>
          <div className="health-header-actions">
            <span className="health-last-checked">上次检查：{formatCheckedAt(health?.checkedAt)}</span>
            <button type="button" className="health-refresh-button" onClick={onRefresh} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'spin' : undefined} />
              <span>{loading ? '检查中…' : '重新检查'}</span>
            </button>
          </div>
        </header>

        <section className={`health-hero ${healthy ? 'is-healthy' : hasResult && issueCount > 0 ? 'has-issues' : 'is-idle'}`}>
          <div className="health-hero-badge" aria-hidden="true">
            {healthy ? <ShieldCheck size={24} strokeWidth={1.85} /> : hasResult && issueCount > 0 ? <AlertTriangle size={24} strokeWidth={1.85} /> : <Activity size={24} strokeWidth={1.85} />}
          </div>
          <div className="health-hero-copy">
            <strong>
              {loading && !hasResult
                ? '正在诊断媒体库…'
                : error
                  ? '健康检查失败'
                  : !health
                    ? '尚未执行健康检查'
                    : healthy
                      ? '媒体库状态良好'
                      : `发现 ${issueCount.toLocaleString()} 项待处理内容`}
            </strong>
            <span>
              {error
                ? '请稍后重试；本次未生成可用的诊断结果。'
                : healthy
                  ? '所有已记录的媒体路径、预览缩略图与目录结构均处于健康状态。'
                  : '以下项目不会影响已有文件，建议按需逐项处理。'}
            </span>
          </div>
          <span className="health-hero-stat">
            {error ? '检查失败' : health ? `已扫描 ${health.totalFiles.toLocaleString()} 个媒体` : loading ? '扫描中…' : '等待检查'}
          </span>
        </section>

        <section className="health-section">
          <div className="health-metric-grid">
            <MetricCard
              label="媒体总量"
              value={pendingValue(health?.totalFiles)}
              note={hasResult ? formatBytes(health?.totalBytes ?? 0) : '等待检查结果'}
              icon={<Database size={16} />}
              tone="neutral"
            />
            <MetricCard
              label="文件可用性"
              value={hasResult ? (missing > 0 ? `${missing.toLocaleString()} 缺失` : '全部正常') : '—'}
              note={hasResult ? (missing > 0 ? `${formatBytes(health?.missingBytes ?? 0)} 无法访问` : '所有路径均可访问') : '等待检查结果'}
              icon={hasResult && missing > 0 ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
              tone={hasResult && missing > 0 ? 'danger' : 'good'}
            />
            <MetricCard
              label="离线盘符"
              value={hasResult ? (offline > 0 ? `${offline} 个离线` : '全部在线') : '—'}
              note={hasResult ? (offline > 0 ? '相关媒体暂留库内' : '未发现离线磁盘') : '等待检查结果'}
              icon={<HardDrive size={16} />}
              tone={hasResult && offline > 0 ? 'warning' : 'good'}
            />
            <MetricCard
              label="回收站暂存"
              value={pendingValue(health?.markedForDeletion)}
              note={hasResult ? formatBytes(health?.markedForDeletionBytes ?? 0) : '等待检查结果'}
              icon={<Trash2 size={16} />}
              tone={hasResult && health?.markedForDeletion ? 'warning' : 'good'}
            />
          </div>
        </section>

        <section className="health-section">
          <div className="health-section-heading">
            <h2>诊断与维护</h2>
            <span className="health-section-note">待处理 {hasResult ? issueCount.toLocaleString() : '—'} 项</span>
          </div>

          <div className="health-issue-list">
            <IssueCard
              icon={<Database size={16} />}
              title="视频编码信息"
              description={generatingMetadata
                ? (metadataProgress?.paused ? '播放期间已自动暂停，退出播放后继续。' : '正在并行补齐视频编码、位深、时长与分辨率信息。')
                : '手动补充视频编码、位深与音轨参数，空闲时不会后台偷跑。'}
              count={metadataProgress ? `${processedMetadata.toLocaleString()} / ${metadataProgress.total.toLocaleString()}` : generatingMetadata ? '准备中…' : '按需执行'}
              action={generatingMetadata ? undefined : '生成编码信息'}
              onAction={generatingMetadata ? undefined : onGenerateMetadata}
              tone="neutral"
            />
            {metadataProgress && (() => {
              const isDone = metadataProgress.done;
              const isError = Boolean(metadataProgress.error) || (isDone && metadataProgress.failed > 0);
              const isPaused = !isDone && metadataProgress.paused;
              const toneClass = isError ? 'is-warning' : isDone ? 'is-success' : isPaused ? 'is-paused' : 'is-running';
              const statusLabel = metadataProgress.error
                ? '获取失败'
                : isDone && metadataProgress.total === 0
                  ? '全部视频均已具备编码信息'
                  : isDone
                    ? (metadataProgress.failed > 0 ? '处理结束（含失败）' : '编码信息补充完成')
                    : isPaused
                      ? '播放期间已暂停'
                      : '正在获取编码信息';
              return (
                <div className={`health-metadata-progress ${toneClass}${metaExiting ? ' is-exiting' : ''}`} role="status">
                  <div className="health-progress-card">
                    <div className="health-metadata-progress-summary">
                      <div className="health-progress-title">
                        {isDone && (
                          <button className="health-progress-dismiss" aria-label="收起编码信息任务结果" title="收起结果" onClick={onDismissMetadata}>
                            <X size={13} />
                          </button>
                        )}
                        <span className={`health-progress-badge ${toneClass}`}>
                          <i className="health-progress-dot" aria-hidden="true" />
                          <strong>{statusLabel}</strong>
                        </span>
                      </div>
                      <span className="health-progress-pct">{metadataPercent}%</span>
                    </div>
                    <div className="health-progress-track-wrap">
                      <div className="health-progress-visual" aria-hidden="true">
                        <span className="health-progress-bar-fill" style={{ width: `${Math.max(isDone ? 100 : 2, metadataPercent)}%` }} />
                      </div>
                      <progress className="health-progress-sr" aria-label="视频编码信息获取进度" max={metadataProgress.total || 1} value={metadataProgress.total === 0 && isDone ? 1 : processedMetadata} />
                    </div>
                    <div className="health-progress-stats">
                      <span>已处理 <b>{processedMetadata.toLocaleString()}</b> / {metadataProgress.total.toLocaleString()}</span>
                      <span>成功 <b>{metadataProgress.completed.toLocaleString()}</b></span>
                      {metadataProgress.active > 0 && <span>处理中 <b>{metadataProgress.active}</b></span>}
                      {metadataProgress.failed > 0 && <span className="is-fail">失败 <b>{metadataProgress.failed.toLocaleString()}</b></span>}
                    </div>
                  </div>
                </div>
              );
            })()}

            <IssueCard
              icon={<ImageOff size={16} />}
              title="缺少预览缩略图"
              description="单条视频最长处理 30 秒，超时自动跳过并写入下方失败日志。"
              count={`${pendingValue(health?.missingThumbnails)} 个`}
              action={health?.missingThumbnails && !generatingThumbnails ? '生成预览' : undefined}
              onAction={health?.missingThumbnails && !generatingThumbnails ? onGenerateThumbnails : undefined}
              secondaryAction={generatingThumbnails
                ? (changingThumbnailSpeed ? '切换中…' : thumbnailProgress?.boosted ? '恢复普通速度' : '切换全速')
                : health?.missingThumbnails ? '全速生成' : undefined}
              onSecondaryAction={generatingThumbnails
                ? () => onSetThumbnailBoost(!thumbnailProgress?.boosted)
                : health?.missingThumbnails ? onGenerateThumbnailsBoost : undefined}
              secondaryActionDisabled={changingThumbnailSpeed}
              tone={health?.missingThumbnails ? 'warning' : 'neutral'}
            />
            {thumbnailProgress && thumbnailProgress.total > 0 && (() => {
              const pct = Math.min(100, Math.round((thumbnailProgress.done / thumbnailProgress.total) * 100));
              const isFinished = thumbnailProgress.finished;
              const hasFail = thumbnailProgress.failed > 0;
              const isPaused = !isFinished && thumbnailProgress.paused;
              const toneClass = isFinished && hasFail ? 'is-warning' : isFinished ? 'is-success' : isPaused ? 'is-paused' : 'is-running';
              const statusLabel = isFinished
                ? (hasFail ? '缩略图生成结束（含失败）' : '缩略图全部生成完成')
                : isPaused
                  ? '播放期间已暂停'
                  : thumbnailProgress.boosted
                    ? '缩略图全速生成中'
                    : '缩略图生成中';
              return (
                <div className={`health-metadata-progress ${toneClass}${thumbExiting ? ' is-exiting' : ''}`} role="status">
                  <div className="health-progress-card">
                    <div className="health-metadata-progress-summary">
                      <div className="health-progress-title">
                        {isFinished && (
                          <button className="health-progress-dismiss" aria-label="收起缩略图任务结果" title="收起结果" onClick={onDismissThumbnails}>
                            <X size={13} />
                          </button>
                        )}
                        <span className={`health-progress-badge ${toneClass}`}>
                          <i className="health-progress-dot" aria-hidden="true" />
                          <strong>{statusLabel}</strong>
                        </span>
                      </div>
                      <span className="health-progress-pct">{pct}%</span>
                    </div>
                    <div className="health-progress-track-wrap">
                      <div className="health-progress-visual" aria-hidden="true">
                        <span className="health-progress-bar-fill" style={{ width: `${Math.max(isFinished ? 100 : 2, pct)}%` }} />
                      </div>
                      <progress className="health-progress-sr" aria-label="缩略图生成进度" max={thumbnailProgress.total} value={Math.min(thumbnailProgress.done, thumbnailProgress.total)} />
                    </div>
                    <div className="health-progress-stats">
                      <span>已处理 <b>{thumbnailProgress.done.toLocaleString()}</b> / {thumbnailProgress.total.toLocaleString()}</span>
                      <span>成功 <b>{thumbnailProgress.completed.toLocaleString()}</b></span>
                      {thumbnailProgress.active > 0 && <span>进行中 <b>{thumbnailProgress.active}</b></span>}
                      {thumbnailProgress.pending > 0 && <span>排队 <b>{thumbnailProgress.pending.toLocaleString()}</b></span>}
                      {thumbnailProgress.skipped > 0 && <span>跳过 <b>{thumbnailProgress.skipped}</b></span>}
                      {hasFail && <span className="is-fail">失败 <b>{thumbnailProgress.failed}</b></span>}
                    </div>
                    {hasFail && (
                      <div className="health-task-warning" role="status">
                        <span>{isFinished ? '本轮部分生成失败' : '本轮已有生成失败'}：{thumbnailProgress.failed} 个，可点击下方日志路径，在列表中按名称筛选后重试。</span>
                        <button
                          type="button"
                          onClick={() => {
                            setShowFailures(true);
                            document.getElementById('health-thumbnail-failures')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                          }}
                        >
                          查看失败日志<ChevronRight size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <IssueCard
              icon={<AlertTriangle size={16} />}
              title="文件无法访问"
              description={offline > 0 ? '部分文件位于离线移动盘，重新连接后再检查即可。' : '数据库存在记录，但对应磁盘路径当前无法读取。'}
              count={`${pendingValue(missing)} 个`}
              action={missing > 0 ? '重新检查' : undefined}
              onAction={missing > 0 ? onRefresh : undefined}
              tone={missing > 0 ? 'danger' : 'neutral'}
            />

            <IssueCard
              icon={<Tags size={16} />}
              title="待整理分类"
              description="已打上分类标签、等待执行实际归档移动的媒体。"
              count={`${pendingValue(health?.organizePending)} 个`}
              action={health?.organizePending ? '打开整理预览' : undefined}
              onAction={health?.organizePending ? onOpenOrganizePreview : undefined}
              tone={health?.organizePending ? 'warning' : 'neutral'}
            />

            <IssueCard
              icon={<Trash2 size={16} />}
              title="回收站文件"
              description="已标记删除的文件暂存于此，可随时恢复或彻底释放空间。"
              count={`${pendingValue(health?.markedForDeletion)} 个`}
              action={health?.markedForDeletion ? '前往回收站' : undefined}
              onAction={health?.markedForDeletion ? onOpenRecycleBin : undefined}
              tone={health?.markedForDeletion ? 'warning' : 'neutral'}
            />

            <IssueCard
              icon={<Sparkles size={16} />}
              title="目录结构"
              description="存在孤立记录或空目录时，建议先刷新媒体库同步状态。"
              count={`${hasResult ? structureIssues.toLocaleString() : '—'} 项`}
              action={structureIssues > 0 ? '重新检查' : undefined}
              onAction={structureIssues > 0 ? onRefresh : undefined}
              tone={structureIssues > 0 ? 'warning' : 'neutral'}
            />
          </div>
        </section>

        <section className="health-section">
          <div className="health-section-heading">
            <h2>缓存空间管理</h2>
            <span className="health-section-note">
              {cacheUsage
                ? `总占用 ${formatBytes(cacheUsage.totalBytes)}（含 ${cacheUsage.activeThumbnailsFiles.toLocaleString()} 张有效缩略图 ${formatBytes(cacheUsage.activeThumbnailsBytes)}，已自动保护）`
                : cacheLoading ? '正在统计缓存目录…' : '按需清理可再生缓存'}
            </span>
          </div>
          <div className="health-issue-list">
            {cacheUsage ? (
              cacheUsage.buckets.map((bucket) => {
                const isClearing = clearingCacheKey === bucket.key;
                const actionLabel = bucket.key === 'orphanThumbnails'
                  ? '清理孤儿缓存'
                  : bucket.key === 'hoverSprites'
                    ? '清空雪碧图'
                    : bucket.key === 'comicCache'
                      ? '清空漫画缓存'
                      : '释放模型空间';
                return (
                  <IssueCard
                    key={bucket.key}
                    icon={<HardDrive size={16} />}
                    title={bucket.label}
                    description={bucket.description}
                    count={bucket.bytes > 0 || bucket.files > 0
                      ? `${formatBytes(bucket.bytes)} · ${bucket.files.toLocaleString()} 个`
                      : '0 B'}
                    action={bucket.bytes > 0 || bucket.files > 0
                      ? (isClearing ? '清理中…' : actionLabel)
                      : undefined}
                    onAction={(bucket.bytes > 0 || bucket.files > 0) && !isClearing
                      ? () => { void handleClearCacheBucket(bucket.key, bucket.label, bucket.bytes); }
                      : undefined}
                    tone={bucket.key === 'orphanThumbnails' && bucket.bytes > 0 ? 'warning' : 'neutral'}
                  />
                );
              })
            ) : (
              <div className="health-empty-state is-muted">
                <HardDrive size={16} />
                <span>{cacheLoading ? '正在扫描缓存占用…' : '暂无缓存统计数据。'}</span>
              </div>
            )}
          </div>
        </section>

        <section className="health-section">
          <div className="health-section-heading">
            <h2>磁盘连接状态</h2>
            <span className="health-section-note">按媒体所在盘符统计</span>
          </div>
          {hasResult && health.unmountedDrives.length > 0 ? (
            <div className="health-drive-list">
              {health.unmountedDrives.map((drive) => (
                <div className="health-drive-row is-offline" key={drive.drive}>
                  <div className="health-drive-icon" aria-hidden="true"><HardDrive size={16} /></div>
                  <div className="health-drive-copy">
                    <strong>{drive.drive}</strong>
                    <span>当前未连接，库内记录已安全保留</span>
                  </div>
                  <span className="health-drive-meta">{drive.files.toLocaleString()} 个 · {formatBytes(drive.bytes)}</span>
                </div>
              ))}
            </div>
          ) : hasResult ? (
            <div className="health-empty-state">
              <CheckCircle2 size={16} />
              <span>所有已导入的磁盘当前均在线且可正常访问。</span>
            </div>
          ) : (
            <div className="health-empty-state is-muted">
              <Activity size={16} />
              <span>{error ? '本次检查失败，暂无法获取磁盘状态。' : loading ? '正在检测已记录的磁盘…' : '等待检查结果。'}</span>
            </div>
          )}
        </section>

        <section className="health-section" id="health-thumbnail-failures">
          <div className="health-log-card">
            <div className="health-log-header">
              <div>
                <h2>缩略图失败日志</h2>
                <span className="health-section-note">重试成功或删除视频后自动移出日志；点击路径进入列表并按名称筛选</span>
              </div>
              <div className="health-log-actions">
                {showFailures && failures.length > 0 && (
                  <button
                    type="button"
                    className="health-log-clear"
                    onClick={async () => {
                      await api.clearThumbnailFailures();
                      setFailures([]);
                    }}
                  >
                    <Trash2 size={13} />
                    <span>清空日志</span>
                  </button>
                )}
                <button type="button" className="health-log-toggle" onClick={() => setShowFailures((value) => !value)}>
                  <span>{showFailures ? '收起日志' : '查看日志'}</span>
                  <ChevronDown size={14} className={showFailures ? 'is-open' : undefined} />
                </button>
              </div>
            </div>
            {showFailures && (
              <div className="health-failure-list">
                {failureError ? (
                  <p className="health-failure-empty" role="alert">读取失败：{failureError}</p>
                ) : failures.length === 0 ? (
                  <p className="health-failure-empty">暂无失败记录。若有缩略图生成失败，路径与原因会显示在这里，重试成功后自动清除。</p>
                ) : (
                  failures.map((failure, index) => (
                    <details key={`${failure.time}-${index}`} className="health-failure-entry">
                      <summary>
                        <span className="health-failure-reason">{failure.reason}</span>
                        {onLocateFailurePath ? (
                          <button
                            type="button"
                            className="health-failure-path-btn"
                            title={`在列表中按名称搜索：${failure.path}`}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              void onLocateFailurePath(failure.path);
                            }}
                          >
                            <span>{failure.path}</span>
                            <ArrowUpRight size={13} />
                          </button>
                        ) : (
                          <strong className="health-failure-path" title={failure.path}>{failure.path}</strong>
                        )}
                        <time>{new Date(failure.time).toLocaleString('zh-CN')}</time>
                      </summary>
                      <pre>{failure.detail}</pre>
                    </details>
                  ))
                )}
              </div>
            )}
          </div>
        </section>

        <MediaToolchainCard />

        <section className="health-section" id="health-db-backups">
          <div className="health-log-card health-backup-card">
            <div className="health-log-header">
              <div>
                <h2>数据库备份与运行日志</h2>
                <span className="health-section-note">
                  自动每日热备并保留最近 5 份快照（当前主库 {formatBytes(backupSummary?.dbSizeBytes ?? 0)}），保护收藏、分类、播放断点与片头片尾跳过标记
                </span>
              </div>
              <div className="health-log-actions">
                <button type="button" className="health-backup-btn is-primary" disabled={backupBusy} onClick={() => { void handleCreateBackup(); }}>
                  <Save size={13} />
                  <span>{backupBusy ? '处理中…' : '立即备份'}</span>
                </button>
                <button type="button" className="health-backup-btn" disabled={backupBusy} onClick={() => { void handleExportBackup(); }}>
                  <Download size={13} />
                  <span>导出副本</span>
                </button>
                <button type="button" className="health-backup-btn" disabled={backupBusy} onClick={() => { void handleRestoreBackup(); }}>
                  <RotateCcw size={13} />
                  <span>从文件恢复</span>
                </button>
                <button type="button" className="health-backup-btn" onClick={() => { void api.openDbBackupsDir(); }}>
                  <FolderOpen size={13} />
                  <span>备份目录</span>
                </button>
                <button type="button" className="health-backup-btn" onClick={() => { void api.openLogsDir(); }}>
                  <FileText size={13} />
                  <span>诊断日志</span>
                </button>
              </div>
            </div>
            {backupSummary && backupSummary.backups.length > 0 ? (
              <div className="health-backup-list">
                {backupSummary.backups.slice(0, 6).map((item) => (
                  <div key={item.fileName} className="health-backup-row">
                    <div className="health-backup-meta">
                      <span className={`health-backup-tag is-${item.kind}`}>
                        {item.kind === 'auto' ? '自动' : item.kind === 'prerestore' ? '恢复前保护' : '手动'}
                      </span>
                      <strong title={item.filePath}>{item.fileName}</strong>
                      <small>{formatBytes(item.sizeBytes)} · {new Date(item.createdAt).toLocaleString('zh-CN')}</small>
                    </div>
                    <button
                      type="button"
                      className="health-backup-restore"
                      disabled={backupBusy}
                      onClick={() => { void handleRestoreBackup(item.filePath); }}
                    >
                      恢复此快照
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="health-failure-empty">暂无历史快照。点击「立即备份」可随时生成当前媒体库的安全快照。</p>
            )}
          </div>
        </section>

        <footer className="health-footer-note">
          <FolderOpen size={14} />
          <span>健康检查仅做只读扫描；如需同步磁盘新增或移除的文件，请点击顶部「刷新媒体库」。</span>
        </footer>
      </div>
    </div>
  );
}
