import { useMemo } from 'react';
import type { Folder, MediaType, OrganizeCategory, Video } from '../types';
import type { AppPage } from '../components/AppSidebar';
import { isVideoFile } from '../media';
import { isOrganizedVideo, needsOrganizingVideo } from '../organizePaths';
import { isMergeVideo, mergeVolume, selectedMergeVolume } from '../mergeGroups';

interface UseLibraryDerivedViewOptions {
  activePage: AppPage;
  sidebarFolderTab: 'source' | 'preview';
  mediaType: MediaType;
  audioCaptionFilter: 'all' | 'with' | 'without';
  showFavorited: boolean;
  showFavoritedInList: boolean;
  fixedLayoutMode: boolean;
  search: string;
  selectedFolderIds: number[];
  activeCollectionId: number | null;
  collectionVideos: Video[];
  videos: Video[];
  folders: Folder[];
  organizePreviewVideos: Video[];
  organizeCategories: OrganizeCategory[];
  organizePreviewCategoryId: number | null;
  organizeOutputPath: string | null;
  markedVideosInView: number;
  locallyHiddenVideoIds: Set<number>;
  unmountedDrives: string[];
  isUnmountedPath: (path: string) => boolean;
}

export function useLibraryDerivedView({
  activePage,
  sidebarFolderTab,
  mediaType,
  audioCaptionFilter,
  showFavorited,
  showFavoritedInList,
  fixedLayoutMode,
  search,
  selectedFolderIds,
  activeCollectionId,
  collectionVideos,
  videos,
  folders,
  organizePreviewVideos,
  organizeCategories,
  organizePreviewCategoryId,
  organizeOutputPath,
  markedVideosInView,
  locallyHiddenVideoIds,
  unmountedDrives,
  isUnmountedPath,
}: UseLibraryDerivedViewOptions) {
  const layoutVideos = useMemo(() => {
    const previewVideos = organizePreviewVideos.filter((video) => (
      isVideoFile(video.ext) && video.organize_category_id != null
      && (organizePreviewCategoryId == null || video.organize_category_id === organizePreviewCategoryId)
    ));
    const workingVideos = activeCollectionId != null && activePage === 'library'
      ? collectionVideos
      : sidebarFolderTab === 'preview'
        ? previewVideos
        : (!showFavorited
          ? videos.filter((video) => (
            !isVideoFile(video.ext)
            || video.organize_category_id == null
            || isOrganizedVideo(video, organizeCategories, organizeOutputPath)
          ))
          : videos);
    const captionFilteredVideos = activeCollectionId == null && mediaType === 'audio' && audioCaptionFilter !== 'all'
      ? workingVideos.filter((video) => (
        audioCaptionFilter === 'with' ? Boolean(video.has_captions) : !video.has_captions
      ))
      : workingVideos;
    return unmountedDrives.length === 0
      ? captionFilteredVideos
      : captionFilteredVideos.filter((video) => !isUnmountedPath(video.path));
  }, [
    organizePreviewVideos,
    organizePreviewCategoryId,
    activeCollectionId,
    activePage,
    collectionVideos,
    sidebarFolderTab,
    showFavorited,
    videos,
    organizeCategories,
    organizeOutputPath,
    mediaType,
    audioCaptionFilter,
    unmountedDrives,
    isUnmountedPath,
  ]);

  const visibleVideos = useMemo(
    () => (fixedLayoutMode ? layoutVideos.filter((video) => !locallyHiddenVideoIds.has(video.id)) : layoutVideos),
    [fixedLayoutMode, layoutVideos, locallyHiddenVideoIds],
  );
  const categorizedVideoCount = videos.filter((video) => isVideoFile(video.ext) && video.organize_category_id != null).length;
  const pendingOrganizeCount = organizePreviewVideos.filter((video) => (
    needsOrganizingVideo(video, organizeCategories, organizeOutputPath)
  )).length;
  const showCategorizedOnlyNotice = activeCollectionId == null
    && sidebarFolderTab === 'source'
    && activePage === 'library'
    && !showFavorited
    && videos.length > 0
    && categorizedVideoCount === videos.length
    && markedVideosInView === 0
    && visibleVideos.length === 0;
  const showMarkedFilesNotice = activeCollectionId == null
    && sidebarFolderTab === 'source'
    && activePage === 'library'
    && !showFavorited
    && selectedFolderIds.length > 0
    && markedVideosInView > 0;
  const currentViewSize = visibleVideos.reduce((total, video) => {
    const size = Number(video.size);
    return total + (Number.isFinite(size) && size > 0 ? size : 0);
  }, 0);
  const visibleFolders = unmountedDrives.length === 0
    ? folders
    : folders.filter((folder) => !isUnmountedPath(folder.path));

  const mergeScopeVolume = selectedMergeVolume(selectedFolderIds, folders);
  const mergeCandidates = useMemo(
    () => visibleVideos.filter((video) => isMergeVideo(video) && mergeVolume(video.path) === mergeScopeVolume),
    [visibleVideos, mergeScopeVolume],
  );
  const mergeEntryVisible = activePage === 'library'
    && activeCollectionId == null
    && sidebarFolderTab === 'source'
    && !showFavorited
    && (mediaType === 'all' || mediaType === 'video');
  const mergeAvailable = mergeEntryVisible && mergeScopeVolume !== null && mergeCandidates.length >= 2;
  const mergeScopeKey = JSON.stringify([selectedFolderIds, mediaType, search, showFavoritedInList, sidebarFolderTab]);

  const batchOrganizeAvailable = activePage === 'library'
    && activeCollectionId == null
    && sidebarFolderTab === 'source'
    && (mediaType === 'all' || mediaType === 'video')
    && !showFavorited
    && visibleVideos.some((video) => isVideoFile(video.ext));
  const batchFavoritesAvailable = activePage === 'library'
    && (showFavorited || activeCollectionId != null)
    && visibleVideos.length > 0;
  const batchActionAvailable = batchOrganizeAvailable || batchFavoritesAvailable;

  return {
    layoutVideos,
    visibleVideos,
    categorizedVideoCount,
    pendingOrganizeCount,
    showCategorizedOnlyNotice,
    showMarkedFilesNotice,
    currentViewSize,
    visibleFolders,
    mergeScopeVolume,
    mergeCandidates,
    mergeEntryVisible,
    mergeAvailable,
    mergeScopeKey,
    batchActionAvailable,
  };
}
