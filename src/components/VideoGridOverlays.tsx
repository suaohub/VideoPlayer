import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpToLine, Check, Eraser, Folder as FolderIcon, FolderOpen, ListMusic, Minimize2, Plus, Stamp, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { isVideoFile } from '../media';
import type { MediaCollection, OrganizeCategory, Video } from '../types';

export interface TooltipRect {
  left: number;
  top: number;
  width: number;
  height: number;
  bottom: number;
}

export function CategoryTooltipPortal({
  targetVideo,
  rect,
  tooltipElRef,
  folderPath,
  showCategoryActions = true,
  activeOrganizeCategories,
  categoryActionBusy,
  onClearHideTimer,
  onScheduleHide,
  onApplyCategory,
  canCreateCategory,
  tooltipCreateOpen,
  setTooltipCreateOpen,
  tooltipCreateInputRef,
  newTooltipCategoryName,
  setNewTooltipCategoryName,
  creatingTooltipCategory,
  onCreateTooltipCategory,
}: {
  targetVideo: Video;
  rect: TooltipRect;
  tooltipElRef: RefObject<HTMLDivElement | null>;
  folderPath?: string | null;
  showCategoryActions?: boolean;
  activeOrganizeCategories: OrganizeCategory[];
  categoryActionBusy: boolean;
  onClearHideTimer: () => void;
  onScheduleHide: () => void;
  onApplyCategory: (videoId: number, categoryId: number | null, rect: TooltipRect) => void;
  canCreateCategory: boolean;
  tooltipCreateOpen: boolean;
  setTooltipCreateOpen: (open: boolean) => void;
  tooltipCreateInputRef: RefObject<HTMLInputElement | null>;
  newTooltipCategoryName: string;
  setNewTooltipCategoryName: (value: string) => void;
  creatingTooltipCategory: boolean;
  onCreateTooltipCategory: (videoId: number, rect: TooltipRect) => void;
}) {
  if (!folderPath && !showCategoryActions) return null;
  const viewportPadding = 8;
  const tooltipWidth = Math.min(
    Math.max(1, Math.round(rect.width)),
    window.innerWidth - viewportPadding * 2,
  );
  const left = Math.max(
    viewportPadding,
    Math.min(rect.left, window.innerWidth - tooltipWidth - viewportPadding),
  );
  const categoryItemCount = activeOrganizeCategories.length + 1 + (canCreateCategory ? 1 : 0);
  const approxItemsPerRow = Math.max(1, Math.floor((tooltipWidth - 14) / 72));
  const categoryRows = showCategoryActions ? Math.min(4, Math.max(1, Math.ceil(categoryItemCount / approxItemsPerRow))) : 0;
  const estimatedHeight = (folderPath ? 28 : 0)
    + (showCategoryActions ? categoryRows * 33 + (tooltipCreateOpen ? 34 : 0) : 0)
    + 14;
  const top = rect.bottom + 8 + estimatedHeight <= window.innerHeight - viewportPadding
    ? rect.bottom + 8
    : Math.max(viewportPadding, rect.top - estimatedHeight - 4);

  return createPortal(
    <div
      ref={tooltipElRef}
      className="category-tooltip"
      style={{
        position: 'fixed',
        left,
        top,
        display: 'flex',
        alignItems: 'center',
        alignContent: 'flex-start',
        flexWrap: 'wrap',
        gap: 6,
        width: tooltipWidth,
        boxSizing: 'border-box',
        padding: '6px 7px',
        borderRadius: 'var(--radius-lg)',
        background: 'color-mix(in srgb, var(--surface-elevated) 94%, transparent)',
        border: '1px solid var(--line-default)',
        color: 'var(--text-primary)',
        backdropFilter: 'blur(24px) saturate(1.25)',
        WebkitBackdropFilter: 'blur(24px) saturate(1.25)',
        overflowX: 'hidden',
        overflowY: 'auto',
        maxHeight: `min(240px, calc(100vh - ${viewportPadding * 2}px))`,
        zIndex: 9999,
        boxShadow: 'var(--shadow-lg)',
        pointerEvents: 'auto',
      }}
      onMouseEnter={onClearHideTimer}
      onMouseLeave={onScheduleHide}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {folderPath && (
        <div
          className="category-tooltip-folder"
          title={`所在目录：${folderPath}`}
          style={{
            flex: '1 1 100%',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            minWidth: 0,
            padding: showCategoryActions ? '1px 2px 6px' : '1px 2px',
            marginBottom: showCategoryActions ? 1 : 0,
            borderBottom: showCategoryActions ? '1px solid var(--line-subtle)' : 'none',
            color: 'var(--text-secondary)',
            fontSize: 11,
            lineHeight: 1.35,
          }}
        >
          <FolderIcon size={12} strokeWidth={1.9} style={{ flex: '0 0 auto', color: 'var(--accent)' }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
            {folderPath}
          </span>
        </div>
      )}
      {showCategoryActions && (
      <>
      <button
        className={`category-tooltip-button${targetVideo.organize_category_id == null ? ' is-selected' : ''}`}
        onClick={(event) => {
          event.stopPropagation();
          onApplyCategory(targetVideo.id, null, rect);
        }}
        disabled={categoryActionBusy}
        title="取消分类"
        style={{
          flex: '0 0 auto',
          maxWidth: '100%',
          height: 27,
          padding: '0 10px',
          border: '1px solid ' + (targetVideo.organize_category_id == null ? 'var(--accent)' : 'var(--line-default)'),
          borderRadius: 'var(--radius-sm)',
          background: targetVideo.organize_category_id == null ? 'var(--accent)' : 'var(--bg-hover)',
          color: targetVideo.organize_category_id == null ? 'var(--accent-contrast)' : 'var(--text-primary)',
          fontSize: 11,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        未分类
      </button>
      {activeOrganizeCategories.map((category) => (
        <button
          key={category.id}
          className={`category-tooltip-button${targetVideo.organize_category_id === category.id ? ' is-selected' : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            onApplyCategory(targetVideo.id, category.id, rect);
          }}
          disabled={categoryActionBusy}
          title={`标记为「${category.name}」`}
          aria-label={`设置为分类：${category.name}`}
          style={{
            flex: '0 0 auto',
            maxWidth: '100%',
            height: 27,
            minWidth: 0,
            padding: '0 10px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            border: '1px solid ' + (targetVideo.organize_category_id === category.id ? 'var(--accent)' : 'var(--line-default)'),
            borderRadius: 'var(--radius-sm)',
            background: targetVideo.organize_category_id === category.id ? 'var(--accent)' : 'var(--bg-hover)',
            color: targetVideo.organize_category_id === category.id ? 'var(--accent-contrast)' : 'var(--text-primary)',
            fontSize: 11,
            cursor: 'pointer',
          }}
        >
          {category.name}
        </button>
      ))}
      {canCreateCategory ? (
        tooltipCreateOpen ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onCreateTooltipCategory(targetVideo.id, rect);
            }}
            style={{
              flex: '1 1 100%',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              minWidth: 0,
              marginTop: 2,
            }}
          >
            <input
              ref={tooltipCreateInputRef}
              className="category-tooltip-input"
              value={newTooltipCategoryName}
              onChange={(event) => setNewTooltipCategoryName(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setTooltipCreateOpen(false);
                  setNewTooltipCategoryName('');
                }
              }}
              disabled={creatingTooltipCategory}
              aria-label="新建整理分类名称"
              placeholder="输入分类名，回车创建…"
              maxLength={80}
              style={{
                flex: '1 1 auto',
                minWidth: 0,
                height: 27,
                padding: '0 9px',
                border: '1px solid var(--line-default)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-hover)',
                color: 'var(--text-primary)',
                fontSize: 11,
                outline: 'none',
              }}
            />
            <button
              type="submit"
              className="category-tooltip-button is-selected"
              disabled={creatingTooltipCategory || !newTooltipCategoryName.trim()}
              title="创建并应用分类"
              aria-label="创建并应用分类"
              style={{
                flex: '0 0 auto',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 27,
                height: 27,
                padding: 0,
                border: '1px solid var(--accent)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--accent)',
                color: 'var(--accent-contrast)',
                cursor: creatingTooltipCategory || !newTooltipCategoryName.trim() ? 'default' : 'pointer',
                opacity: creatingTooltipCategory || !newTooltipCategoryName.trim() ? 0.5 : 1,
              }}
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              className="category-tooltip-button"
              disabled={creatingTooltipCategory}
              onClick={(event) => {
                event.stopPropagation();
                setTooltipCreateOpen(false);
                setNewTooltipCategoryName('');
              }}
              title="取消"
              aria-label="取消新建分类"
              style={{
                flex: '0 0 auto',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 27,
                height: 27,
                padding: 0,
                border: '1px solid var(--line-default)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-hover)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <X size={12} />
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="category-tooltip-button"
            onClick={(event) => {
              event.stopPropagation();
              onClearHideTimer();
              setTooltipCreateOpen(true);
            }}
            disabled={categoryActionBusy}
            title="直接新建整理分类"
            aria-label="新建分类"
            style={{
              flex: '0 0 auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              height: 27,
              padding: '0 9px',
              border: '1px dashed var(--line-default)',
              borderRadius: 'var(--radius-sm)',
              background: 'transparent',
              color: 'var(--text-secondary)',
              fontSize: 11,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Plus size={12} />
            <span>{activeOrganizeCategories.length === 0 ? '新建分类' : '新建'}</span>
          </button>
        )
      ) : activeOrganizeCategories.length === 0 && (
        <span style={{ color: 'var(--text-secondary)', fontSize: 11, whiteSpace: 'nowrap', padding: '0 4px' }}>
          请先在设置中创建或启用分类
        </span>
      )}
      </>
      )}
    </div>,
    document.body,
  );
}

export function VideoContextMenuPortal({
  video,
  x,
  y,
  collections = [],
  activeCollectionId = null,
  onAddToCollection,
  onRemoveFromCollection,
  onCreateCollectionWithVideo,
  onMoveCollectionItem,
  onCompressVideo,
  onClose,
}: {
  video: Video;
  x: number;
  y: number;
  collections?: MediaCollection[];
  activeCollectionId?: number | null;
  onAddToCollection?: (collectionId: number, videoIds: number[]) => void | Promise<boolean | void>;
  onRemoveFromCollection?: (collectionId: number, videoIds: number[]) => void | Promise<boolean | void>;
  onCreateCollectionWithVideo?: (name: string, videoIds: number[]) => Promise<MediaCollection | null>;
  onMoveCollectionItem?: (videoId: number, direction: 'top' | 'up' | 'down') => void | Promise<boolean | void>;
  onCompressVideo?: (video: Video) => void;
  onClose: () => void;
}) {
  const canCompress = Boolean(onCompressVideo && isVideoFile(video.ext));
  const [memberIds, setMemberIds] = useState<Set<number>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    let active = true;
    void api.getVideoCollectionIds(video.id).then((ids) => {
      if (active) setMemberIds(new Set(ids));
    }).catch(() => {});
    return () => { active = false; };
  }, [video.id]);

  const hasCollectionActions = Boolean(onAddToCollection || onCreateCollectionWithVideo);
  const estimatedHeight = 96
    + (canCompress ? 38 : 0)
    + (hasCollectionActions ? 84 + Math.min(collections.length, 4) * 35 : 0)
    + (activeCollectionId != null ? 150 : 0);

  return createPortal(
    <div
      role="menu"
      className="app-context-menu"
      onClick={(event) => event.stopPropagation()}
      style={{
        left: Math.min(x, Math.max(8, window.innerWidth - 252)),
        top: Math.min(y, Math.max(8, window.innerHeight - estimatedHeight)),
      }}
    >
      {canCompress && (
        <button
          role="menuitem"
          className="app-context-menu-item"
          onClick={() => { onCompressVideo?.(video); onClose(); }}
        >
          <Minimize2 size={15} />
          高画质压缩…
        </button>
      )}
      <button
        role="menuitem"
        className="app-context-menu-item"
        onClick={() => { void window.electronAPI?.openVideoDirectory(video.path); onClose(); }}
      >
        <FolderOpen size={15} />
        在资源管理器中打开目录
      </button>

      {hasCollectionActions && (
        <>
          <div className="app-context-menu-separator" />
          <div className="app-context-menu-label">合集 / 歌单</div>
          {collections.length > 0 && (
            <div className="app-context-menu-sublist">
              {collections.map((collection) => {
                const inCollection = memberIds.has(collection.id);
                return (
                  <button
                    key={collection.id}
                    role="menuitemcheckbox"
                    aria-checked={inCollection}
                    className="app-context-menu-item"
                    onClick={() => {
                      if (inCollection) {
                        void onRemoveFromCollection?.(collection.id, [video.id]);
                      } else {
                        void onAddToCollection?.(collection.id, [video.id]);
                      }
                      onClose();
                    }}
                  >
                    <ListMusic size={14} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                      {collection.name}
                    </span>
                    {inCollection && <Check size={14} className="menu-item-check" />}
                  </button>
                );
              })}
            </div>
          )}
          {onCreateCollectionWithVideo && (
            creating ? (
              <form
                className="app-context-menu-create"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = newName.trim();
                  if (!trimmed) return;
                  void onCreateCollectionWithVideo(trimmed, [video.id]).then(() => onClose());
                }}
              >
                <input
                  autoFocus
                  type="text"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setCreating(false);
                    }
                  }}
                  placeholder="新合集名称…"
                  maxLength={80}
                />
                <button type="submit" disabled={!newName.trim()} title="创建并加入">
                  <Plus size={14} />
                </button>
              </form>
            ) : (
              <button
                role="menuitem"
                className="app-context-menu-item"
                onClick={() => setCreating(true)}
              >
                <Plus size={15} />
                新建合集并加入…
              </button>
            )
          )}
        </>
      )}

      {activeCollectionId != null && (
        <>
          <div className="app-context-menu-separator" />
          {onMoveCollectionItem && (
            <>
              <button
                role="menuitem"
                className="app-context-menu-item"
                onClick={() => { void onMoveCollectionItem(video.id, 'top'); onClose(); }}
              >
                <ArrowUpToLine size={15} />
                移至合集顶部
              </button>
              <button
                role="menuitem"
                className="app-context-menu-item"
                onClick={() => { void onMoveCollectionItem(video.id, 'up'); onClose(); }}
              >
                <ArrowUp size={15} />
                在合集中上移一位
              </button>
              <button
                role="menuitem"
                className="app-context-menu-item"
                onClick={() => { void onMoveCollectionItem(video.id, 'down'); onClose(); }}
              >
                <ArrowDown size={15} />
                在合集中下移一位
              </button>
            </>
          )}
          {onRemoveFromCollection && (
            <button
              role="menuitem"
              className="app-context-menu-item is-danger"
              onClick={() => { void onRemoveFromCollection(activeCollectionId, [video.id]); onClose(); }}
            >
              <Trash2 size={15} />
              从当前合集移出
            </button>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}

export function BatchActionBar({
  selectedCount,
  batchActionBusy,
  showFavorited,
  activeCollectionId = null,
  collections = [],
  hasSelectedVideo,
  canBatchCategorize,
  visibleCategoryButtons,
  extraCategories,
  moreCategoriesOpen,
  setMoreCategoriesOpen,
  canCreateCategory,
  newBatchCategoryName,
  setNewBatchCategoryName,
  canCompressVideos,
  onSelectAll,
  onBatchCategory,
  onCreateBatchCategory,
  onBatchAddToCollection,
  onBatchCreateCollection,
  onBatchRemoveFromCollection,
  onCompressSelected,
  onBatchUnfavorite,
  onCancel,
}: {
  selectedCount: number;
  batchActionBusy: boolean;
  showFavorited: boolean;
  activeCollectionId?: number | null;
  collections?: MediaCollection[];
  hasSelectedVideo: boolean;
  canBatchCategorize: boolean;
  visibleCategoryButtons: OrganizeCategory[];
  extraCategories: OrganizeCategory[];
  moreCategoriesOpen: boolean;
  setMoreCategoriesOpen: (updater: (open: boolean) => boolean) => void;
  canCreateCategory: boolean;
  newBatchCategoryName: string;
  setNewBatchCategoryName: (value: string) => void;
  canCompressVideos: boolean;
  onSelectAll: () => void;
  onBatchCategory: (categoryId: number | null) => void;
  onCreateBatchCategory: () => void;
  onBatchAddToCollection?: (collectionId: number) => void;
  onBatchCreateCollection?: (name: string) => void;
  onBatchRemoveFromCollection?: () => void;
  onCompressSelected: () => void;
  onBatchUnfavorite: () => void;
  onCancel: () => void;
}) {
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  return createPortal(
    <div
      className={`batch-action-bar${selectedCount === 0 ? ' is-empty' : ''}`}
      aria-label="批量操作"
      onClick={(event) => event.stopPropagation()}
    >
      <span className="batch-action-bar-count">{selectedCount === 0 ? '先选择要整理的视频' : <>已选择 <strong>{selectedCount}</strong> 项</>}</span>
      <button
        className="batch-action-bar-secondary"
        onClick={onSelectAll}
        disabled={batchActionBusy}
      >
        全选
      </button>
      {canBatchCategorize && (!showFavorited || hasSelectedVideo) && (
        <>
          {visibleCategoryButtons.map((category) => (
            <button
              key={category.id}
              className="batch-action-bar-category"
              onClick={() => onBatchCategory(category.id)}
              disabled={selectedCount === 0 || batchActionBusy}
              title={`将选中文件标记为「${category.name}」`}
            >
              {category.name}
            </button>
          ))}
          <button
            className="batch-action-bar-category"
            onClick={() => onBatchCategory(null)}
            disabled={selectedCount === 0 || batchActionBusy}
            title="取消选中文件的整理分类"
          >
            未分类
          </button>
          {extraCategories.length > 0 && (
            <div className="batch-action-bar-more">
              <button
                className="batch-action-bar-secondary"
                onClick={() => setMoreCategoriesOpen((open) => !open)}
                disabled={selectedCount === 0 || batchActionBusy}
                aria-expanded={moreCategoriesOpen}
              >
                更多
              </button>
              {moreCategoriesOpen && (
                <div className="batch-action-bar-menu" role="menu">
                  {extraCategories.map((category) => (
                    <button
                      key={category.id}
                      className="batch-action-bar-menu-item"
                      onClick={() => onBatchCategory(category.id)}
                      disabled={batchActionBusy}
                      title={`将选中文件标记为「${category.name}」`}
                    >
                      {category.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {canCreateCategory && (
            <form
              className="batch-action-bar-create"
              onSubmit={(event) => { event.preventDefault(); onCreateBatchCategory(); }}
            >
              <input
                value={newBatchCategoryName}
                onChange={(event) => setNewBatchCategoryName(event.target.value)}
                aria-label="新建整理分类名称"
                placeholder="新建分类…"
                maxLength={80}
              />
              <button type="submit" disabled={!newBatchCategoryName.trim()} title="新建分类">
                <Plus size={14} />
              </button>
            </form>
          )}
        </>
      )}
      {canCompressVideos && hasSelectedVideo && (
        <button
          className="batch-action-bar-secondary"
          onClick={onCompressSelected}
          disabled={selectedCount === 0 || batchActionBusy}
          title="将所选视频加入高画质压缩队列"
        >
          压缩所选视频
        </button>
      )}
      {onBatchAddToCollection && (
        <div className="batch-action-bar-more">
          <button
            className="batch-action-bar-secondary"
            onClick={() => setCollectionMenuOpen((open) => !open)}
            disabled={selectedCount === 0 || batchActionBusy}
            aria-expanded={collectionMenuOpen}
            title="将选中项加入自定义合集或歌单"
          >
            加入合集
          </button>
          {collectionMenuOpen && (
            <div className="batch-action-bar-menu" role="menu">
              {collections.map((collection) => (
                <button
                  key={collection.id}
                  className="batch-action-bar-menu-item"
                  onClick={() => {
                    onBatchAddToCollection(collection.id);
                    setCollectionMenuOpen(false);
                  }}
                  disabled={batchActionBusy}
                >
                  {collection.name}
                </button>
              ))}
              {onBatchCreateCollection && (
                <form
                  className="app-context-menu-create"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const trimmed = newCollectionName.trim();
                    if (!trimmed) return;
                    onBatchCreateCollection(trimmed);
                    setNewCollectionName('');
                    setCollectionMenuOpen(false);
                  }}
                >
                  <input
                    type="text"
                    value={newCollectionName}
                    onChange={(event) => setNewCollectionName(event.target.value)}
                    placeholder="新建合集…"
                    maxLength={80}
                  />
                  <button type="submit" disabled={!newCollectionName.trim()} title="创建并加入">
                    <Plus size={13} />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}
      {activeCollectionId != null && onBatchRemoveFromCollection && (
        <button
          className="batch-action-bar-danger"
          onClick={onBatchRemoveFromCollection}
          disabled={selectedCount === 0 || batchActionBusy}
        >
          移出合集
        </button>
      )}
      {showFavorited && (
        <button
          className="batch-action-bar-danger"
          onClick={onBatchUnfavorite}
          disabled={selectedCount === 0 || batchActionBusy}
        >
          移出收藏
        </button>
      )}
      <button
        className="batch-action-bar-cancel"
        onClick={onCancel}
        disabled={batchActionBusy}
      >
        取消
      </button>
    </div>,
    document.body,
  );
}

export function StampActionBar({
  armedStampCategory,
  stampedCount,
  stampCategoryId,
  stampVisibleCategories,
  stampExtraCategories,
  stampMoreOpen,
  setStampMoreOpen,
  canCreateCategory,
  newStampCategoryName,
  setNewStampCategoryName,
  onSelectCategory,
  onCreateStampCategory,
  onExit,
}: {
  armedStampCategory: OrganizeCategory | null;
  stampedCount: number;
  stampCategoryId: number | null;
  stampVisibleCategories: OrganizeCategory[];
  stampExtraCategories: OrganizeCategory[];
  stampMoreOpen: boolean;
  setStampMoreOpen: (updater: (open: boolean) => boolean) => void;
  canCreateCategory: boolean;
  newStampCategoryName: string;
  setNewStampCategoryName: (value: string) => void;
  onSelectCategory: (categoryId: number | null) => void;
  onCreateStampCategory: () => void;
  onExit: () => void;
}) {
  return createPortal(
    <div
      className="batch-action-bar stamp-action-bar"
      aria-label="印章分类栏"
      onClick={(event) => event.stopPropagation()}
    >
      <span className={`stamp-active-badge${armedStampCategory ? '' : ' is-eraser'}`}>
        {armedStampCategory ? <Stamp size={14} strokeWidth={2.2} /> : <Eraser size={14} strokeWidth={2.2} />}
        <span className="stamp-active-badge-label">当前印章</span>
        <strong>{armedStampCategory ? armedStampCategory.name : '清除分类'}</strong>
        {stampedCount > 0 && <span className="stamp-action-bar-tally">· 已标 {stampedCount}</span>}
      </span>
      {stampVisibleCategories.map((category, index) => (
        <button
          key={category.id}
          className={`batch-action-bar-category stamp-brush-pill${stampCategoryId === category.id ? ' is-armed' : ''}`}
          aria-pressed={stampCategoryId === category.id}
          onClick={() => { onSelectCategory(category.id); setStampMoreOpen(() => false); }}
          title={`切换印章为「${category.name}」（快捷键 ${index + 1}），Alt+点击卡片临时播放`}
        >
          <span className="stamp-key-index" aria-hidden="true">{index + 1}</span>
          {category.name}
        </button>
      ))}
      {stampExtraCategories.length > 0 && (
        <div className="batch-action-bar-more">
          <button
            className={`batch-action-bar-secondary${stampExtraCategories.some((c) => c.id === stampCategoryId) ? ' is-armed' : ''}`}
            onClick={() => setStampMoreOpen((open) => !open)}
            aria-expanded={stampMoreOpen}
          >
            更多
          </button>
          {stampMoreOpen && (
            <div className="batch-action-bar-menu" role="menu">
              {stampExtraCategories.map((category) => (
                <button
                  key={category.id}
                  className={`batch-action-bar-menu-item${stampCategoryId === category.id ? ' is-armed' : ''}`}
                  onClick={() => { onSelectCategory(category.id); setStampMoreOpen(() => false); }}
                >
                  {category.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <button
        className={`batch-action-bar-category stamp-brush-pill stamp-eraser-pill${stampCategoryId == null ? ' is-armed' : ''}`}
        aria-pressed={stampCategoryId == null}
        onClick={() => { onSelectCategory(null); setStampMoreOpen(() => false); }}
        title="点击卡片清除其整理分类"
      >
        <Eraser size={13} strokeWidth={1.9} /><span>清除分类</span>
      </button>
      {canCreateCategory && (
        <form
          className="batch-action-bar-create"
          onSubmit={(event) => { event.preventDefault(); onCreateStampCategory(); }}
        >
          <input
            value={newStampCategoryName}
            onChange={(event) => setNewStampCategoryName(event.target.value)}
            aria-label="新建印章分类名称"
            placeholder="新建分类…"
            maxLength={80}
          />
          <button type="submit" disabled={!newStampCategoryName.trim()} title="新建并选中分类">
            <Plus size={14} />
          </button>
        </form>
      )}
      <button
        className="batch-action-bar-cancel"
        onClick={() => { onExit(); setStampMoreOpen(() => false); }}
        title="退出印章分类模式 (Esc)"
      >
        退出
      </button>
    </div>,
    document.body,
  );
}
