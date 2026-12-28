import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { FileVideo, FolderOpen } from 'lucide-react';
import { api } from '../api';
import { isAudioCaptionTaskActive } from '../audioCaptionTasks';
import type { AppChoiceOption, FeedbackTone } from '../components/AppFeedback';
import type { CompressBackgroundStatus } from '../components/VideoCompressView';
import { isAudioFile, isComicExt, isPlayableInBrowser, isTextFile } from '../media';
import type {
  AudioCaptionTask,
  Folder,
  ImportProgress,
  MediaLibraryHealth,
  OperationProgress,
  RecentPlayback,
  SortBy,
  SortDir,
  TrimBackgroundStatus,
  Video,
  VideoFilter,
} from '../types';

interface UseLibraryActionsOptions {
  videos: Video[];
  setVideos: Dispatch<SetStateAction<Video[]>>;
  folders: Folder[];
  setFolders: Dispatch<SetStateAction<Folder[]>>;
  setHiddenFolders: Dispatch<SetStateAction<Folder[]>>;
  setVideoCount: Dispatch<SetStateAction<number>>;
  setFavoritedCount: Dispatch<SetStateAction<number>>;
  setMarkedForDeletionCount: Dispatch<SetStateAction<number>>;
  setMarkedVideosInView: Dispatch<SetStateAction<number>>;
  setLocallyHiddenVideoIds: Dispatch<SetStateAction<Set<number>>>;
  selectedFolderIds: number[];
  setSelectedFolderIds: Dispatch<SetStateAction<number[]>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  sortBy: SortBy;
  sortDir: SortDir;
  showFavorited: boolean;
  setShowFavorited: Dispatch<SetStateAction<boolean>>;
  showFavoritedInList: boolean;
  setShowFavoritedInList: Dispatch<SetStateAction<boolean>>;
  setAudioCaptionFilter: Dispatch<SetStateAction<'all' | 'with' | 'without'>>;
  fixedLayoutMode: boolean;
  importing: boolean;
  setImporting: Dispatch<SetStateAction<boolean>>;
  refreshing: boolean;
  setRefreshing: Dispatch<SetStateAction<boolean>>;
  setImportProgress: Dispatch<SetStateAction<ImportProgress | null>>;
  setOperationProgress: Dispatch<SetStateAction<OperationProgress | null>>;
  playingAudio: Video | null;
  setPlayingAudio: Dispatch<SetStateAction<Video | null>>;
  setAudioMinimized: Dispatch<SetStateAction<boolean>>;
  setAudioPlaylistSnapshot: Dispatch<SetStateAction<Video[]>>;
  setReadingText: Dispatch<SetStateAction<Video | null>>;
  setReadingComic: Dispatch<SetStateAction<Video | null>>;
  setFeedVideos: Dispatch<SetStateAction<Video[] | null>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setOrganizePreviewVideos: Dispatch<SetStateAction<Video[]>>;
  setOrganizePreviewCategoryId: Dispatch<SetStateAction<number | null>>;
  setOverviewRecentPlayback: Dispatch<SetStateAction<RecentPlayback[]>>;
  setOverviewRecentAdded: Dispatch<SetStateAction<Video[]>>;
  setOverviewFavorites: Dispatch<SetStateAction<Video[]>>;
  setOverviewVideoCount: Dispatch<SetStateAction<number>>;
  setOverviewFolderCount: Dispatch<SetStateAction<number>>;
  setOverviewFavoriteCount: Dispatch<SetStateAction<number>>;
  setOverviewFolders: Dispatch<SetStateAction<Folder[]>>;
  overviewRequestId: MutableRefObject<number>;
  setLibraryHealth: Dispatch<SetStateAction<MediaLibraryHealth | null>>;
  setHealthError: Dispatch<SetStateAction<string | null>>;
  compressBackgroundStatus: CompressBackgroundStatus | null;
  liveMergeTaskCount: number;
  trimBackgroundStatus: TrimBackgroundStatus | null;
  audioCaptionTask: AudioCaptionTask | null;
  organizing: boolean;
  refreshAll: () => Promise<void>;
  refreshVisibleData: () => Promise<void>;
  loadAllVideos: () => Promise<void>;
  loadOverview: () => Promise<void>;
  ask: (title: string, message: string, tone?: 'info' | 'warning' | 'danger', confirmLabel?: string) => Promise<boolean>;
  confirmDialog: (options: {
    title: string;
    message: string;
    tone?: FeedbackTone;
    confirmLabel?: string;
    cancelLabel?: string;
    explicitChoice?: boolean;
  }) => Promise<boolean>;
  choose: (title: string, options: AppChoiceOption[], message?: string, variant?: 'import', footer?: string) => Promise<string | null>;
  notify: (message: string, tone?: FeedbackTone) => void;
}

