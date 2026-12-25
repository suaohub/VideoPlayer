import { startTransition, useCallback, useRef, useState } from 'react';
import { api } from '../api';
import type { FeedbackTone } from '../components/AppFeedback';
import type { Folder, MediaNavMode, MediaType, RecentPlayback, SortBy, SortDir, Video, VideoFilter } from '../types';

interface UseLibraryDataOptions {
  mediaType: MediaType;
  mediaNavMode: MediaNavMode;
  selectedFolderIds: number[];
  search: string;
  showFavorited: boolean;
  showFavoritedInList: boolean;
  sortBy: SortBy;
  sortDir: SortDir;
  isUnmountedPath: (filePath: string) => boolean;
  notify: (message: string, tone?: FeedbackTone) => void;
}

// 封装媒体库列表、目录树、全局计数与概览摘要的数据状态及并发防乱序加载逻辑。
export function useLibraryData({
  mediaType,
  mediaNavMode,
  selectedFolderIds,
  search,
  showFavorited,
  showFavoritedInList,
  sortBy,
  sortDir,
  isUnmountedPath,
  notify,
}: UseLibraryDataOptions) {
  const [videos, setVideos] = useState<Video[]>([]);
  const [markedVideosInView, setMarkedVideosInView] = useState(0);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [hiddenFolders, setHiddenFolders] = useState<Folder[]>([]);
  const [videoCount, setVideoCount] = useState(0);
  const [favoritedCount, setFavoritedCount] = useState(0);
  const [markedForDeletionCount, setMarkedForDeletionCount] = useState(0);
  const [locallyHiddenVideoIds, setLocallyHiddenVideoIds] = useState<Set<number>>(new Set());

  const [overviewRecentPlayback, setOverviewRecentPlayback] = useState<RecentPlayback[]>([]);
  const [overviewRecentAdded, setOverviewRecentAdded] = useState<Video[]>([]);
  const [overviewFavorites, setOverviewFavorites] = useState<Video[]>([]);
  const [overviewVideoCount, setOverviewVideoCount] = useState(0);
  const [overviewFolderCount, setOverviewFolderCount] = useState(0);
  const [overviewFavoriteCount, setOverviewFavoriteCount] = useState(0);
  const [overviewFolders, setOverviewFolders] = useState<Folder[]>([]);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const overviewRequestId = useRef(0);
  const overviewLoadedRef = useRef(false);
  const videosRequestId = useRef(0);
  const loadedVideosFilterKeyRef = useRef<string | null>(null);
  const [contentTransitionKey, setContentTransitionKey] = useState(0);
  const folderTreeScopeRef = useRef<string>(`${mediaNavMode}:${mediaType}`);

  // 刷新目录树与核心计数
  const refreshAll = useCallback(async (overrideMediaType?: MediaType, overrideNavMode?: MediaNavMode) => {
    const activeMediaType = overrideMediaType ?? mediaType;
    const activeNavMode = overrideNavMode ?? mediaNavMode;
    const folderTreeMediaType: MediaType = activeNavMode === 'toolbar' ? 'all' : activeMediaType;
    const [f, hidden, count, favCount, markedCount] = await Promise.all([
      api.getFolderTree(folderTreeMediaType),
      api.getHiddenFolders(),
      api.getVideoCount(activeMediaType),
      api.getFavoritedCount(activeMediaType),
      api.getMarkedForDeletionCount(),
    ]);
    setFolders(f);
    setHiddenFolders(hidden);
    setVideoCount(count);
    setFavoritedCount(favCount);
    setMarkedForDeletionCount(markedCount);
  }, [mediaType, mediaNavMode]);

  // 根据过滤条件加载媒体列表
  const loadVideos = useCallback(async () => {
    const requestId = ++videosRequestId.current;
    const filter: VideoFilter = {
      folderIds: selectedFolderIds.length > 0 ? selectedFolderIds : undefined,
      search: search || undefined,
      favorited: showFavorited || undefined,
      hideFavorited: !showFavorited && !showFavoritedInList ? true : undefined,
      markedForDeletion: false,
      mediaType,
      sortBy,
      sortDir,
    };
    try {
      const [list, markedList] = await Promise.all([
        api.getVideos(filter),
        api.getVideos({ ...filter, markedForDeletion: true, limit: 1 }),
      ]);
      if (requestId !== videosRequestId.current) return;
      const videosFilterKey = JSON.stringify({
        folders: selectedFolderIds,
        search,
        showFavorited,
        showFavoritedInList,
        mediaType,
        sortBy,
        sortDir,
      });
      const shouldAnimateContentSwap = loadedVideosFilterKeyRef.current !== null
        && loadedVideosFilterKeyRef.current !== videosFilterKey;
      loadedVideosFilterKeyRef.current = videosFilterKey;
      startTransition(() => {
        if (shouldAnimateContentSwap) {
          setContentTransitionKey((value) => value + 1);
        }
        setVideos(list);
        setMarkedVideosInView(markedList.length > 0 ? 1 : 0);
        setLocallyHiddenVideoIds(new Set());
      });
    } catch (error) {
      if (requestId === videosRequestId.current) {
        console.error('[library] failed to load videos:', error);
        notify(`媒体库加载失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      }
    }
  }, [notify, selectedFolderIds, search, showFavorited, showFavoritedInList, mediaType, sortBy, sortDir]);

  // 概览页按需加载摘要数据：仅首次冷加载展示 loading，后续静默原地刷新避免下方区块上下抖动。
  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestId.current;
    if (!overviewLoadedRef.current) setOverviewLoading(true);
    try {
      const [recentPlayback, recentAdded, favorites, totalVideos, videoFolders, totalFavorites] = await Promise.all([
        api.getRecentPlayback(100),
        api.getVideos({ mediaType: 'video', sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideos({ mediaType: 'video', favorited: true, sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideoCount('video'),
        api.getFolderTree('video'),
        api.getFavoritedCount('video'),
      ]);
      if (requestId !== overviewRequestId.current) return;
      overviewLoadedRef.current = true;
      setOverviewRecentPlayback(recentPlayback.filter((item) => !isUnmountedPath(item.path)));
      setOverviewRecentAdded(recentAdded.filter((video) => !isUnmountedPath(video.path)));
      setOverviewFavorites(favorites.filter((video) => !isUnmountedPath(video.path)));
      setOverviewVideoCount(totalVideos);
      const availableFolders = videoFolders.filter((folder) => !isUnmountedPath(folder.path));
      setOverviewFolders(availableFolders);
      setOverviewFolderCount(availableFolders.length);
      setOverviewFavoriteCount(totalFavorites);
    } catch (error) {
      if (requestId !== overviewRequestId.current) return;
      console.error('[overview] failed to load:', error);
    } finally {
      if (requestId === overviewRequestId.current) setOverviewLoading(false);
    }
  }, [isUnmountedPath]);

  return {
    videos,
    setVideos,
    markedVideosInView,
    setMarkedVideosInView,
    folders,
    setFolders,
    hiddenFolders,
    setHiddenFolders,
    videoCount,
    setVideoCount,
    favoritedCount,
    setFavoritedCount,
    markedForDeletionCount,
    setMarkedForDeletionCount,
    locallyHiddenVideoIds,
    setLocallyHiddenVideoIds,
    overviewRecentPlayback,
    setOverviewRecentPlayback,
    overviewRecentAdded,
    setOverviewRecentAdded,
    overviewFavorites,
    setOverviewFavorites,
    overviewVideoCount,
    setOverviewVideoCount,
    overviewFolderCount,
    setOverviewFolderCount,
    overviewFavoriteCount,
    setOverviewFavoriteCount,
    overviewFolders,
    setOverviewFolders,
    overviewLoading,
    overviewRequestId,
    contentTransitionKey,
    folderTreeScopeRef,
    refreshAll,
    loadVideos,
    loadOverview,
  };
}
