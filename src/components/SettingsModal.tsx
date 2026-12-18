import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Settings, X, Search, FolderPlus, Loader2, Trash2, Image as ImageIcon, FolderKanban, Plus, FolderOpen, EyeOff, SlidersHorizontal, RefreshCw, GripVertical, Film, Zap, Info, type LucideIcon,
} from 'lucide-react';
import { Folder, ImportProgress, OrganizeCategory, Theme } from '../types';
import { api } from '../api';
import './SettingsModal.css';
import { useAppFeedback } from './AppFeedback';
import type { TransparencyAreas } from '../App';
import { AppearanceSettingsPanel, HiddenFoldersSettingsPanel, LibrarySettingsPanel } from './SettingsPanels';
import './SettingsPanels.css';
import { ShortcutSettings } from './ShortcutSettings';
import type { ThemePalette } from '../themePalettes';

export interface SettingsModalProps {
  onClose: () => void;
  // 媒体库
  onImport: () => void;
  importing: boolean;
  importProgress: ImportProgress | null;
  onClearCache: () => void;
  onClearPlaybackHistory: () => Promise<void>;
  onRefreshLibrary: () => void;
  refreshing: boolean;
  hiddenFolders: Folder[];
  onRestoreHiddenFolder: (folder: Folder) => void | Promise<void>;
  onHideFolder: (folder: Folder) => void | Promise<void>;
  // 外观
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  themePalette: ThemePalette;
  onThemePaletteChange: (palette: ThemePalette) => void;
  backgroundImagePath: string | null;
  backgroundOpacity: number;
  onSelectBackground: () => void;
  onClearBackground: () => void;
  onBackgroundOpacityChange: (value: number) => void;
  settingsBackdropBlur: number;
  onSettingsBackdropBlurChange: (value: number) => void;
  transparencyAreas: TransparencyAreas;
  onTransparencyAreasChange: (value: TransparencyAreas) => void;
  organizeCategories: OrganizeCategory[];
  onCreateOrganizeCategory: (name: string) => void;
  onDeleteOrganizeCategory: (categoryId: number) => void;
  onToggleOrganizeCategory: (categoryId: number, enabled: boolean) => void;
  onReorderOrganizeCategories: (categoryIds: number[]) => void;
  organizeOutputPath: string | null;
  onSelectOrganizeOutputFolder: () => void;
  onClearOrganizeOutputFolder: () => void;
  onOrganizeFolder: () => void;
  organizing: boolean;
  categoryTooltipEnabled: boolean;
  onCategoryTooltipEnabledChange: (enabled: boolean) => void;
}

const ICON = { size: 16, strokeWidth: 1.75 } as const;
type SettingsSection = 'hidden' | 'library' | 'organize' | 'appearance' | 'shortcuts';
const DEFAULT_SETTINGS_TAB_ORDER: SettingsSection[] = ['library', 'organize', 'hidden', 'appearance', 'shortcuts'];
const SETTINGS_TAB_LABELS: Record<SettingsSection, string> = {
  hidden: '隐藏目录', library: '媒体库', organize: '视频整理', appearance: '外观', shortcuts: '快捷键',
};
const SETTINGS_TAB_ICONS: Record<SettingsSection, LucideIcon> = {
  hidden: EyeOff, library: FolderPlus, organize: FolderKanban, appearance: ImageIcon, shortcuts: SlidersHorizontal,
};

