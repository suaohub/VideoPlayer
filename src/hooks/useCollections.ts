import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { FeedbackTone } from '../components/AppFeedback';
import type { MediaCollection, Video } from '../types';

interface UseCollectionsOptions {
  search: string;
  ask: (title: string, message: string, tone?: 'info' | 'warning' | 'danger', confirmLabel?: string) => Promise<boolean>;
  notify: (message: string, tone?: FeedbackTone) => void;
}

export function useCollections({ search, ask, notify }: UseCollectionsOptions) {
  const [collections, setCollections] = useState<MediaCollection[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<number | null>(null);
  const [collectionVideos, setCollectionVideos] = useState<Video[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const requestIdRef = useRef(0);

  const activeCollection = useMemo(
    () => (activeCollectionId == null ? null : collections.find((item) => item.id === activeCollectionId) ?? null),
    [collections, activeCollectionId],
  );

  const refreshCollections = useCallback(async () => {
    try {
      const list = await api.listCollections();
      setCollections(list);
      setActiveCollectionId((current) => (
        current != null && !list.some((item) => item.id === current) ? null : current
      ));
    } catch (error) {
      console.error('[collections] list failed:', error);
    }
  }, []);

  const loadCollectionVideos = useCallback(async (collectionId: number | null = activeCollectionId, query: string = search) => {
    if (collectionId == null) {
      setCollectionVideos([]);
      return;
    }
    const reqId = ++requestIdRef.current;
    setCollectionLoading(true);
    try {
      const list = await api.getCollectionVideos(collectionId, query || undefined);
      if (reqId !== requestIdRef.current) return;
      setCollectionVideos(list);
    } catch (error) {
      if (reqId === requestIdRef.current) {
        console.error('[collections] load videos failed:', error);
        notify(`加载合集失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      }
    } finally {
      if (reqId === requestIdRef.current) setCollectionLoading(false);
    }
  }, [activeCollectionId, search, notify]);

  useEffect(() => {
    void refreshCollections();
  }, [refreshCollections]);

  useEffect(() => {
    if (activeCollectionId != null) {
      void loadCollectionVideos(activeCollectionId, search);
    } else {
      setCollectionVideos((prev) => (prev.length === 0 ? prev : []));
    }
  }, [activeCollectionId, search, loadCollectionVideos]);

  const createCollection = useCallback(async (name: string, initialVideoIds?: number[]): Promise<MediaCollection | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const res = await api.createCollection(trimmed);
    if (!res.success || !res.collection) {
      notify(res.error ?? '创建合集失败', 'warning');
      return null;
    }
    const created = res.collection;
    if (initialVideoIds && initialVideoIds.length > 0) {
      const addRes = await api.addVideosToCollection(created.id, initialVideoIds);
      if (addRes.success) {
        notify(`已创建合集「${created.name}」并加入 ${addRes.addedCount} 项`, 'success');
      }
    } else {
      notify(`已创建合集「${created.name}」`, 'success');
    }
    await refreshCollections();
    return created;
  }, [notify, refreshCollections]);

  const renameCollection = useCallback(async (collectionId: number, name: string): Promise<boolean> => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const res = await api.renameCollection(collectionId, trimmed);
    if (!res.success) {
      notify(res.error ?? '重命名合集失败', 'warning');
      return false;
    }
    await refreshCollections();
    notify(`合集已重命名为「${trimmed}」`, 'success');
    return true;
  }, [notify, refreshCollections]);

  const deleteCollection = useCallback(async (collection: MediaCollection): Promise<boolean> => {
    const confirmed = await ask(
      '删除自定义合集',
      `确定删除合集「${collection.name}」吗？\n这只会移除合集本身，不会删除任何磁盘文件或媒体库记录。`,
      'warning',
      '删除合集',
    );
    if (!confirmed) return false;
    const res = await api.deleteCollection(collection.id);
    if (!res.success) {
      notify(res.error ?? '删除合集失败', 'danger');
      return false;
    }
    if (activeCollectionId === collection.id) {
      setActiveCollectionId(null);
      setCollectionVideos([]);
    }
    await refreshCollections();
    notify(`已删除合集「${collection.name}」`, 'info');
    return true;
  }, [ask, activeCollectionId, notify, refreshCollections]);

  const addVideosToCollection = useCallback(async (collectionId: number, videoIds: number[], silent = false): Promise<boolean> => {
    if (videoIds.length === 0) return false;
    const res = await api.addVideosToCollection(collectionId, videoIds);
    if (!res.success) {
      notify(res.error ?? '加入合集失败', 'warning');
      return false;
    }
    const targetName = collections.find((item) => item.id === collectionId)?.name ?? '合集';
    await refreshCollections();
    if (activeCollectionId === collectionId) {
      await loadCollectionVideos(collectionId, search);
    }
    if (!silent) {
      if (res.addedCount > 0) {
        notify(`已加入「${targetName}」（新增 ${res.addedCount} 项）`, 'success');
      } else {
        notify(`所选项目已在「${targetName}」中`, 'info');
      }
    }
    return true;
  }, [collections, activeCollectionId, search, refreshCollections, loadCollectionVideos, notify]);

  const removeVideosFromCollection = useCallback(async (collectionId: number, videoIds: number[], silent = false): Promise<boolean> => {
    if (videoIds.length === 0) return false;
    const res = await api.removeVideosFromCollection(collectionId, videoIds);
    if (!res.success) {
      notify(res.error ?? '移出合集失败', 'warning');
      return false;
    }
    const targetName = collections.find((item) => item.id === collectionId)?.name ?? '合集';
    await refreshCollections();
    if (activeCollectionId === collectionId) {
      await loadCollectionVideos(collectionId, search);
    }
    if (!silent) {
      notify(`已从「${targetName}」移出 ${res.removedCount} 项`, 'info');
    }
    return true;
  }, [collections, activeCollectionId, search, refreshCollections, loadCollectionVideos, notify]);

  const moveCollectionItem = useCallback(async (videoId: number, direction: 'top' | 'up' | 'down'): Promise<boolean> => {
    if (activeCollectionId == null) return false;
    const ordered = collectionVideos.map((v) => v.id);
    const idx = ordered.indexOf(videoId);
    if (idx < 0) return false;
    let targetIdx = idx;
    if (direction === 'top') targetIdx = 0;
    else if (direction === 'up') targetIdx = Math.max(0, idx - 1);
    else if (direction === 'down') targetIdx = Math.min(ordered.length - 1, idx + 1);
    if (targetIdx === idx) return false;
    const next = [...ordered];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    const res = await api.reorderCollectionItems(activeCollectionId, next);
    if (!res.success) {
      notify(res.error ?? '调整顺序失败', 'warning');
      return false;
    }
    await loadCollectionVideos(activeCollectionId, search);
    return true;
  }, [activeCollectionId, collectionVideos, loadCollectionVideos, search, notify]);

  return {
    collections,
    activeCollectionId,
    setActiveCollectionId,
    activeCollection,
    collectionVideos,
    collectionLoading,
    refreshCollections,
    loadCollectionVideos,
    createCollection,
    renameCollection,
    deleteCollection,
    addVideosToCollection,
    removeVideosFromCollection,
    moveCollectionItem,
  };
}
