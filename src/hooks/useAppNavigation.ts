import { startTransition, useCallback, useEffect, useState, type MutableRefObject } from 'react';
import type { LibraryViewMode, MediaCollection, MediaNavMode, MediaType, SortBy } from '../types';
import type { AppPage } from '../components/AppSidebar';
import { api } from '../api';

const MEDIA_TYPE_LABEL: Record<MediaType, string> = {
  all: '全部媒体',
  video: '视频',
  audio: '音频',
  text: '小说',
  comic: '漫画',
};

interface UseAppNavigationOptions {
  mediaType: MediaType;
  mediaNavMode: MediaNavMode;
  showFavorited: boolean;
  selectedFolderIds: number[];
  search: string;
  organizePreviewCategoryId: number | null;
  activeCollection: MediaCollection | null;
  setActiveCollectionId: (id: number | null) => void;
  hideCompressWorkbenchRef: MutableRefObject<() => void>;
  setMergeSelectionModeRef: MutableRefObject<(active: boolean) => void>;
  setBatchSelectionModeRef: MutableRefObject<(active: boolean) => void>;
  setStampModeRef: MutableRefObject<(active: boolean) => void>;
  setMediaType: (type: MediaType) => void;
  setMediaNavMode: (mode: MediaNavMode) => void;
  setAudioCaptionFilter: (filter: 'all' | 'with' | 'without') => void;
  setSortBy: (updater: SortBy | ((current: SortBy) => SortBy)) => void;
  setShowFavorited: (show: boolean) => void;
  setShowFavoritedInList: (show: boolean) => void;
  setSelectedFolderIds: (ids: number[]) => void;
  setSearch: (search: string) => void;
  setViewMode: (mode: LibraryViewMode) => void;
  setOrganizePreviewCategoryId: (id: number | null) => void;
  loadOrganizePreview: () => Promise<void>;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

export function useAppNavigation({
  mediaType,
  mediaNavMode,
  showFavorited,
  selectedFolderIds,
  search,
  organizePreviewCategoryId,
  activeCollection,
  setActiveCollectionId,
  hideCompressWorkbenchRef,
  setMergeSelectionModeRef,
  setBatchSelectionModeRef,
  setStampModeRef,
  setMediaType,
  setMediaNavMode,
  setAudioCaptionFilter,
  setSortBy,
  setShowFavorited,
  setShowFavoritedInList,
  setSelectedFolderIds,
  setSearch,
  setViewMode,
  setOrganizePreviewCategoryId,
  loadOrganizePreview,
  notify,
}: UseAppNavigationOptions) {
  const [activePage, setActivePage] = useState<AppPage>('overview');
  const [trimVisited, setTrimVisited] = useState(false);
  const [captionsVisited, setCaptionsVisited] = useState(false);
  const [captionsInitialFolderId, setCaptionsInitialFolderId] = useState<number | null>(null);
  const [sidebarFolderTab, setSidebarFolderTab] = useState<'source' | 'preview'>('source');

  useEffect(() => {
    if (activePage === 'trim') setTrimVisited(true);
    if (activePage === 'captions') setCaptionsVisited(true);
  }, [activePage]);

  const openAudioCaptionWorkbench = useCallback((folderId?: number | null) => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActiveCollectionId(null);
    setSidebarFolderTab('source');
    if (folderId !== undefined) setCaptionsInitialFolderId(folderId);
    setActivePage('captions');
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setActiveCollectionId]);