function organizeFolderName(outputPath: string | null): string {
  if (!outputPath) return '整理';
  const normalized = outputPath.replace(/\//g, '\\').replace(/[\\]+$/, '');
  const segments = normalized.split('\\').filter(Boolean);
  const name = segments[segments.length - 1] ?? '';
  return /^[A-Za-z]:$/.test(name) ? '整理' : name || '整理';
}

function matchesCategorySearch(name: string, terms: string[]): boolean {
  const normalized = name.normalize('NFKC').toLowerCase();
  return terms.every(term => {
    let position = 0;
    for (const character of term) {
      const index = normalized.indexOf(character, position);
      if (index < 0) return false;
      position = index + character.length;
    }
    return true;
  });
}

export function SettingsModal(props: SettingsModalProps) {
  const { confirm: confirmDialog, notify } = useAppFeedback();
  const {
    onClose, importing, refreshing, hiddenFolders, settingsBackdropBlur,
    organizeCategories,
    onCreateOrganizeCategory, onDeleteOrganizeCategory, onToggleOrganizeCategory,
    onReorderOrganizeCategories,
    organizeOutputPath, onSelectOrganizeOutputFolder, onClearOrganizeOutputFolder,
    onOrganizeFolder, organizing,
  } = props;
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const categorySearchRef = useRef<HTMLInputElement>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>('library');
  const [tabOrder, setTabOrder] = useState<SettingsSection[]>(DEFAULT_SETTINGS_TAB_ORDER);
  const [draggingTab, setDraggingTab] = useState<SettingsSection | null>(null);
  const [draggingCategoryId, setDraggingCategoryId] = useState<number | null>(null);
  const [dropCategoryId, setDropCategoryId] = useState<number | null>(null);
  const [settingsFolders, setSettingsFolders] = useState<Folder[]>([]);
  const [settingsFoldersLoading, setSettingsFoldersLoading] = useState(true);
  const [settingsFoldersError, setSettingsFoldersError] = useState<string | null>(null);
  const categorySearchTerms = categorySearch.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const visibleCategories = categorySearchTerms.length
    ? organizeCategories.filter(category => matchesCategorySearch(category.name, categorySearchTerms))
    : organizeCategories;

  useEffect(() => {
    let disposed = false;
    setSettingsFoldersLoading(true);
    setSettingsFoldersError(null);
    void api.getFolderTree().then(folders => {
      if (!disposed) setSettingsFolders(folders);
    }).catch(() => {
      if (!disposed) setSettingsFoldersError('暂时无法读取媒体来源，请关闭设置后重试。');
    }).finally(() => {
      if (!disposed) setSettingsFoldersLoading(false);
    });
    return () => { disposed = true; };
  }, [importing, refreshing, hiddenFolders]);

  const openSourceFolder = async (folder: Folder) => {
    try {
      const result = await api.openFolderDirectory(folder.path);
      if (!result.success) notify(result.missing ? '目录暂不可用，请检查磁盘是否连接。' : result.error ?? '无法打开目录。', 'warning');
    } catch { notify('无法打开目录，请稍后重试。', 'warning'); }
  };

  useEffect(() => {
    void api.getSetting('settingsTabOrder').then((saved) => {
      if (!saved) return;
      try {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) {
          const migrated = parsed.filter((item): item is SettingsSection =>
            item !== 'all' && DEFAULT_SETTINGS_TAB_ORDER.includes(item as SettingsSection));
          const unique = [...new Set(migrated)];
          setTabOrder([...unique, ...DEFAULT_SETTINGS_TAB_ORDER.filter(item => !unique.includes(item))]);
          if (JSON.stringify(parsed) !== JSON.stringify([...unique, ...DEFAULT_SETTINGS_TAB_ORDER.filter(item => !unique.includes(item))])) {
            void api.setSetting('settingsTabOrder', JSON.stringify([...unique, ...DEFAULT_SETTINGS_TAB_ORDER.filter(item => !unique.includes(item))]));
          }
        }
      } catch { /* ignore invalid preference */ }
    });
  }, []);

  useEffect(() => {
    void api.getSetting('settingsActiveSection').then((saved) => {
      if (saved && DEFAULT_SETTINGS_TAB_ORDER.includes(saved as SettingsSection)) {
        setActiveSection(saved as SettingsSection);
      } else {
        setActiveSection('library');
      }
    });
  }, []);

  const selectSection = (section: SettingsSection) => {
    setActiveSection(section);
    void api.setSetting('settingsActiveSection', section);
  };

  const moveTab = (from: SettingsSection, to: SettingsSection) => {
    if (from === to) return;
    setTabOrder((prev) => {
      const next = [...prev];
      const fromIndex = next.indexOf(from);
      const toIndex = next.indexOf(to);
      if (fromIndex < 0 || toIndex < 0) return prev;
      next.splice(fromIndex, 1);
      next.splice(toIndex, 0, from);
      void api.setSetting('settingsTabOrder', JSON.stringify(next));
      return next;
    });
  };

  // Esc 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="settings-overlay"
      style={{ '--settings-backdrop-filter': settingsBackdropBlur > 0 ? `blur(${settingsBackdropBlur}px)` : 'none' } as CSSProperties}
      onMouseDown={(e) => {
        // Only clicks on the scrim itself close the drawer; controls inside remain interactive.
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <aside
        className="settings-drawer settings-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="settings-head">
          <div className="settings-head-brand">
            <div className="settings-head-icon"><Settings size={19} strokeWidth={1.8} /></div>
            <div>
              <div className="settings-eyebrow">MEDIANEST · PREFERENCES</div>
              <div className="settings-title-row"><h2 className="settings-title" id="settings-title">设置中心</h2><span className="settings-version">v{__APP_VERSION__}</span></div>
              <p className="settings-subtitle">管理媒体库、整理方式与界面外观</p>
            </div>
          </div>
          <button type="button" className="settings-close" onClick={onClose} title="关闭 (Esc)" aria-label="关闭设置">
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>

        <div className="settings-layout">
          <nav className="settings-nav" aria-label="设置分类">
            <div className="settings-module-label">模块分类</div>
            {tabOrder.map((section) => (
              <button
                key={section}
                type="button"
                draggable
                className={`settings-nav-item${activeSection === section ? ' is-active' : ''}${draggingTab === section ? ' is-dragging' : ''}`}
                aria-current={activeSection === section ? 'page' : undefined}
                onClick={() => selectSection(section)}
                onDragStart={(event) => {
                  setDraggingTab(section);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', section);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  moveTab(draggingTab ?? event.dataTransfer.getData('text/plain') as SettingsSection, section);
                  setDraggingTab(null);
                }}
                onDragEnd={() => setDraggingTab(null)}
                title={`${SETTINGS_TAB_LABELS[section]}设置，拖动可调整顺序`}
              >
                {(() => { const TabIcon = SETTINGS_TAB_ICONS[section]; return <TabIcon size={17} strokeWidth={1.8} />; })()}
                <span>{SETTINGS_TAB_LABELS[section]}</span>
                {section === 'organize' && <b className="settings-module-count">{organizeCategories.length}</b>}
              </button>
            ))}
            <div className="settings-nav-footer"><SlidersHorizontal {...ICON} /> 拖动调整导航顺序</div>
          </nav>

          <div className={`settings-content settings-content-${activeSection}`}>

        <HiddenFoldersSettingsPanel {...props} folders={settingsFolders} foldersLoading={settingsFoldersLoading} />

        {activeSection === 'shortcuts' && <ShortcutSettings />}

        <LibrarySettingsPanel {...props} folders={settingsFolders} foldersLoading={settingsFoldersLoading} foldersError={settingsFoldersError} onOpenFolder={openSourceFolder} />

        {/* 整理分类 */}
        <div className="settings-section settings-panel-organize">
          <div className="settings-section-heading">
            <div className="settings-section-icon"><FolderKanban size={16} /></div>
            <div>
              <div className="settings-section-title">视频整理 <span className="organize-core-badge">CORE</span></div>
              <div className="settings-section-description">用分类建立清晰的目标目录，停用分类不会清除已有标记。</div>
            </div>
          </div>
          <div className="organize-hero">
            <div className="organize-hero-icon"><Zap size={24} /></div>
            <div className="organize-hero-copy">
              <div><strong>{organizing ? '正在整理媒体文件' : '智能归档就绪'}</strong><span>{organizeCategories.filter(category => category.enabled !== 0).length} 个有效分类</span></div>
              <p>按当前分类记录整理全部视频，未分类视频保持原位。</p>
            </div>
            <button
              className="settings-btn settings-btn-primary"
              disabled={organizing || organizeCategories.length === 0}
              onClick={onOrganizeFolder}
            >
              {organizing ? <><Loader2 {...ICON} className="spin" /> 整理中...</> : <><FolderKanban {...ICON} /> 整理全部已分类视频</>}
            </button>
          </div>
          <div className="organize-location">
          <div className="organize-location-head"><div><strong>整理位置</strong><span>设置归档目标路径</span></div>
          <div className="settings-row settings-organize-output">
            <button className="settings-btn" onClick={onSelectOrganizeOutputFolder}>
              <FolderOpen {...ICON} /> {organizeOutputPath ? '更换整理位置' : '选择整理位置'}
            </button>
            {organizeOutputPath && (
              <button
                className="settings-btn"
                onClick={onClearOrganizeOutputFolder}
                title="清除集中整理位置"
              >
                <RefreshCw {...ICON} /> 按盘符整理
              </button>
            )}
          </div>
          </div>
          <div className="settings-path-card" title={organizeOutputPath ?? undefined}>
            <FolderOpen size={14} />
            <div><div className="organize-path-line"><span className="organize-path-label">{organizeOutputPath ? '集中整理位置' : '按文件所在盘符整理'}</span><code>{organizeOutputPath || '盘符 / 整理 / 分类名称'}</code></div>
            <p>{organizeOutputPath ? `其他盘符优先复用已有的「整理」，否则使用「${organizeFolderName(organizeOutputPath)}」目录。` : '优先复用盘符下已有的「整理」及同名分类文件夹，不跨盘复制。'}</p></div>
          </div>
          <div className="organize-warning"><Info size={14} /><span>同名目标文件会覆盖，执行前会提示确认；不同盘符分别处理。</span></div>
          </div>
          <div className="organize-categories">
          <div className="organize-category-heading"><div><strong>分类管理</strong><span>{organizeCategories.length} 个分类</span></div><small>拖动调整顺序 · 停用后保留已有标记</small></div>
          <div className="settings-row settings-category-create">
            <input
              className="settings-text-input"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newCategoryName.trim()) {
                  onCreateOrganizeCategory(newCategoryName);
                  setNewCategoryName('');
                }
              }}
              placeholder="输入新分类名称…"
              aria-label="新分类名称"
            />
            <button
              className="settings-btn settings-btn-primary"
              disabled={!newCategoryName.trim()}
              onClick={() => {
                onCreateOrganizeCategory(newCategoryName);
                setNewCategoryName('');
              }}
            >
              <Plus {...ICON} /> 新建分类
            </button>
          </div>
          <div className="organize-category-filter">
            <div className="organize-category-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={categorySearchRef}
                type="text"
                role="searchbox"
                value={categorySearch}
                onChange={event => setCategorySearch(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && categorySearch && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    setCategorySearch('');
                  }
                }}
                placeholder="搜索分类名称…"
                aria-label="搜索整理分类"
                aria-controls="settings-organize-categories"
                title="支持部分名称、间隔字和多个关键词，忽略英文大小写"
              />
              {categorySearch && <button type="button" aria-label="清空分类搜索" title="清空搜索" onClick={() => {
                setCategorySearch('');
                categorySearchRef.current?.focus();
              }}><X size={13} /></button>}
            </div>
            <span className="organize-category-search-count" role="status" aria-live="polite" aria-atomic="true">
              {categorySearchTerms.length ? `匹配 ${visibleCategories.length} / ${organizeCategories.length}` : `${organizeCategories.length} 个分类`}
            </span>
          </div>
          <div className="settings-category-list" id="settings-organize-categories">
            {organizeCategories.length === 0 && (
              <div className="settings-hint">还没有预设分类。</div>
            )}
            {organizeCategories.length > 0 && visibleCategories.length === 0 && (
              <div className="organize-category-empty" role="status">没有匹配的分类，试试其他关键词。</div>
            )}
            {visibleCategories.map((category) => (
              <div
                className={`settings-category-item${category.enabled === 0 ? ' is-disabled' : ''}${draggingCategoryId === category.id ? ' is-dragging' : ''}${dropCategoryId === category.id ? ' is-drop-target' : ''}`}
                key={category.id}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDropCategoryId(category.id);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropCategoryId(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const fromId = draggingCategoryId ?? Number(event.dataTransfer.getData('text/plain'));
                  if (Number.isInteger(fromId) && fromId !== category.id) {
                    const next = [...organizeCategories];
                    const fromIndex = next.findIndex((item) => item.id === fromId);
                    const toIndex = next.findIndex((item) => item.id === category.id);
                    if (fromIndex >= 0 && toIndex >= 0) {
                      const [moved] = next.splice(fromIndex, 1);
                      next.splice(toIndex, 0, moved);
                      onReorderOrganizeCategories(next.map((item) => item.id));
                    }
                  }
                  setDraggingCategoryId(null);
                  setDropCategoryId(null);
                }}
              >
                <span
                  className="settings-category-drag-handle"
                  draggable
                  title={`拖动调整「${category.name}」顺序`}
                  aria-label={`拖动调整「${category.name}」顺序`}
                  onDragStart={(event) => {
                    event.stopPropagation();
                    setDraggingCategoryId(category.id);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(category.id));
                  }}
                  onDragEnd={() => { setDraggingCategoryId(null); setDropCategoryId(null); }}
                >
                  <GripVertical size={16} strokeWidth={2} />
                </span>
                <span className="organize-category-icon"><FolderOpen {...ICON} /></span>
                <span className="settings-category-name">{category.name}</span>
                <span className="settings-category-count" title={`${category.count ?? 0} 个视频`}><Film size={12} strokeWidth={2} />{category.count ?? 0}</span>
                <button
                  type="button"
                  className={`settings-switch${category.enabled === 0 ? '' : ' is-on'}`}
                  title={category.enabled === 0 ? '启用分类' : '停用分类'}
                  aria-label={category.enabled === 0 ? `启用分类：${category.name}` : `停用分类：${category.name}`}
                  aria-pressed={category.enabled !== 0}
                  onClick={() => onToggleOrganizeCategory(category.id, category.enabled === 0)}
                >
                  <span className="settings-switch-thumb" />
                </button>
                <button
                  className="settings-mini-btn settings-mini-btn-danger"
                  title="删除分类"
                  onClick={() => {
                    void confirmDialog({
                      title: `删除分类「${category.name}」？`,
                      message: '已标记的视频将变为未分类，此操作不会删除视频文件。',
                      tone: 'danger',
                      confirmLabel: '删除分类',
                    }).then((confirmed) => {
                      if (confirmed) onDeleteOrganizeCategory(category.id);
                    });
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          </div>
        </div>

        <AppearanceSettingsPanel {...props} />
          </div>
        </div>
        <footer className="settings-statusbar"><span><i />偏好设置自动保存至本地</span><span>按 Esc 关闭</span></footer>
      </aside>
    </div>
  );
}