// 封装媒体库的命令式业务操作：导入/刷新、播放分发、缩略图重建、清理缓存/历史、目录管理与收藏/标删。
export function useLibraryActions({
  videos,
  setVideos,
  folders,
  setFolders,
  setHiddenFolders,
  setVideoCount,
  setFavoritedCount,
  setMarkedForDeletionCount,
  setMarkedVideosInView,
  setLocallyHiddenVideoIds,
  selectedFolderIds,
  setSelectedFolderIds,
  search,
  setSearch,
  sortBy,
  sortDir,
  showFavorited,
  setShowFavorited,
  showFavoritedInList,
  setShowFavoritedInList,
  setAudioCaptionFilter,
  fixedLayoutMode,
  importing,
  setImporting,
  refreshing,
  setRefreshing,
  setImportProgress,
  setOperationProgress,
  playingAudio,
  setPlayingAudio,
  setAudioMinimized,
  setAudioPlaylistSnapshot,
  setReadingText,
  setReadingComic,
  setFeedVideos,
  setSettingsOpen,
  setOrganizePreviewVideos,
  setOrganizePreviewCategoryId,
  setOverviewRecentPlayback,
  setOverviewRecentAdded,
  setOverviewFavorites,
  setOverviewVideoCount,
  setOverviewFolderCount,
  setOverviewFavoriteCount,
  setOverviewFolders,
  overviewRequestId,
  setLibraryHealth,
  setHealthError,
  compressBackgroundStatus,
  liveMergeTaskCount,
  trimBackgroundStatus,
  audioCaptionTask,
  organizing,
  refreshAll,
  refreshVisibleData,
  loadAllVideos,
  loadOverview,
  ask,
  confirmDialog,
  choose,
  notify,
}: UseLibraryActionsOptions) {
  const [regeneratingThumbnailIds, setRegeneratingThumbnailIds] = useState<Set<number>>(new Set());

  const handleOpenFeed = useCallback(async () => {
    if (playingAudio) {
      setPlayingAudio(null);
      setAudioMinimized(false);
      await api.stopVideo();
    }
    const filter: VideoFilter = {
      folderIds: selectedFolderIds.length > 0 ? selectedFolderIds : undefined,
      search: search || undefined,
      favorited: showFavorited || undefined,
      hideFavorited: !showFavorited && !showFavoritedInList ? true : undefined,
      markedForDeletion: false,
      mediaType: 'video',
      sortBy,
      sortDir,
    };
    const list = await api.getVideos(filter);
    setFeedVideos(list.filter((video) => isPlayableInBrowser(video.path)));
  }, [
    playingAudio,
    setPlayingAudio,
    setAudioMinimized,
    selectedFolderIds,
    search,
    showFavorited,
    showFavoritedInList,
    sortBy,
    sortDir,
    setFeedVideos,
  ]);

  const handleImport = async () => {
    const importKind = await choose(
      '导入媒体',
      [
        {
          value: 'folders',
          label: '导入文件夹',
          description: '扫描目录及子目录，保留层级结构并支持自动同步',
          badge: '推荐',
          icon: <FolderOpen size={20} strokeWidth={1.85} />,
        },
        {
          value: 'files',
          label: '导入媒体文件',
          description: '手动选取单个或多个本地文件，立即加入媒体库',
          icon: <FileVideo size={20} strokeWidth={1.85} />,
        },
      ],
      '选择导入方式，将本地影音与阅读收藏加入媒体库',
      'import',
      '支持 视频 · 音频 · TXT / EPUB 小说 · CBZ 漫画',
    );
    if (!importKind) return;
    const selection = importKind === 'files'
      ? await api.selectVideoFiles()
      : await api.selectFolders();
    const { canceled, paths } = selection;
    if (canceled || paths.length === 0) return;
    setImporting(true);
    setImportProgress(null);
    try {
      if (importKind === 'files') {
        await api.importVideoFiles(paths);
      } else if (importKind === 'folders') {
        await api.importFolders(paths);
      }
      setSelectedFolderIds([]);
      setSearch('');
      await loadAllVideos();
      await loadOverview();
    } catch (error) {
      console.error('[import] failed', error);
      notify(`导入失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleRegenerateThumbnail = async (videoId: number) => {
    if (regeneratingThumbnailIds.has(videoId)) return;
    setRegeneratingThumbnailIds((prev) => new Set(prev).add(videoId));
    try {
      const result = await api.regenerateThumbnail(videoId);
      if (!result.success) {
        notify(`缩略图生成失败：${result.error ?? '未知错误'}`, 'danger');
      }
    } catch (error) {
      console.error('[thumbnail] regenerate failed', error);
      notify(`缩略图生成失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setRegeneratingThumbnailIds((prev) => {
        const next = new Set(prev);
        next.delete(videoId);
        return next;
      });
    }
  };

  const handleClose = async () => {
    const runningTasks: string[] = [];
    if (compressBackgroundStatus?.running) runningTasks.push('视频高画质压缩');
    if (liveMergeTaskCount > 0) runningTasks.push('视频合并');
    if (trimBackgroundStatus?.kind === 'trimming') runningTasks.push('片头片尾批量裁剪');
    if (audioCaptionTask && isAudioCaptionTaskActive(audioCaptionTask)) runningTasks.push('音频转文字识别');
    if (organizing) runningTasks.push('文件夹整理');

    if (runningTasks.length > 0) {
      const confirmed = await confirmDialog({
        title: '仍有后台任务正在进行',
        message: `当前正在运行：${runningTasks.join('、')}。\n现在关闭应用会中止未完成的任务，是否确定退出？`,
        tone: 'warning',
        confirmLabel: '强制退出',
        cancelLabel: '继续后台运行',
      });
      if (!confirmed) return;
      await api.closeWindow(true);
      return;
    }
    await api.closeWindow();
  };

  const clearFilter = () => {
    setSelectedFolderIds([]);
    setSearch('');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setAudioCaptionFilter('all');
    setOrganizePreviewCategoryId(null);
  };

  const handleRefreshImportedFolders = async () => {
    if (refreshing || importing) return;
    setRefreshing(true);
    setImporting(true);
    setImportProgress(null);
    try {
      const result = await api.refreshImportedFolders();
      if (!result.success) {
        notify(`刷新失败：${result.error ?? '未知错误'}`, 'danger');
        return;
      }
      await refreshVisibleData();
      await loadOverview();
      const missingRoots = result.missingRoots ?? [];
      const details = [
        `发现新增 ${result.newFiles ?? 0} 个文件`,
        `清理 ${result.deletedFiles ?? 0} 个文件记录`,
        missingRoots.length > 0
          ? `未找到导入目录：${missingRoots.slice(0, 2).join('、')}${missingRoots.length > 2 ? ' 等' : ''}`
          : '',
      ].filter(Boolean).join('，');
      notify(`刷新完成：${details}。`, 'success');
    } catch (error) {
      console.error('[refresh] failed', error);
      notify(`刷新失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setRefreshing(false);
      setImporting(false);
      setImportProgress(null);
    }
  };

  const shuffleVideos = () => {
    setVideos((prev) => {
      const arr = [...prev];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    });
  };

  const handlePlay = async (video: Video, playlist?: Video[]) => {
    if (isComicExt(video.ext)) {
      setReadingComic(video);
      return;
    }
    if (isTextFile(video.path)) {
      setReadingText(video);
      return;
    }
    if (isAudioFile(video.path)) {
      if (playingAudio && playingAudio.path === video.path) {
        setAudioMinimized(false);
        return;
      }
      const nextPlaylist = (playlist ?? videos).filter((item) => (
        isAudioFile(item.path) && item.marked_for_deletion !== 1
      ));
      setAudioPlaylistSnapshot(nextPlaylist.length > 0 ? nextPlaylist : [video]);
      setPlayingAudio(video);
      setAudioMinimized(false);
      void loadOverview();
      return;
    }
    if (playingAudio) {
      setPlayingAudio(null);
      setAudioMinimized(false);
      await api.stopVideo();
      await new Promise((resolve) => window.setTimeout(resolve, 40));
    }
    const filteredPlaylist = (playlist ?? videos).filter((item) => (
      !isAudioFile(item.path)
      && !isTextFile(item.path)
      && !isComicExt(item.ext)
      && item.marked_for_deletion !== 1
    ));
    const playlistVideos = filteredPlaylist.some((item) => item.path === video.path)
      ? filteredPlaylist
      : [video, ...filteredPlaylist];
    const result = await api.playVideo(video.path, {
      alertOnError: false,
      playlistPaths: playlistVideos.map((item) => item.path),
    });
    if (!result.success && result.error) {
      notify(`播放失败：${result.error}`, 'danger');
      return;
    }
    void loadOverview();
  };

  const handleClearPlaybackHistory = async () => {
    if (!await ask('清除全部播放记录？', '将清除最近播放、视频和音频断点，以及小说和漫画阅读进度。媒体文件、收藏和分类会保留。正在播放或阅读的内容，之后继续使用时会产生新记录。', 'warning', '清除播放记录')) return;
    try {
      const result = await api.clearPlaybackHistory();
      if (!result.success) throw new Error(result.error ?? '未知错误');
      overviewRequestId.current += 1;
      setOverviewRecentPlayback([]);
      notify(`已清除 ${result.deletedCount ?? 0} 条播放记录。`, 'success');
    } catch (error) {
      notify(`清除播放记录失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    }
  };

  const handleClearCache = async () => {
    if (!await ask('清除所有数据？', '这将删除所有视频记录、目录、标签和缩略图文件。主题与界面设置不受影响，视频文件本身不会被删除。', 'danger', '清除数据')) return;
    await api.stopVideo();
    const result = await api.clearCache();
    if (result.success) {
      setVideos([]);
      setOrganizePreviewVideos([]);
      setFolders([]);
      setHiddenFolders([]);
      setVideoCount(0);
      setFavoritedCount(0);
      setMarkedForDeletionCount(0);
      setSelectedFolderIds([]);
      setSearch('');
      setOverviewRecentPlayback([]);
      setOverviewRecentAdded([]);
      setOverviewFavorites([]);
      setOverviewVideoCount(0);
      setOverviewFolderCount(0);
      setOverviewFavoriteCount(0);
      setOverviewFolders([]);
      setLibraryHealth(null);
      setHealthError(null);
      setSettingsOpen(false);
      notify('已清除所有数据，重新导入视频即可恢复。', 'success');
    } else {
      notify(`清除失败：${result.error}`, 'danger');
    }
  };

  const handleDeleteFolder = async (folder: Folder) => {
    if (!await ask(
      `删除目录「${folder.name}」？`,
      '这将删除该目录及其所有子目录下的文件导入记录、缩略图缓存和相关标签关联。磁盘上的文件本身不会被删除，重新导入即可恢复。',
    )) return;
    const result = await api.deleteFolder(folder.id);
    if (result.success) {
      setSelectedFolderIds((prev) => prev.filter((id) => id !== folder.id));
      await refreshVisibleData();
      await loadOverview();
      notify(`已删除目录「${folder.name}」：清理了 ${result.videoCount ?? 0} 条文件记录、${result.thumbCount ?? 0} 张缩略图。`, 'success');
    } else {
      notify(`删除失败：${result.error}`, 'danger');
    }
  };

  const handleOpenFolder = async (folder: Folder) => {
    const result = await api.openFolderDirectory(folder.path);
    if (result.success) return;
    if (!result.missing) {
      notify(`打开目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    const shouldDelete = await ask(
      `目录「${folder.name}」不存在，是否删除目录记录？`,
      '磁盘上的目录当前无法访问，可能已被移动、删除或所在磁盘未连接。删除后只会清理媒体库记录，不会删除其他文件。',
      'warning',
      '删除记录',
    );
    if (!shouldDelete) return;
    const deleted = await api.deleteFolder(folder.id);
    if (!deleted.success) {
      notify(`删除目录记录失败：${deleted.error ?? '未知错误'}`, 'danger');
      return;
    }
    setSelectedFolderIds((prev) => prev.filter((id) => id !== folder.id));
    await refreshVisibleData();
    await loadOverview();
    notify(`已删除目录「${folder.name}」的媒体库记录。`, 'success');
  };

  const handleToggleFolderLocked = async (folder: Folder) => {
    const locked = folder.locked !== 1;
    const result = await api.setFolderLocked(folder.id, locked);
    if (!result.success) {
      notify(`${locked ? '锁定' : '解锁'}目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshAll();
    notify(locked ? `目录「${folder.name}」已锁定。` : `目录「${folder.name}」已解锁。`, 'success');
  };

  const handleHideFolder = async (folder: Folder) => {
    if (!await ask(
      `隐藏目录「${folder.name}」？`,
      '该目录及所有子目录中的文件将不再出现在目录树、文件列表和统计中。硬盘文件、导入记录、收藏、分类和缩略图都会保留，可在设置中恢复显示。',
    )) return;
    const result = await api.setFolderHidden(folder.id, true);
    if (!result.success) {
      notify(`隐藏目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    const hiddenPath = folder.path.replace(/[\\/]+$/, '').toLowerCase();
    setSelectedFolderIds((prev) => prev.filter((id) => {
      const selected = folders.find((item) => item.id === id);
      if (!selected) return false;
      const selectedPath = selected.path.replace(/[\\/]+$/, '').toLowerCase();
      return selectedPath !== hiddenPath
        && !selectedPath.startsWith(`${hiddenPath}\\`)
        && !selectedPath.startsWith(`${hiddenPath}/`);
    }));
    await refreshVisibleData();
    await loadOverview();
  };

  const handleRestoreHiddenFolder = async (folder: Folder) => {
    const result = await api.setFolderHidden(folder.id, false);
    if (!result.success) {
      notify(`恢复目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshVisibleData();
    await loadOverview();
  };

  const handleDeleteFoldersFromDisk = async (folderIds: number[]) => {
    const ids = Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))));
    if (ids.length === 0) return;
    const selectedFolders = folders.filter((folder) => ids.includes(folder.id));
    const names = selectedFolders.map((folder) => `「${folder.name}」`).join('、');
    const scope = ids.length === 1
      ? `目录 ${names} 及其所有子目录`
      : `选中的 ${ids.length} 个目录及其所有子目录`;
    if (!await ask(
      `永久删除${scope}？`,
      '将永久删除所选目录本身及全部内容，包括视频、文档、图片、隐藏文件和子目录。只有确认磁盘目录已不存在，才清理媒体库记录。已删除的数据无法恢复，请确认重要文件已经备份。',
      'danger',
    )) return;

    const result = await api.deleteFoldersFromDisk(ids);
    setOperationProgress(null);
    const failedIds = new Set(result.failedFolderIds ?? []);
    setSelectedFolderIds((prev) => prev.filter((id) => failedIds.has(id)));
    await refreshVisibleData();
    await loadOverview();

    if (result.error) {
      notify(`永久删除失败：${result.error}`, 'danger');
      return;
    }
    if (result.errors && result.errors.length > 0) {
      notify(
        `已删除 ${result.deletedFolderCount ?? 0} 个目录，清理 ${result.videoCount ?? 0} 条文件记录。\n\n`
        + `${result.errors.join('\n')}`,
        'warning',
      );
      return;
    }
    notify(
      `已永久删除 ${result.deletedFolderCount ?? 0} 个目录，`
      + `清理 ${result.videoCount ?? 0} 条文件记录、${result.thumbCount ?? 0} 张缩略图。`,
      'success',
    );
  };

  const handleDeleteUnfavoritedVideos = async (folder: Folder) => {
    if (!await ask(
      `删除目录「${folder.name}」及其子目录中的未收藏文件？`,
      '这会从磁盘永久删除未收藏文件，并清理对应的库记录和缩略图。已收藏文件不会被删除，此操作无法撤销。',
      'danger',
    )) return;

    const result = await api.deleteUnfavoritedVideosInFolder(folder.id);
    setOperationProgress(null);
    if (!result.success) {
      notify(`删除未收藏文件失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    if ((result.totalCount ?? 0) === 0) {
      notify(`目录「${folder.name}」及其子目录中没有可删除的未收藏文件。`, 'info');
      return;
    }
    const detail = result.errors && result.errors.length > 0
      ? `\n\n有 ${result.errors.length} 个文件删除失败，仍保留在列表中。`
      : '';
    notify(`已从磁盘删除 ${result.deletedCount ?? 0}/${result.totalCount ?? 0} 个未收藏文件。${detail}`, result.errors?.length ? 'warning' : 'success');
    await refreshVisibleData();
    await loadOverview();
  };

  const handleToggleFavorite = async (videoId: number) => {
    const result = await api.toggleFavorite(videoId);
    if (result.success) {
      const favorited = result.favorited === true;
      const shouldRemoveFromList =
        (showFavorited && !favorited) ||
        (!showFavorited && !showFavoritedInList && favorited);
      setVideos((prev) => {
        if (shouldRemoveFromList) return prev.filter((video) => video.id !== videoId);
        return prev.map((video) => (video.id === videoId ? { ...video, favorited: favorited ? 1 : 0 } : video));
      });
      setFavoritedCount((prev) => (favorited ? prev + 1 : Math.max(0, prev - 1)));
      await loadOverview();
    }
  };

  const handleBatchUnfavorite = async (videoIds: number[]): Promise<boolean> => {
    if (videoIds.length === 0) return false;
    if (!await ask('移出收藏夹？', `确认将 ${videoIds.length} 个文件移出收藏夹？`)) return false;
    const result = await api.batchUnfavorite(videoIds);
    if (result.success) {
      setVideos((prev) => prev.map((video) => (videoIds.includes(video.id) ? { ...video, favorited: 0 } : video)));
      setFavoritedCount((prev) => prev - videoIds.length);
      if (showFavorited) {
        setVideos((prev) => prev.filter((video) => !videoIds.includes(video.id)));
      }
      await loadOverview();
      return true;
    }
    notify(`批量取消收藏失败：${result.error}`, 'danger');
    return false;
  };

  const handleMarkForDeletion = async (videoId: number) => {
    const result = await api.toggleMarkedForDeletion(videoId);
    if (result.success) {
      setVideos((prev) => prev.map((video) => (video.id === videoId ? { ...video, marked_for_deletion: result.marked ? 1 : 0 } : video)));
      setMarkedForDeletionCount((prev) => (result.marked ? prev + 1 : prev - 1));
      setMarkedVideosInView(result.marked ? 1 : 0);
      if (fixedLayoutMode) {
        setLocallyHiddenVideoIds((prev) => {
          const next = new Set(prev);
          if (result.marked) next.add(videoId);
          else next.delete(videoId);
          return next;
        });
      } else if (result.marked) {
        setVideos((prev) => prev.filter((video) => video.id !== videoId));
      }
      await loadOverview();
    }
  };

  return {
    regeneratingThumbnailIds,
    handleOpenFeed,
    handleImport,
    handleRegenerateThumbnail,
    handleClose,
    clearFilter,
    handleRefreshImportedFolders,
    shuffleVideos,
    handlePlay,
    handleClearPlaybackHistory,
    handleClearCache,
    handleDeleteFolder,
    handleOpenFolder,
    handleToggleFolderLocked,
    handleHideFolder,
    handleRestoreHiddenFolder,
    handleDeleteFoldersFromDisk,
    handleDeleteUnfavoritedVideos,
    handleToggleFavorite,
    handleBatchUnfavorite,
    handleMarkForDeletion,
  };
}
