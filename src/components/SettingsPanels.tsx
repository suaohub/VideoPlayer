import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Check, ChevronRight, Eye, EyeOff, FolderOpen, FolderPlus, HardDrive,
  Image as ImageIcon, Info, Loader2, Moon, Plus, RefreshCw, ShieldCheck, Sun, Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { Folder } from '../types';
import type { SettingsModalProps } from './SettingsModal';
import { formatBytes } from '../formatBytes';
import { getThemePaletteMeta, THEME_PALETTES, themeHasBackdropArt } from '../themePalettes';
import { DEFAULT_THEME_BACKDROP_BLUR, DEFAULT_THEME_BACKDROP_OPACITY } from '../hooks/usePreferences';

const ICON = { size: 15, strokeWidth: 1.8 } as const;

function PanelHeading({ icon, title, description, action }: {
  icon: ReactNode; title: string; description: string; action?: ReactNode;
}) {
  return <div className="preferences-heading">
    <div className="preferences-heading-icon">{icon}</div>
    <div className="preferences-heading-copy"><h3>{title}</h3><p>{description}</p></div>
    {action}
  </div>;
}

export function LibrarySettingsPanel({
  onImport, importing, importProgress, onClearCache, onClearPlaybackHistory, onRefreshLibrary, refreshing,
  categoryTooltipEnabled, onCategoryTooltipEnabledChange, hoverPreviewEnabled, onHoverPreviewEnabledChange, folders, foldersLoading, foldersError, onOpenFolder,
}: Pick<SettingsModalProps,
  'onImport' | 'importing' | 'importProgress' | 'onClearCache' | 'onClearPlaybackHistory' | 'onRefreshLibrary' | 'refreshing'
  | 'categoryTooltipEnabled' | 'onCategoryTooltipEnabledChange' | 'hoverPreviewEnabled' | 'onHoverPreviewEnabledChange'> & {
    folders: Folder[]; foldersLoading: boolean; foldersError: string | null; onOpenFolder: (folder: Folder) => void;
  }) {
  const [clearingHistory, setClearingHistory] = useState(false);
  const [autoSkipIntro, setAutoSkipIntro] = useState(true);
  const [autoSkipOutro, setAutoSkipOutro] = useState(true);
  const [autoWatchFolders, setAutoWatchFolders] = useState(false);
  useEffect(() => {
    void Promise.all([
      api.getSetting('autoSkipIntro'),
      api.getSetting('autoSkipOutro'),
      api.getSetting('autoWatchFolders'),
    ])
      .then(([introVal, outroVal, watchVal]) => {
        setAutoSkipIntro(introVal !== '0');
        setAutoSkipOutro(outroVal !== '0');
        setAutoWatchFolders(watchVal === '1');
      })
      .catch(() => {});
  }, []);
  const roots = folders.filter(folder => folder.parent_id == null || folder.import_root_id === folder.id);
  const progress = importProgress && importProgress.total > 0
    ? Math.min(100, Math.max(0, importProgress.current / importProgress.total * 100)) : 0;
  return <section className="settings-panel-library preferences-panel">
    <PanelHeading icon={<FolderPlus size={21} />} title="媒体库" description="管理媒体来源、索引与本地缓存。" />
    <div className="preferences-card">
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>添加媒体来源 <span className="preferences-badge">本地索引</span></h4><p>支持视频、音频、小说和漫画图片文件夹，源文件保留在原位置。</p></div>
        <button className="preferences-button is-primary" onClick={onImport} disabled={importing || refreshing}>
          {importing ? <Loader2 {...ICON} className="spin" /> : <FolderPlus {...ICON} />}{importing ? '导入中…' : '导入文件夹'}
        </button>
      </div>
      {importing && importProgress && <div className="preferences-import-progress" role="status">
        <div><strong>正在扫描 {importProgress.current.toLocaleString()} / {importProgress.total.toLocaleString()}</strong><span>{Math.round(progress)}%</span></div>
        <progress max={100} value={progress} aria-label="媒体导入进度" />
        <p title={importProgress.file}>{importProgress.file}</p>
      </div>}
      <div className="preferences-list-caption"><span>已导入目录 <b>{roots.length}</b></span><span>媒体来源</span></div>
      <div className="preferences-source-list">
        {roots.map(folder => <div className="preferences-source-row" key={folder.id}>
          <div className="preferences-source-icon"><HardDrive size={18} /></div>
          <div className="preferences-source-copy"><strong title={folder.path}>{folder.path}</strong><span>{folder.name}{folder.total_size != null && ` · 已索引 ${formatBytes(folder.total_size)}`}</span></div>
          <button className="preferences-icon-button" onClick={() => onOpenFolder(folder)} title={`打开目录：${folder.path}`} aria-label={`打开目录：${folder.name}`}><FolderOpen {...ICON} /></button>
        </div>)}
        {!roots.length && <div className="preferences-inline-empty">{foldersLoading ? '正在读取媒体来源…' : foldersError ?? '尚未添加媒体来源，导入文件夹后会显示在这里。'}</div>}
      </div>
    </div>
    <div className="preferences-card preferences-maintenance">
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>清除播放记录</h4><p>清空最近播放、播放断点和阅读进度，保留媒体、收藏与分类。</p></div>
        <button className="preferences-button is-danger" disabled={clearingHistory} onClick={async () => {
          setClearingHistory(true);
          try { await onClearPlaybackHistory(); } finally { setClearingHistory(false); }
        }}>{clearingHistory ? <Loader2 {...ICON} className="spin" /> : <Trash2 {...ICON} />}{clearingHistory ? '清除中…' : '清除播放记录'}</button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>清理媒体库缓存</h4><p>清空媒体索引、目录、标签和缩略图。原始媒体文件不受影响。</p></div>
        <button className="preferences-button is-danger" onClick={onClearCache} disabled={importing || refreshing}><Trash2 {...ICON} />清除缓存</button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>检查失效媒体</h4><p>刷新已导入目录，检查并清理已被其他程序删除的媒体记录。</p></div>
        <button className="preferences-button" onClick={onRefreshLibrary} disabled={refreshing || importing}><RefreshCw {...ICON} className={refreshing ? 'spin' : undefined} />{refreshing ? '检查中…' : '开始检查'}</button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>悬浮快捷分类 <span className="preferences-badge is-green">推荐</span></h4><p>鼠标悬停媒体卡片时，显示快捷分类浮层。</p></div>
        <button className={`preferences-switch${categoryTooltipEnabled ? ' is-on' : ''}`} role="switch" aria-checked={categoryTooltipEnabled} aria-label="悬浮快捷分类" onClick={() => onCategoryTooltipEnabledChange(!categoryTooltipEnabled)}><span /></button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>悬浮视频预览</h4><p>鼠标悬停视频卡片时生成并滑动预览多帧画面；关闭可彻底避免后台截帧开销。</p></div>
        <button className={`preferences-switch${hoverPreviewEnabled ? ' is-on' : ''}`} role="switch" aria-checked={hoverPreviewEnabled} aria-label="悬浮视频预览" onClick={() => onHoverPreviewEnabledChange(!hoverPreviewEnabled)}><span /></button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>自动跳过片头 <span className="preferences-badge is-green">不改原文件</span></h4><p>播放已保存片头标记的视频时，自动跳过片头区间，完整保留云盘秒传哈希。</p></div>
        <button
          className={`preferences-switch${autoSkipIntro ? ' is-on' : ''}`}
          role="switch"
          aria-checked={autoSkipIntro}
          aria-label="自动跳过片头"
          onClick={() => {
            const next = !autoSkipIntro;
            setAutoSkipIntro(next);
            void api.setSetting('autoSkipIntro', next ? '1' : '0');
          }}
        ><span /></button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>自动跳过片尾</h4><p>播放到达已标记的片尾起点时自动标记已看完；多集播放列表自动切换下一集。</p></div>
        <button
          className={`preferences-switch${autoSkipOutro ? ' is-on' : ''}`}
          role="switch"
          aria-checked={autoSkipOutro}
          aria-label="自动跳过片尾"
          onClick={() => {
            const next = !autoSkipOutro;
            setAutoSkipOutro(next);
            void api.setSetting('autoSkipOutro', next ? '1' : '0');
          }}
        ><span /></button>
      </div>
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>自动监听本地目录变更 <span className="preferences-badge">按需开启</span></h4><p>在资源管理器新增或删除文件时自动同步媒体库；移动硬盘或超大容量 NAS 建议保持关闭。</p></div>
        <button
          className={`preferences-switch${autoWatchFolders ? ' is-on' : ''}`}
          role="switch"
          aria-checked={autoWatchFolders}
          aria-label="自动监听本地目录变更"
          onClick={() => {
            const next = !autoWatchFolders;
            setAutoWatchFolders(next);
            void api.setFolderWatchEnabled(next);
          }}
        ><span /></button>
      </div>
    </div>
    <p className="preferences-footnote"><Info size={13} />视频编码信息可在健康中心手动生成；缩略图进度与失败记录也可在那里查看。</p>
  </section>;
}

