import type {
  AudioCaptionDevicePreference,
  AudioCaptionOverwritePolicy,
  AudioCaptionSpeedMode,
  AudioCaptionTask,
  AudioTranscriptionLanguage,
  AudioTranscriptionModel,
  Folder,
} from '../types';

interface AudioCaptionConfigSidebarProps {
  totalTracksCount: number;
  folderScopedCount: number;
  selectedFolderId: number | 'all';
  folderOptions: Array<{ folder: Folder; count: number }>;
  model: AudioTranscriptionModel;
  language: AudioTranscriptionLanguage;
  speedMode: AudioCaptionSpeedMode;
  overwritePolicy: AudioCaptionOverwritePolicy;
  device: AudioCaptionDevicePreference;
  active: boolean;
  captionTask: AudioCaptionTask | null;
  onChangeFolderId: (id: number | 'all') => void;
  onChangeModel: (model: AudioTranscriptionModel) => void;
  onChangeLanguage: (language: AudioTranscriptionLanguage) => void;
  onChangeSpeedMode: (mode: AudioCaptionSpeedMode) => void;
  onChangeOverwritePolicy: (policy: AudioCaptionOverwritePolicy) => void;
  onChangeDevice: (device: AudioCaptionDevicePreference) => void;
}

export function AudioCaptionConfigSidebar({
  totalTracksCount,
  folderScopedCount,
  selectedFolderId,
  folderOptions,
  model,
  language,
  speedMode,
  overwritePolicy,
  device,
  active,
  captionTask,
  onChangeFolderId,
  onChangeModel,
  onChangeLanguage,
  onChangeSpeedMode,
  onChangeOverwritePolicy,
  onChangeDevice,
}: AudioCaptionConfigSidebarProps) {
  return (
    <aside className="caption-wb-config" aria-label="识别参数配置">
      <div className="caption-wb-field">
        <label className="caption-wb-field-label" htmlFor="caption-folder-scope">
          <span>音频目录范围</span>
          <small>{folderScopedCount} 首</small>
        </label>
        <select
          id="caption-folder-scope"
          className="caption-wb-select"
          value={selectedFolderId === 'all' ? 'all' : String(selectedFolderId)}
          onChange={(event) => {
            const value = event.target.value;
            onChangeFolderId(value === 'all' ? 'all' : Number(value));
          }}
        >
          <option value="all">全部音频库（{totalTracksCount} 首）</option>
          {folderOptions.map(({ folder, count }) => (
            <option key={folder.id} value={String(folder.id)}>
              {folder.name}（{count} 首）
            </option>
          ))}
        </select>
      </div>

      <div className="caption-wb-field">
        <div className="caption-wb-field-label">
          <span>识别模型</span>
          <small>首次自动下载</small>
        </div>
        <div className="caption-wb-card-grid">
          <button
            type="button"
            className={'caption-wb-option-card' + (model === 'base' ? ' is-active' : '')}
            disabled={active}
            onClick={() => onChangeModel('base')}
          >
            <strong>标准模型</strong>
            <span>base · 148 MB</span>
            <small>速度更快，适合清晰人声</small>
          </button>
          <button
            type="button"
            className={'caption-wb-option-card' + (model === 'small' ? ' is-active' : '')}
            disabled={active}
            onClick={() => onChangeModel('small')}
          >
            <strong>高精度模型</strong>
            <span>small · 488 MB</span>
            <small>中英混读与背景音更准</small>
          </button>
        </div>
      </div>

      <div className="caption-wb-field">
        <div className="caption-wb-field-label">
          <span>识别语言</span>
          <small>指定语言更稳</small>
        </div>
        <div className="caption-wb-segmented">
          {([
            ['zh', '中文'],
            ['auto', '自动检测'],
            ['en', '英语'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={language === value ? 'is-active' : undefined}
              disabled={active}
              onClick={() => onChangeLanguage(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="caption-wb-field">
        <div className="caption-wb-field-label">
          <span>解码速度档位</span>
          <small>{speedMode === 'fast' ? '束宽 1' : speedMode === 'accurate' ? '束宽 5' : '束宽 3'}</small>
        </div>
        <div className="caption-wb-segmented">
          {([
            ['fast', '极速'],
            ['balanced', '平衡推荐'],
            ['accurate', '高精'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={speedMode === value ? 'is-active' : undefined}
              disabled={active}
              onClick={() => onChangeSpeedMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="caption-wb-hint">
          {speedMode === 'fast'
            ? '极速贪心解码，批量长音频速度提升约 3~5 倍，偶有轻微错字。'
            : speedMode === 'accurate'
              ? '更深束搜索（beam=5），耗时较长，适合精校重要音频。'
              : '兼顾速度与准确率（beam=3），比旧版默认快约 2 倍。'}
        </p>
      </div>

      <div className="caption-wb-field">
        <div className="caption-wb-field-label">
          <span>已有歌词处理策略</span>
        </div>
        <div className="caption-wb-policy-list">
          {([
            ['skip', '跳过已有歌词', '同目录已有 .lrc 时直接跳过；仅有缓存歌词时自动迁移到音频目录。'],
            ['upgrade_base', '补缺 + 升级旧标准模型', '未识别的直接生成；之前用标准模型生成的自动升级为高精度，保留手动歌词。'],
            ['overwrite', '全部覆盖重跑', '忽略已有 .lrc 文件，对全部勾选音频重新识别并覆盖写入。'],
          ] as const).map(([value, title, desc]) => (
            <button
              key={value}
              type="button"
              className={'caption-wb-policy-item' + (overwritePolicy === value ? ' is-active' : '')}
              disabled={active}
              onClick={() => onChangeOverwritePolicy(value)}
            >
              <strong>{title}</strong>
              <span>{desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="caption-wb-field">
        <div className="caption-wb-field-label">
          <span>计算设备</span>
          <small>{captionTask?.runtimeDevice === 'gpu' ? '当前：GPU' : '不可用自动回退 CPU'}</small>
        </div>
        <div className="caption-wb-segmented">
          <button
            type="button"
            className={device === 'auto' ? 'is-active' : undefined}
            disabled={active}
            onClick={() => onChangeDevice('auto')}
          >
            自动优先 GPU
          </button>
          <button
            type="button"
            className={device === 'cpu' ? 'is-active' : undefined}
            disabled={active}
            onClick={() => onChangeDevice('cpu')}
          >
            仅 CPU
          </button>
        </div>
      </div>
    </aside>
  );
}
