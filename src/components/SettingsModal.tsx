import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Settings, X, Search, FolderPlus, Loader2, Trash2, Image as ImageIcon, FolderKanban, Plus, FolderOpen, EyeOff, SlidersHorizontal, RefreshCw, GripVertical, Film, Zap, Info, ListChecks, type LucideIcon,
} from 'lucide-react';
import { Folder, ImportProgress, MediaNavMode, OrganizeCategory, Theme } from '../types';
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
  themeBackdropOpacity: number;
  onThemeBackdropOpacityChange: (value: number) => void;
  themeBackdropBlur: number;
  onThemeBackdropBlurChange: (value: number) => void;
  backgroundImagePath: string | null;
  backgroundOpacity: number;
  onSelectBackground: () => void;
  onClearBackground: () => void;
  onBackgroundOpacityChange: (value: number) => void;
  settingsBackdropBlur: number;
  onSettingsBackdropBlurChange: (value: number) => void;
  transparencyAreas: TransparencyAreas;
  onTransparencyAreasChange: (value: TransparencyAreas) => void;
  mediaNavMode: MediaNavMode;
  onMediaNavModeChange: (mode: MediaNavMode) => void;
  organizeCategories: OrganizeCategory[];
  onCreateOrganizeCategory: (name: string) => void;
  onDeleteOrganizeCategory: (categoryId: number) => void;
  onBatchDeleteOrganizeCategories: (categoryIds: number[]) => void | Promise<boolean | void>;
  onToggleOrganizeCategory: (categoryId: number, enabled: boolean) => void;
  onReorderOrganizeCategories: (categoryIds: number[]) => void;
  organizeOutputPath: string | null;
  onSelectOrganizeOutputFolder: () => void;
  onClearOrganizeOutputFolder: () => void;
  onOrganizeFolder: () => void;
  organizing: boolean;
  categoryTooltipEnabled: boolean;
  onCategoryTooltipEnabledChange: (enabled: boolean) => void;
  hoverPreviewEnabled: boolean;
  onHoverPreviewEnabledChange: (enabled: boolean) => void;
}