export function HiddenFoldersSettingsPanel({ hiddenFolders, onRestoreHiddenFolder, onHideFolder, folders, foldersLoading }: Pick<SettingsModalProps,
  'hiddenFolders' | 'onRestoreHiddenFolder' | 'onHideFolder'> & { folders: Folder[]; foldersLoading: boolean }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [folderId, setFolderId] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => void | Promise<void>) => {
    setWorking(true); setError(null);
    try { await action(); } catch { setError('目录状态更新失败，请重试。'); } finally { setWorking(false); }
  };
  return <section className="settings-panel-hidden preferences-panel">
    <PanelHeading icon={<EyeOff size={21} />} title="隐藏目录与隐私" description="从日常浏览中收起指定媒体，保留磁盘文件与库内记录。"
      action={<button className="preferences-button is-primary" aria-expanded={pickerOpen} onClick={() => { setPickerOpen(!pickerOpen); setFolderId(''); }}><Plus {...ICON} />添加隐藏目录</button>} />
    {pickerOpen && <div className="preferences-folder-picker">
      <label htmlFor="settings-hidden-folder">选择已导入的目录</label>
      <div><select id="settings-hidden-folder" value={folderId} onChange={event => setFolderId(event.target.value)} disabled={working || foldersLoading}>
        <option value="">{foldersLoading ? '正在读取目录…' : '选择要隐藏的目录…'}</option>
        {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
      </select><button className="preferences-button is-primary" disabled={!folderId || working} onClick={() => {
        const folder = folders.find(item => item.id === Number(folderId));
        if (folder) void run(async () => { await onHideFolder(folder); setPickerOpen(false); });
      }}>{working ? <Loader2 {...ICON} className="spin" /> : <EyeOff {...ICON} />}隐藏目录</button></div>
      <p>目录及其子目录将一起隐藏，执行前会再次确认。</p>
    </div>}
    <div className="preferences-privacy-banner"><div><ShieldCheck size={20} /></div><p><strong>文件与记录完整保留</strong>隐藏后，目录及其子目录不再出现在目录树、媒体列表和统计中。导入记录、收藏、分类和缩略图仍会保留，恢复显示后可继续使用。</p></div>
    <div className="preferences-hidden-section">
      <div className="preferences-subheading"><h4>当前隐藏的目录 <span>{hiddenFolders.length} 个</span></h4><span>包含该目录下的所有子目录</span></div>
      {hiddenFolders.length ? <div className="preferences-hidden-list">
        {hiddenFolders.map(folder => <article className="preferences-hidden-item" key={folder.id}>
          <div className="preferences-source-icon"><EyeOff size={18} /></div>
          <div className="preferences-source-copy"><strong title={folder.path}>{folder.name}</strong><span className="preferences-folder-path" title={folder.path}>{folder.path}</span><small>仅隐藏显示 · 原始文件保留</small></div>
          <button className="preferences-button is-quiet" onClick={() => void run(() => onRestoreHiddenFolder(folder))} disabled={working}><Eye {...ICON} />恢复显示</button>
        </article>)}
      </div> : <div className="preferences-hidden-empty"><div><FolderOpen size={29} /></div><strong>暂无隐藏目录</strong><p>需要收起某个目录时，可点击上方按钮添加，<br />也可在主窗口的目录树中右键选择“隐藏目录及子目录”。</p></div>}
      {error && <p className="preferences-error" role="alert">{error}</p>}
    </div>
    <div className="preferences-privacy-note"><Info size={15} /><div><strong>隐藏仅改变显示范围</strong><p>此功能不对文件加密，也不会移动或删除文件；如需再次浏览，点击对应目录的“恢复显示”。</p></div></div>
  </section>;
}

