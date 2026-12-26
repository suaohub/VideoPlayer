import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { MediaType, OrganizeCategory, Video } from '../types';
import type { AppPage } from '../components/AppSidebar';
import type { CompressBackgroundStatus } from '../components/VideoCompressView';
import { isVideoFile } from '../media';

interface UseLibrarySelectionOptions {
  activePage: AppPage;
  mediaType: MediaType;
  search: string;
  showFavorited: boolean;
  selectedFolderIds: number[];
  sidebarFolderTab: 'source' | 'preview';
  visibleVideos: Video[];
  organizeCategories: OrganizeCategory[];
  batchActionAvailable: boolean;
  mergeAvailable: boolean;
  mergeScopeVolume: string | null;
  mergeScopeKey: string;
  setMergeTaskOpen: (open: boolean) => void;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

export function useLibrarySelection({
  activePage,
  mediaType,
  search,
  showFavorited,
  selectedFolderIds,
  sidebarFolderTab,
  visibleVideos,
  organizeCategories,
  batchActionAvailable,
  mergeAvailable,
  mergeScopeVolume,
  mergeScopeKey,
  setMergeTaskOpen,
  notify,
}: UseLibrarySelectionOptions) {
  const [batchSelectionMode, setBatchSelectionMode] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<number>>(new Set());
  const batchSelectionAnchorIdRef = useRef<number | null>(null);
  const [stampMode, setStampMode] = useState(false);
  const [stampCategoryId, setStampCategoryId] = useState<number | null>(null);
  const [mergeSelectionMode, setMergeSelectionMode] = useState(false);
  const [mergeDraftScope, setMergeDraftScope] = useState<string | null>(null);
  const [compressWorkbench, setCompressWorkbench] = useState<{ videos: Video[]; selectedIds?: number[] } | null>(null);
  const [compressWorkbenchOpen, setCompressWorkbenchOpen] = useState(false);
  const [compressBackgroundStatus, setCompressBackgroundStatus] = useState<CompressBackgroundStatus | null>(null);
  const compressRunningRef = useRef(false);
  compressRunningRef.current = Boolean(compressBackgroundStatus?.running);

  const hideCompressWorkbench = useCallback(() => {
    setCompressWorkbenchOpen(false);
    if (!compressRunningRef.current) {
      setCompressWorkbench(null);
    }
  }, []);

  useEffect(() => {
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setMergeSelectionMode(false);
    hideCompressWorkbench();
  }, [activePage, mediaType, search, showFavorited, selectedFolderIds, sidebarFolderTab, hideCompressWorkbench]);

  const enterBatchSelection = useCallback(() => {
    if (!batchActionAvailable) return;
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setBatchSelectionMode(true);
  }, [batchActionAvailable]);

  const toggleStampMode = useCallback(() => {
    if (!batchActionAvailable || showFavorited) return;
    setStampMode((active) => {
      if (active) return false;
      setBatchSelectionMode(false);
      setBatchSelectedIds(new Set());
      batchSelectionAnchorIdRef.current = null;
      setMergeSelectionMode(false);
      const enabled = organizeCategories.filter((item) => item.enabled !== 0);
      setStampCategoryId((current) => {
        if (current != null && enabled.some((item) => item.id === current)) return current;
        return enabled[0]?.id ?? null;
      });
      return true;
    });
  }, [batchActionAvailable, showFavorited, organizeCategories]);

  const toggleBatchSelection = useCallback((videoId: number, event?: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
    const selectableVideos = showFavorited ? visibleVideos : visibleVideos.filter((video) => isVideoFile(video.ext));
    if (!selectableVideos.some((video) => video.id === videoId)) return;
    const anchorId = batchSelectionAnchorIdRef.current;
    if (event?.shiftKey && anchorId != null) {
      const anchorIndex = selectableVideos.findIndex((video) => video.id === anchorId);
      const currentIndex = selectableVideos.findIndex((video) => video.id === videoId);
      if (anchorIndex >= 0 && currentIndex >= 0) {
        const [start, end] = anchorIndex < currentIndex ? [anchorIndex, currentIndex] : [currentIndex, anchorIndex];
        const range = selectableVideos.slice(start, end + 1).map((video) => video.id);
        setBatchSelectedIds((previous) => new Set([...previous, ...range]));
        return;
      }
    }
    setBatchSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
    batchSelectionAnchorIdRef.current = videoId;
  }, [showFavorited, visibleVideos]);

  const openCompressWorkbench = useCallback((targetVideos: Video[], initialSelectedIds?: number[]) => {
    if (compressRunningRef.current) {
      setBatchSelectionMode(false);
      setStampMode(false);
      setBatchSelectedIds(new Set());
      batchSelectionAnchorIdRef.current = null;
      setMergeSelectionMode(false);
      setCompressWorkbenchOpen(true);
      notify('后台已有压缩任务正在进行，已为你切换到当前压缩进度面板。', 'info');
      return;
    }
    const candidates = targetVideos.filter((video) => isVideoFile(video.ext));
    if (candidates.length === 0) {
      notify('当前列表没有可压缩的视频。', 'info');
      return;
    }
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setMergeSelectionMode(false);
    setCompressWorkbench({
      videos: candidates,
      selectedIds: initialSelectedIds,
    });
    setCompressWorkbenchOpen(true);
  }, [notify]);

  const enterMergeSelection = useCallback(() => {
    if (!mergeAvailable) {
      notify(
        !selectedFolderIds.length
          ? '请先在左侧选一个视频目录，再打开视频合并。'
          : !mergeScopeVolume
            ? '请选择同一盘符下的目录，暂不支持跨盘选素材。'
            : '当前筛选结果里至少需要两个视频。',
        'info',
      );
      return;
    }
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    hideCompressWorkbench();
    setMergeTaskOpen(false);
    setMergeDraftScope(mergeScopeKey);
    setMergeSelectionMode(true);
  }, [mergeAvailable, selectedFolderIds.length, mergeScopeVolume, hideCompressWorkbench, setMergeTaskOpen, mergeScopeKey, notify]);

  return {
    batchSelectionMode,
    setBatchSelectionMode,
    batchSelectedIds,
    setBatchSelectedIds,
    stampMode,
    setStampMode,
    stampCategoryId,
    setStampCategoryId,
    mergeSelectionMode,
    setMergeSelectionMode,
    mergeDraftScope,
    setMergeDraftScope,
    compressWorkbench,
    setCompressWorkbench,
    compressWorkbenchOpen,
    setCompressWorkbenchOpen,
    compressBackgroundStatus,
    setCompressBackgroundStatus,
    compressRunningRef,
    hideCompressWorkbench,
    enterBatchSelection,
    toggleStampMode,
    toggleBatchSelection,
    openCompressWorkbench,
    enterMergeSelection,
  };
}
