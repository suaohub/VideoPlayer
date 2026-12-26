import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, ListMusic, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { MediaCollection } from '../types';

export interface AppSidebarCollectionsProps {
  collections: MediaCollection[];
  activeCollectionId: number | null;
  isLibraryActive: boolean;
  onSelectCollection: (collectionId: number) => void;
  onCreateCollection: (name: string) => Promise<MediaCollection | null>;
  onRenameCollection: (collectionId: number, name: string) => Promise<boolean>;
  onDeleteCollection: (collection: MediaCollection) => Promise<boolean>;
}

export function AppSidebarCollections({
  collections,
  activeCollectionId,
  isLibraryActive,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
}: AppSidebarCollectionsProps) {
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const createInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating) createInputRef.current?.focus();
  }, [creating]);

  useEffect(() => {
    if (editingId != null) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const handleCreateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const created = await onCreateCollection(newName);
    if (created) {
      setNewName('');
      setCreating(false);
      setExpanded(true);
      onSelectCollection(created.id);
    }
  };

  const handleRenameSubmit = async (event: React.FormEvent, collectionId: number) => {
    event.preventDefault();
    const ok = await onRenameCollection(collectionId, editingName);
    if (ok) {
      setEditingId(null);
      setEditingName('');
    }
  };

  const showBody = creating || (expanded && collections.length > 0);

  return (
    <section className="sidebar-collections" aria-label="自定义合集与歌单">
      <div className="sidebar-collections-header">
        <button
          type="button"
          className="sidebar-collections-toggle"
          onClick={() => {
            if (collections.length === 0) {
              setCreating(true);
              setExpanded(true);
            } else {
              setExpanded((prev) => !prev);
            }
          }}
          aria-expanded={showBody}
          title="跨目录自定义合集与歌单"
        >
          {collections.length > 0 ? (expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : <ListMusic size={13} />}
          <span>合集 / 歌单</span>
          {collections.length > 0 && <em className="sidebar-collections-count">{collections.length}</em>}
        </button>
        <button
          type="button"
          className="sidebar-collections-add"
          onClick={() => {
            setExpanded(true);
            setCreating((prev) => !prev);
          }}
          title="新建合集或歌单"
          aria-label="新建合集或歌单"
        >
          {creating ? <X size={13} /> : <Plus size={13} />}
        </button>
      </div>

      {creating && (
        <form className="sidebar-collections-form" onSubmit={(event) => { void handleCreateSubmit(event); }}>
          <input
            ref={createInputRef}
            type="text"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setCreating(false);
                setNewName('');
              }
            }}
            placeholder="输入合集/歌单名称…"
            maxLength={80}
            aria-label="新建合集名称"
          />
          <button type="submit" disabled={!newName.trim()} title="确认创建" aria-label="确认创建">
            <Check size={13} />
          </button>
        </form>
      )}

      {expanded && collections.length > 0 && (
        <div className="sidebar-collections-list" role="list">
          {collections.map((collection) => {
            const isActive = isLibraryActive && activeCollectionId === collection.id;
            if (editingId === collection.id) {
              return (
                <form
                  key={collection.id}
                  className="sidebar-collections-form"
                  onSubmit={(event) => { void handleRenameSubmit(event, collection.id); }}
                >
                  <input
                    ref={editInputRef}
                    type="text"
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        setEditingId(null);
                        setEditingName('');
                      }
                    }}
                    maxLength={80}
                    aria-label="重命名合集"
                  />
                  <button type="submit" disabled={!editingName.trim()} title="保存名称" aria-label="保存名称">
                    <Check size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingId(null); setEditingName(''); }}
                    title="取消"
                    aria-label="取消重命名"
                  >
                    <X size={12} />
                  </button>
                </form>
              );
            }

            return (
              <div
                key={collection.id}
                role="listitem"
                className={`sidebar-collection-row${isActive ? ' is-active' : ''}`}
              >
                <button
                  type="button"
                  className="sidebar-collection-btn"
                  onClick={() => onSelectCollection(collection.id)}
                  title={`${collection.name}（${collection.item_count} 项）`}
                >
                  <ListMusic size={14} />
                  <span className="sidebar-collection-name">{collection.name}</span>
                  <span className="sidebar-collection-badge">{collection.item_count}</span>
                </button>
                <div className="sidebar-collection-actions">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditingId(collection.id);
                      setEditingName(collection.name);
                    }}
                    title="重命名合集"
                    aria-label={`重命名合集 ${collection.name}`}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    onClick={(event) => {
                      event.stopPropagation();
                      void onDeleteCollection(collection);
                    }}
                    title="删除合集"
                    aria-label={`删除合集 ${collection.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