  const changeMediaType = useCallback((type: MediaType) => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActiveCollectionId(null);
    setActivePage('library');
    setSidebarFolderTab('source');
    setOrganizePreviewCategoryId(null);
    setMediaType(type);
    if (mediaNavMode === 'sidebar') {
      setSelectedFolderIds([]);
    }
    if (type !== 'audio') setAudioCaptionFilter('all');
    setSortBy((current) => (type === 'video' || current !== 'duration' ? current : 'added'));
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setActiveCollectionId, mediaNavMode, setOrganizePreviewCategoryId, setMediaType, setSelectedFolderIds, setAudioCaptionFilter, setSortBy]);

  const changeMediaNavMode = useCallback((nextMode: MediaNavMode) => {
    if (nextMode === mediaNavMode) return;
    setMediaNavMode(nextMode);
    if (nextMode === 'sidebar') {
      setSelectedFolderIds([]);
    }
  }, [mediaNavMode, setMediaNavMode, setSelectedFolderIds]);

  const openOverview = useCallback(() => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActiveCollectionId(null);
    setActivePage('overview');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
      setSearch('');
    });
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setActiveCollectionId, setOrganizePreviewCategoryId, setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds, setSearch]);

  const scrollOverviewSection = useCallback((section: 'continue' | 'recent' | 'favorites') => {
    const target = document.getElementById(`overview-${section}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const openHealth = useCallback(() => {
    hideCompressWorkbenchRef.current();
    setActiveCollectionId(null);
    setActivePage('health');
    startTransition(() => {
      setMediaType('all');
      setShowFavorited(false);
      setSelectedFolderIds([]);
      setSearch('');
      setSidebarFolderTab('source');
    });
  }, [hideCompressWorkbenchRef, setActiveCollectionId, setMediaType, setShowFavorited, setSelectedFolderIds, setSearch]);

  const openLibrary = useCallback(() => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActiveCollectionId(null);
    setActivePage('library');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
    });
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setActiveCollectionId, setOrganizePreviewCategoryId, setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds]);

  const openFavorites = useCallback(() => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActiveCollectionId(null);
    setActivePage('library');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('all');
      setShowFavoritedInList(true);
      setShowFavorited(true);
      setSelectedFolderIds([]);
    });
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setActiveCollectionId, setOrganizePreviewCategoryId, setMediaType, setShowFavoritedInList, setShowFavorited, setSelectedFolderIds]);

  const openCollection = useCallback((collectionId: number) => {
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setBatchSelectionModeRef.current(false);
    setStampModeRef.current(false);
    setActivePage('library');
    setActiveCollectionId(collectionId);
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('all');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
    });
  }, [hideCompressWorkbenchRef, setMergeSelectionModeRef, setBatchSelectionModeRef, setStampModeRef, setActiveCollectionId, setOrganizePreviewCategoryId, setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds]);

  const openAnalysis = useCallback(() => {
    setActiveCollectionId(null);
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setSidebarFolderTab('source');
    setActivePage('analysis');
  }, [setActiveCollectionId, hideCompressWorkbenchRef, setMergeSelectionModeRef]);

  const openTrim = useCallback(() => {
    setActiveCollectionId(null);
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setSidebarFolderTab('source');
    setActivePage('trim');
  }, [setActiveCollectionId, hideCompressWorkbenchRef, setMergeSelectionModeRef]);

  const openFolderInLibrary = useCallback((folderId: number) => {
    setActiveCollectionId(null);
    hideCompressWorkbenchRef.current();
    setMergeSelectionModeRef.current(false);
    setActivePage('library');
    setMediaType('all');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setSidebarFolderTab('source');
    setSelectedFolderIds([folderId]);
  }, [setActiveCollectionId, hideCompressWorkbenchRef, setMergeSelectionModeRef, setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds]);

  const filterLibrarySearch = useCallback((q: string) => {
    setActiveCollectionId(null);
    hideCompressWorkbenchRef.current();
    setActivePage('library');
    setMediaType('all');
    setShowFavorited(false);
    setSelectedFolderIds([]);
    setSearch(q);
  }, [setActiveCollectionId, hideCompressWorkbenchRef, setMediaType, setShowFavorited, setSelectedFolderIds, setSearch]);

  const openRecycleBin = useCallback(() => {
    hideCompressWorkbenchRef.current();
    setActiveCollectionId(null);
    setActivePage('trash');
    startTransition(() => {
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
      setSearch('');
      setSidebarFolderTab('source');
    });
  }, [hideCompressWorkbenchRef, setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds, setSearch]);

  const openHealthRecycleBin = useCallback(() => {
    openRecycleBin();
    setSidebarFolderTab('source');
  }, [openRecycleBin]);

  const openHealthOrganizePreview = useCallback(() => {
    setActivePage('library');
    setMediaType('video');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setSelectedFolderIds([]);
    setSearch('');
    setSidebarFolderTab('preview');
    setOrganizePreviewCategoryId(null);
    void loadOrganizePreview();
  }, [setMediaType, setShowFavorited, setShowFavoritedInList, setSelectedFolderIds, setSearch, setOrganizePreviewCategoryId, loadOrganizePreview]);

  const locateFailurePath = useCallback(async (filePath: string) => {
    const matched = await api.findVideoByPath(filePath);
    if (!matched) {
      notify('媒体库中未找到该文件记录，可能已被移除或位于离线磁盘。', 'warning');
      return;
    }
    if (matched.marked_for_deletion === 1) {
      setActivePage('trash');
      notify('该文件当前位于回收站中。', 'info');
      return;
    }
    setActivePage('library');
    setMediaType('video');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setViewMode('list');
    setSearch(matched.name);
    setSidebarFolderTab('source');
    setMergeSelectionModeRef.current(false);
    setBatchSelectionModeRef.current(false);
    setStampModeRef.current(false);
    setSelectedFolderIds(matched.folder_id != null ? [matched.folder_id] : []);
  }, [notify, setMediaType, setShowFavorited, setShowFavoritedInList, setViewMode, setSearch, setMergeSelectionModeRef, setBatchSelectionModeRef, setStampModeRef, setSelectedFolderIds]);

  const currentViewTitle = activeCollection
    ? activeCollection.name
    : showFavorited
      ? '收藏'
      : MEDIA_TYPE_LABEL[mediaType];
  const currentViewDescription = activeCollection
    ? (activeCollection.description || '跨目录自定义合集 · 支持视频、音频、小说与漫画自由编排')
    : showFavorited
      ? '你收藏的内容会出现在这里'
      : sidebarFolderTab === 'preview'
        ? (organizePreviewCategoryId == null ? '查看已标记视频的整理分类预览' : '查看当前分类下的视频')
        : selectedFolderIds.length > 0
          ? `${selectedFolderIds.length} 个文件夹中的媒体`
          : search
            ? `搜索“${search}”的结果`
            : '浏览本地媒体库中的所有内容';

  return {
    activePage,
    setActivePage,
    trimVisited,
    captionsVisited,
    captionsInitialFolderId,
    sidebarFolderTab,
    setSidebarFolderTab,
    currentViewTitle,
    currentViewDescription,
    openAudioCaptionWorkbench,
    changeMediaType,
    changeMediaNavMode,
    openOverview,
    scrollOverviewSection,
    openHealth,
    openLibrary,
    openFavorites,
    openCollection,
    openAnalysis,
    openTrim,
    openFolderInLibrary,
    filterLibrarySearch,
    openRecycleBin,
    openHealthRecycleBin,
    openHealthOrganizePreview,
    locateFailurePath,
  };
}