const ICON = { size: 15, strokeWidth: 1.8 } as const;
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
    onCreateOrganizeCategory, onDeleteOrganizeCategory, onBatchDeleteOrganizeCategories, onToggleOrganizeCategory,
    onReorderOrganizeCategories,
    organizeOutputPath, onSelectOrganizeOutputFolder, onClearOrganizeOutputFolder,
    onOrganizeFolder, organizing,
  } = props;
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const categorySearchRef = useRef<HTMLInputElement>(null);
  const [categoryBatchMode, setCategoryBatchMode] = useState(false);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<Set<number>>(new Set());
  const [batchDeletingCategories, setBatchDeletingCategories] = useState(false);
  const categorySelectAnchorRef = useRef<number | null>(null);
  const checkboxShiftKeyRef = useRef(false);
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
          const normalizedOrder = [...unique, ...DEFAULT_SETTINGS_TAB_ORDER.filter(item => !unique.includes(item))];
          setTabOrder(normalizedOrder);
          if (JSON.stringify(parsed) !== JSON.stringify(normalizedOrder)) {
            void api.setSetting('settingsTabOrder', JSON.stringify(normalizedOrder));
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

  useEffect(() => {
    const validIds = new Set(organizeCategories.map((item) => item.id));
    setSelectedCategoryIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    if (organizeCategories.length === 0) {
      setCategoryBatchMode(false);
      categorySelectAnchorRef.current = null;
    }
  }, [organizeCategories]);

  useEffect(() => {
    if (activeSection !== 'organize' && categoryBatchMode) {
      setCategoryBatchMode(false);
      setSelectedCategoryIds(new Set());
      categorySelectAnchorRef.current = null;
    }
  }, [activeSection, categoryBatchMode]);

  const toggleCategoryBatchMode = () => {
    if (batchDeletingCategories) return;
    setCategoryBatchMode((prev) => !prev);
    setSelectedCategoryIds(new Set());
    categorySelectAnchorRef.current = null;
    setDraggingCategoryId(null);
    setDropCategoryId(null);
  };

  const toggleCategorySelection = (categoryId: number, shiftKey = false) => {
    if (batchDeletingCategories) return;
    const anchorId = categorySelectAnchorRef.current;
    if (shiftKey && anchorId != null) {
      const anchorIndex = visibleCategories.findIndex((item) => item.id === anchorId);
      const currentIndex = visibleCategories.findIndex((item) => item.id === categoryId);
      if (anchorIndex >= 0 && currentIndex >= 0) {
        const [start, end] = anchorIndex < currentIndex ? [anchorIndex, currentIndex] : [currentIndex, anchorIndex];
        const rangeIds = visibleCategories.slice(start, end + 1).map((item) => item.id);
        setSelectedCategoryIds((prev) => new Set([...prev, ...rangeIds]));
        return;
      }
    }
    setSelectedCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
    categorySelectAnchorRef.current = categoryId;
  };

  const allVisibleSelected = visibleCategories.length > 0
    && visibleCategories.every((category) => selectedCategoryIds.has(category.id));
  const selectedCategoryCount = selectedCategoryIds.size;

  const toggleSelectAllVisibleCategories = () => {
    if (batchDeletingCategories || visibleCategories.length === 0) return;
    const visibleIds = visibleCategories.map((category) => category.id);
    setSelectedCategoryIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const handleBatchDeleteSelectedCategories = async () => {
    if (batchDeletingCategories || selectedCategoryIds.size === 0) return;
    const ids = Array.from(selectedCategoryIds);
    const affectedVideoCount = organizeCategories
      .filter((category) => selectedCategoryIds.has(category.id))
      .reduce((sum, category) => sum + (category.count ?? 0), 0);
    const confirmed = await confirmDialog({
      title: `删除选中的 ${ids.length} 个分类？`,
      message: affectedVideoCount > 0
        ? `已标记的 ${affectedVideoCount} 个视频将变为未分类，此操作不会删除硬盘上的视频文件。`
        : '已标记的视频将变为未分类，此操作不会删除硬盘上的视频文件。',
      tone: 'danger',
      confirmLabel: `删除 ${ids.length} 个分类`,
    });
    if (!confirmed) return;
    setBatchDeletingCategories(true);
    try {
      const result = await onBatchDeleteOrganizeCategories(ids);
      if (result !== false) {
        setSelectedCategoryIds(new Set());
        categorySelectAnchorRef.current = null;
        setCategoryBatchMode(false);
      }
    } finally {
      setBatchDeletingCategories(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('.app-dialog-backdrop')) return;
        if (document.querySelector('[data-shortcut-recording="true"]')) return;
        if (activeSection === 'organize' && categoryBatchMode && !batchDeletingCategories) {
          setCategoryBatchMode(false);
          setSelectedCategoryIds(new Set());
          categorySelectAnchorRef.current = null;
          return;
        }
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, activeSection, categoryBatchMode, batchDeletingCategories]);

  const enabledCategoryCount = organizeCategories.filter(category => category.enabled !== 0).length;
  const effectiveBackdropFilter = settingsBackdropBlur > 0 ? `blur(${settingsBackdropBlur}px)` : 'none';

  return createPortal(
    <div
      className="settings-overlay"
      style={{
        '--settings-backdrop-filter': effectiveBackdropFilter,
        backdropFilter: effectiveBackdropFilter,
        WebkitBackdropFilter: effectiveBackdropFilter,
      } as CSSProperties}
      onMouseDown={(e) => {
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
        <div className="settings-layout">
          <aside className="settings-sidebar">
            <div className="settings-sidebar-brand">
              <div className="settings-head-icon"><Settings size={17} strokeWidth={1.9} /></div>
              <div className="settings-brand-copy">
                <h2 className="settings-title" id="settings-title">设置中心</h2>
                <span className="settings-version">MediaNest v{__APP_VERSION__}</span>
              </div>
            </div>

            <nav className="settings-nav" aria-label="设置分类">
              {tabOrder.map((section) => {
                const TabIcon = SETTINGS_TAB_ICONS[section];
                const badgeCount = section === 'organize'
                  ? organizeCategories.length
                  : section === 'hidden' && hiddenFolders.length > 0
                    ? hiddenFolders.length
                    : null;
                return (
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
                    title={`${SETTINGS_TAB_LABELS[section]}（拖动可调整顺序）`}
                  >
                    <TabIcon size={16} strokeWidth={1.85} />
                    <span>{SETTINGS_TAB_LABELS[section]}</span>
                    {badgeCount !== null && <b className="settings-module-count">{badgeCount}</b>}
                  </button>
                );
              })}
            </nav>

            <div className="settings-sidebar-footer">
              <span className="settings-save-dot" aria-hidden="true" />
              <span>偏好自动保存至本地</span>
            </div>
          </aside>

          <div className="settings-main">
            <header className="settings-main-topbar">
              <span className="settings-main-breadcrumb">{SETTINGS_TAB_LABELS[activeSection]}</span>
              <button type="button" className="settings-close" onClick={onClose} title="关闭设置 (Esc)" aria-label="关闭设置">
                <X size={16} strokeWidth={1.9} />
              </button>
            </header>

            <div className={`settings-content settings-content-${activeSection}`}>
              {activeSection === 'hidden' && (
                <HiddenFoldersSettingsPanel {...props} folders={settingsFolders} foldersLoading={settingsFoldersLoading} />
              )}

              {activeSection === 'shortcuts' && <ShortcutSettings />}

              {activeSection === 'library' && (
                <LibrarySettingsPanel
                  {...props}
                  folders={settingsFolders}
                  foldersLoading={settingsFoldersLoading}
                  foldersError={settingsFoldersError}
                  onOpenFolder={openSourceFolder}
                />
              )}

              {activeSection === 'organize' && (
                <section className="settings-panel-organize preferences-panel">
                  <div className="preferences-heading">
                    <div className="preferences-heading-icon"><FolderKanban size={19} /></div>
                    <div className="preferences-heading-copy">
                      <h3>视频整理</h3>
                      <p>按分类自动归档到目标目录，停用分类不会清除已有标记。</p>
                    </div>
                  </div>

                  <div className="preferences-card organize-hero-card">
                    <div className="preferences-action-row">
                      <div className="organize-hero-lead">
                        <div className="organize-hero-icon"><Zap size={18} /></div>
                        <div className="preferences-copy">
                          <h4>
                            {organizing ? '正在整理媒体文件' : '智能归档就绪'}
                            <span className="preferences-badge">{enabledCategoryCount} 个有效分类</span>
                          </h4>
                          <p>按当前分类记录移动已分类视频，未分类视频保持原位。</p>
                        </div>
                      </div>
                      <button
                        className="preferences-button is-primary"
                        disabled={organizing || organizeCategories.length === 0}
                        onClick={onOrganizeFolder}
                      >
                        {organizing ? <><Loader2 {...ICON} className="spin" />整理中…</> : <><FolderKanban {...ICON} />整理全部已分类视频</>}
                      </button>
                    </div>
                  </div>

                  <div className="preferences-card organize-location-card">
                    <div className="preferences-action-row">
                      <div className="preferences-copy">
                        <h4>整理位置</h4>
                        <p>{organizeOutputPath ? `其他盘符优先复用已有「整理」，否则使用「${organizeFolderName(organizeOutputPath)}」。` : '默认按文件所在盘符整理，优先复用同名分类文件夹，不跨盘复制。'}</p>
                      </div>
                      <div className="preferences-button-group">
                        {organizeOutputPath && (
                          <button className="preferences-button" onClick={onClearOrganizeOutputFolder} title="清除集中整理位置">
                            <RefreshCw {...ICON} />按盘符整理
                          </button>
                        )}
                        <button className="preferences-button" onClick={onSelectOrganizeOutputFolder}>
                          <FolderOpen {...ICON} />{organizeOutputPath ? '更换位置' : '选择位置'}
                        </button>
                      </div>
                    </div>
                    <div className="settings-path-card" title={organizeOutputPath ?? undefined}>
                      <FolderOpen size={14} />
                      <span className="organize-path-label">{organizeOutputPath ? '集中目录' : '按盘符归档'}</span>
                      <code>{organizeOutputPath || '盘符 / 整理 / 分类名称'}</code>
                    </div>
                    <div className="organize-warning">
                      <Info size={14} />
                      <span>同名目标文件会覆盖，执行前会提示确认；不同盘符分别处理。</span>
                    </div>
                  </div>

                  <div className="preferences-card organize-categories-card">
                    <div className="organize-card-header">
                      <div>
                        <h4>分类管理</h4>
                        <span>{categoryBatchMode ? '点击分类勾选（支持 Shift 连续选择）' : '拖动左侧手柄调整顺序 · 停用后保留已有标记'}</span>
                      </div>
                      <div className="organize-card-header-right">
                        <span className="organize-category-search-count" role="status" aria-live="polite" aria-atomic="true">
                          {categorySearchTerms.length ? `匹配 ${visibleCategories.length} / ${organizeCategories.length}` : `${organizeCategories.length} 个分类`}
                        </span>
                        {organizeCategories.length > 0 && (
                          <button
                            type="button"
                            className={`organize-batch-toggle${categoryBatchMode ? ' is-active' : ''}`}
                            disabled={batchDeletingCategories}
                            onClick={toggleCategoryBatchMode}
                          >
                            <ListChecks size={13} strokeWidth={1.9} />
                            <span>{categoryBatchMode ? '完成' : '批量删除'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="organize-toolbar">
                      <div className="settings-category-create">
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
                          className="preferences-button is-primary"
                          disabled={!newCategoryName.trim()}
                          onClick={() => {
                            onCreateOrganizeCategory(newCategoryName);
                            setNewCategoryName('');
                          }}
                        >
                          <Plus {...ICON} />新建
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
                            placeholder="搜索分类…"
                            aria-label="搜索整理分类"
                            aria-controls="settings-organize-categories"
                            title="支持部分名称、间隔字和多个关键词，忽略英文大小写"
                          />
                          {categorySearch && (
                            <button
                              type="button"
                              aria-label="清空分类搜索"
                              title="清空搜索"
                              onClick={() => {
                                setCategorySearch('');
                                categorySearchRef.current?.focus();
                              }}
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {categoryBatchMode && (
                      <div className="organize-batch-bar" role="region" aria-label="批量删除分类操作栏">
                        <span className="organize-batch-summary">
                          已选 <strong>{selectedCategoryCount}</strong> / {organizeCategories.length} 项
                        </span>
                        <div className="organize-batch-actions">
                          <button
                            type="button"
                            className="organize-batch-link"
                            disabled={visibleCategories.length === 0 || batchDeletingCategories}
                            onClick={toggleSelectAllVisibleCategories}
                          >
                            {allVisibleSelected ? '取消全选' : (categorySearchTerms.length ? '全选当前' : '全选')}
                          </button>
                          {selectedCategoryCount > 0 && (
                            <button
                              type="button"
                              className="organize-batch-link"
                              disabled={batchDeletingCategories}
                              onClick={() => {
                                setSelectedCategoryIds(new Set());
                                categorySelectAnchorRef.current = null;
                              }}
                            >
                              清空
                            </button>
                          )}
                          <button
                            type="button"
                            className="organize-batch-delete-btn"
                            disabled={selectedCategoryCount === 0 || batchDeletingCategories}
                            onClick={() => { void handleBatchDeleteSelectedCategories(); }}
                          >
                            {batchDeletingCategories ? (
                              <><Loader2 size={13} className="spin" />删除中…</>
                            ) : (
                              <><Trash2 size={13} />删除所选 ({selectedCategoryCount})</>
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="settings-category-list" id="settings-organize-categories">
                      {organizeCategories.length === 0 && (
                        <div className="preferences-inline-empty">还没有预设分类，在上方输入名称即可创建。</div>
                      )}
                      {organizeCategories.length > 0 && visibleCategories.length === 0 && (
                        <div className="organize-category-empty" role="status">没有匹配的分类，试试其他关键词。</div>
                      )}
                      {visibleCategories.map((category) => {
                        const isSelected = categoryBatchMode && selectedCategoryIds.has(category.id);
                        return (
                          <div
                            className={`settings-category-item${category.enabled === 0 ? ' is-disabled' : ''}${categoryBatchMode ? ' is-batch-mode' : ''}${isSelected ? ' is-selected' : ''}${!categoryBatchMode && draggingCategoryId === category.id ? ' is-dragging' : ''}${!categoryBatchMode && dropCategoryId === category.id ? ' is-drop-target' : ''}`}
                            key={category.id}
                            onClick={categoryBatchMode ? (event) => toggleCategorySelection(category.id, event.shiftKey) : undefined}
                            onDragOver={categoryBatchMode ? undefined : (event) => {
                              event.preventDefault();
                              event.dataTransfer.dropEffect = 'move';
                              setDropCategoryId(category.id);
                            }}
                            onDragLeave={categoryBatchMode ? undefined : (event) => {
                              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropCategoryId(null);
                            }}
                            onDrop={categoryBatchMode ? undefined : (event) => {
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
                            {categoryBatchMode ? (
                              <input
                                type="checkbox"
                                className="settings-category-checkbox"
                                checked={isSelected}
                                disabled={batchDeletingCategories}
                                aria-label={`选择分类：${category.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  checkboxShiftKeyRef.current = event.shiftKey;
                                }}
                                onChange={() => {
                                  const shiftKey = checkboxShiftKeyRef.current;
                                  checkboxShiftKeyRef.current = false;
                                  toggleCategorySelection(category.id, shiftKey);
                                }}
                              />
                            ) : (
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
                                <GripVertical size={15} strokeWidth={2} />
                              </span>
                            )}
                            <span className="organize-category-icon"><FolderOpen size={15} strokeWidth={1.8} /></span>
                            <span className="settings-category-name">{category.name}</span>
                            <span className="settings-category-count" title={`${category.count ?? 0} 个视频`}>
                              <Film size={12} strokeWidth={2} />{category.count ?? 0}
                            </span>
                            {!categoryBatchMode && (
                              <>
                                <button
                                  type="button"
                                  className={`preferences-switch${category.enabled === 0 ? '' : ' is-on'}`}
                                  title={category.enabled === 0 ? '启用分类' : '停用分类'}
                                  aria-label={category.enabled === 0 ? `启用分类：${category.name}` : `停用分类：${category.name}`}
                                  aria-pressed={category.enabled !== 0}
                                  onClick={() => onToggleOrganizeCategory(category.id, category.enabled === 0)}
                                >
                                  <span />
                                </button>
                                <button
                                  className="settings-mini-btn settings-mini-btn-danger"
                                  title="删除分类"
                                  aria-label={`删除分类：${category.name}`}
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
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {activeSection === 'appearance' && <AppearanceSettingsPanel {...props} />}
            </div>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