export function AppearanceSettingsPanel({
  theme, onThemeChange, themePalette, onThemePaletteChange,
  themeBackdropOpacity, onThemeBackdropOpacityChange, themeBackdropBlur, onThemeBackdropBlurChange,
  backgroundImagePath, backgroundOpacity, onSelectBackground, onClearBackground,
  onBackgroundOpacityChange, settingsBackdropBlur, onSettingsBackdropBlurChange, transparencyAreas, onTransparencyAreasChange,
  mediaNavMode, onMediaNavModeChange,
}: Pick<SettingsModalProps,
  'theme' | 'onThemeChange' | 'backgroundImagePath' | 'backgroundOpacity' | 'onSelectBackground' | 'onClearBackground'
  | 'themePalette' | 'onThemePaletteChange' | 'themeBackdropOpacity' | 'onThemeBackdropOpacityChange'
  | 'themeBackdropBlur' | 'onThemeBackdropBlurChange'
  | 'onBackgroundOpacityChange' | 'settingsBackdropBlur' | 'onSettingsBackdropBlurChange' | 'transparencyAreas' | 'onTransparencyAreasChange'
  | 'mediaNavMode' | 'onMediaNavModeChange'>) {
  const activePaletteMeta = getThemePaletteMeta(themePalette);
  const showThemeBackdropTuning = themeHasBackdropArt(themePalette);
  const isDefaultBackdropTuning = themeBackdropOpacity === DEFAULT_THEME_BACKDROP_OPACITY && themeBackdropBlur === DEFAULT_THEME_BACKDROP_BLUR;
  return <section className="settings-panel-appearance preferences-panel">
    <PanelHeading icon={<ImageIcon size={21} />} title="外观与个性化" description="定制主题、壁纸与透明效果，打造熟悉的浏览空间。" />
    <div className="preferences-appearance-section">
      <div className="preferences-subheading"><h4>主题模式 <span>Theme Mode</span></h4></div>
      <div className="preferences-theme-options" role="group" aria-label="主题模式">
        {(['day', 'night'] as const).map(value => <button key={value} className={`preferences-theme-card is-${value}${theme === value ? ' is-selected' : ''}`} aria-pressed={theme === value} onClick={() => onThemeChange(value)}>
          <span className="preferences-theme-preview" aria-hidden="true"><span /><span><i /><i><b /><b /><b /></i></span></span>
          <span className="preferences-theme-label">{value === 'day' ? <Sun {...ICON} /> : <Moon {...ICON} />}{value === 'day' ? '日间主题' : '夜间主题'}</span>
          {theme === value && <span className="preferences-theme-check"><Check size={11} strokeWidth={3} /></span>}
        </button>)}
      </div>
    </div>
    <div className="preferences-appearance-section">
      <div className="preferences-subheading"><h4>媒体分类与目录交互</h4><span>切换“全部/视频/音频/小说/漫画”的位置与目录树联动方式</span></div>
      <div className="preferences-nav-mode-options" role="group" aria-label="媒体分类与目录交互">
        {([
          {
            value: 'sidebar',
            title: '侧栏联动',
            badge: '推荐',
            description: '分类切换放在左侧目录树上方，切换类型时同步过滤下方目录',
          },
          {
            value: 'toolbar',
            title: '顶栏筛选',
            badge: null,
            description: '左侧始终显示全部目录，右侧工具栏筛选当前目录下的媒体类型',
          },
        ] as const).map(option => (
          <button
            key={option.value}
            type="button"
            className={`preferences-nav-mode-card is-${option.value}${mediaNavMode === option.value ? ' is-selected' : ''}`}
            aria-pressed={mediaNavMode === option.value}
            onClick={() => onMediaNavModeChange(option.value)}
          >
            <span className="preferences-nav-mode-preview" aria-hidden="true">
              <span className="nav-preview-sidebar">
                <i className="nav-preview-tabs" />
                <i className="nav-preview-tree" />
              </span>
              <span className="nav-preview-main">
                <i className="nav-preview-toolbar" />
                <i className="nav-preview-grid"><b /><b /><b /></i>
              </span>
            </span>
            <span className="preferences-nav-mode-copy">
              <strong>{option.title}{option.badge && <span className="preferences-badge">{option.badge}</span>}</strong>
              <small>{option.description}</small>
            </span>
            {mediaNavMode === option.value && <span className="preferences-theme-check"><Check size={11} strokeWidth={3} /></span>}
          </button>
        ))}
      </div>
    </div>
    <div className="preferences-appearance-section">
      <div className="preferences-subheading"><h4>界面主题</h4></div>
      <div className="theme-palette-grid" role="group" aria-label="界面主题">
        {THEME_PALETTES.map(palette => (
          <button
            key={palette.id}
            className="theme-palette-card"
            type="button"
            data-palette-preview={palette.id}
            aria-pressed={themePalette === palette.id}
            onClick={() => onThemePaletteChange(palette.id)}
          >
            <span className="theme-palette-art" aria-hidden="true">
              {'hasBackdropArt' in palette && palette.hasBackdropArt && <span className="theme-palette-kind-badge">壁纸</span>}
              <span className="theme-palette-mini"><i /><b /><b /><b /></span>
            </span>
            <span className="theme-palette-caption">
              <strong>{palette.name}</strong>
              <small>{palette.description}</small>
            </span>
            {themePalette === palette.id && <span className="theme-palette-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
          </button>
        ))}
      </div>
      {showThemeBackdropTuning && !backgroundImagePath && (
        <div className="preferences-wallpaper-card theme-backdrop-tuning-card">
          <div className="preferences-action-row">
            <div className="preferences-copy">
              <h4>{activePaletteMeta.name} · 主题壁纸显示</h4>
              <p>实时调节当前壁纸主题的画面透明度与清晰度，背景立即生效。</p>
            </div>
            <button
              type="button"
              className="preferences-button"
              disabled={isDefaultBackdropTuning}
              onClick={() => {
                onThemeBackdropOpacityChange(DEFAULT_THEME_BACKDROP_OPACITY);
                onThemeBackdropBlurChange(DEFAULT_THEME_BACKDROP_BLUR);
              }}
            >
              恢复默认
            </button>
          </div>
          <div className="preferences-slider-block">
            <div>
              <label htmlFor="settings-theme-backdrop-opacity">壁纸透明度 <small>调节画面显色与可见强度</small></label>
              <output htmlFor="settings-theme-backdrop-opacity">{themeBackdropOpacity}%</output>
            </div>
            <input
              id="settings-theme-backdrop-opacity"
              className="app-range"
              type="range"
              min={0}
              max={100}
              step={1}
              value={themeBackdropOpacity}
              style={{ '--range-progress': `${themeBackdropOpacity}%` } as CSSProperties}
              onChange={(event) => onThemeBackdropOpacityChange(Number(event.target.value))}
            />
            <div className="preferences-slider-ticks"><span>0% · 隐藏壁纸</span><span>50% · 柔和</span><span>100% · 完整显色</span></div>
          </div>
          <div className="preferences-slider-block">
            <div>
              <label htmlFor="settings-theme-backdrop-blur">壁纸清晰度 <small>0px 为原画清晰，向右柔和虚化</small></label>
              <output htmlFor="settings-theme-backdrop-blur">{themeBackdropBlur === 0 ? '原画' : `${themeBackdropBlur}px`}</output>
            </div>
            <input
              id="settings-theme-backdrop-blur"
              className="app-range"
              type="range"
              min={0}
              max={16}
              step={1}
              value={themeBackdropBlur}
              style={{ '--range-progress': `${(themeBackdropBlur / 16) * 100}%` } as CSSProperties}
              onChange={(event) => onThemeBackdropBlurChange(Number(event.target.value))}
            />
            <div className="preferences-slider-ticks"><span>0px · 原画高清</span><span>8px · 柔焦</span><span>16px · 朦胧</span></div>
          </div>
        </div>
      )}
      {backgroundImagePath && themePalette !== 'classic' && <p className="theme-palette-note">当前显示自定义壁纸，已叠加主题前景动效与控件风格；恢复默认壁纸可呈现完整背景插画。</p>}
    </div>
    <div className="preferences-wallpaper-card">
      <div className="preferences-action-row">
        <div className="preferences-copy"><h4>壁纸背景与视觉穿透</h4><p>{backgroundImagePath ? '已选壁纸，可调节显示强度与透出区域。' : '选择本地图片作为主窗口背景。'}</p></div>
        <div className="preferences-button-group">
          <button className="preferences-button" onClick={onClearBackground} disabled={!backgroundImagePath}>恢复默认</button>
          <button className="preferences-button is-primary" onClick={onSelectBackground}><ImageIcon {...ICON} />{backgroundImagePath ? '更换壁纸' : '选择壁纸'}</button>
        </div>
      </div>
      {backgroundImagePath && <div className="preferences-wallpaper-path" title={backgroundImagePath}><ImageIcon size={13} /><span>{backgroundImagePath}</span></div>}
      {backgroundImagePath && <div className="preferences-slider-block">
        <div><label htmlFor="settings-wallpaper-opacity">壁纸显示强度</label><output htmlFor="settings-wallpaper-opacity">{backgroundOpacity}%</output></div>
        <input id="settings-wallpaper-opacity" className="app-range" type="range" min={0} max={100} value={backgroundOpacity} style={{ '--range-progress': `${backgroundOpacity}%` } as CSSProperties} onChange={event => onBackgroundOpacityChange(Number(event.target.value))} />
        <div className="preferences-slider-ticks"><span>0% · 隐藏壁纸</span><span>50%</span><span>100% · 完整显示</span></div>
      </div>}
      <div className="preferences-slider-block">
        <div><label htmlFor="settings-backdrop-blur">设置窗口背景模糊 <small>实时调节弹窗后方的主界面</small></label><output htmlFor="settings-backdrop-blur">{settingsBackdropBlur}px</output></div>
        <input id="settings-backdrop-blur" className="app-range" type="range" min={0} max={30} step={1} value={settingsBackdropBlur} style={{ '--range-progress': `${settingsBackdropBlur / 30 * 100}%` } as CSSProperties} onChange={event => onSettingsBackdropBlurChange(Number(event.target.value))} />
        <div className="preferences-slider-ticks"><span>0px · 关闭模糊</span><span>15px</span><span>30px · 柔和</span></div>
      </div>
    </div>
    <div className="preferences-appearance-section">
      <div className="preferences-subheading"><h4>透明效果使用范围</h4><span>选择壁纸时自动开启对应透出范围，仍可在此手动关闭</span></div>
      <div className="preferences-transparency-options">
        {([
          ['toolbar', '顶部工具栏', 'Header Glass'],
          ['sidebar', '左侧目录', 'Sidebar Acrylic'],
          ['content', '内容卡片', 'Poster Cards'],
          ['overview', '概览海报背景', '概览页面、主海报与推荐片单'],
        ] as const).map(([key, label, detail]) => <label className={`preferences-transparency-option${transparencyAreas[key] ? ' is-selected' : ''}`} key={key}>
          <input type="checkbox" checked={transparencyAreas[key]} onChange={event => onTransparencyAreasChange({ ...transparencyAreas, [key]: event.target.checked })} />
          <span><strong>{label}</strong><small>{detail}</small></span>
        </label>)}
      </div>
    </div>
    <details className="preferences-help"><summary><ChevronRight size={15} /><strong>使用说明与快捷键</strong><span>展开 / 折叠</span></summary>
      <div className="preferences-help-grid">
        <div><h4>播放器核心操作</h4><p>播放 / 暂停 <kbd>Space</kbd></p><p>后退 / 前进 5 秒 <span><kbd>←</kbd> <kbd>→</kbd></span></p><p>退出播放 <span><kbd>Enter</kbd> / <kbd>Esc</kbd></span></p></div>
        <div><h4>画面与截图</h4><span>旋转、水平镜像、壁纸截图与播放器操作的当前绑定，可在“快捷键”设置中查看、修改并检测冲突。</span></div>
        <div><h4>整理与回收站</h4><span>分类标记后需执行整理；删除标记会先进入应用回收站，确认后才从磁盘删除。</span></div>
        <div><h4>健康中心</h4><span>手动生成视频编码信息，查看缩略图生成进度与失败记录；全速模式最多并行处理 8 个缩略图任务。</span></div>
        <div><h4>媒体库与收藏</h4><span>导入文件或文件夹建立索引；目录树可筛选范围，卡片心形按钮用于收藏。</span></div>
        <div><h4>界面操作</h4><p>聚焦搜索 <kbd>Ctrl + K</kbd></p><p>关闭弹窗或菜单 <kbd>Esc</kbd></p><span>鼠标滚轮可调整媒体卡片大小。</span></div>
      </div>
    </details>
  </section>;
}
