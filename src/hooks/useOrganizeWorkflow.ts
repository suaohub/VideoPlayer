import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import { isVideoFile } from '../media';
import { needsOrganizingVideo } from '../organizePaths';
import type { ImportProgress, OperationProgress, OrganizeCategory, Video } from '../types';

interface UseOrganizeWorkflowOptions {
  videos: Video[];
  setVideos: Dispatch<SetStateAction<Video[]>>;
  organizeOutputPath: string | null;
  setSelectedFolderIds: Dispatch<SetStateAction<number[]>>;
  setSidebarFolderTab: Dispatch<SetStateAction<'source' | 'preview'>>;
  setStampCategoryId: Dispatch<SetStateAction<number | null>>;
  setOperationProgress: Dispatch<SetStateAction<OperationProgress | null>>;
  setImportProgress: Dispatch<SetStateAction<ImportProgress | null>>;
  loadVideos: () => Promise<void>;
  refreshAll: () => Promise<void>;
  loadOverview: () => Promise<void>;
  ask: (title: string, message: string, tone?: 'info' | 'warning' | 'danger', confirmLabel?: string) => Promise<boolean>;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

// 管理视频整理分类的增删改排、整理预览加载以及执行整理归档流程。
export function useOrganizeWorkflow({
  videos,
  setVideos,
  organizeOutputPath,
  setSelectedFolderIds,
  setSidebarFolderTab,
  setStampCategoryId,
  setOperationProgress,
  setImportProgress,
  loadVideos,
  refreshAll,
  loadOverview,
  ask,
  notify,
}: UseOrganizeWorkflowOptions) {
  const [organizeCategories, setOrganizeCategories] = useState<OrganizeCategory[]>([]);
  const [organizePreviewVideos, setOrganizePreviewVideos] = useState<Video[]>([]);
  const [organizePreviewLoading, setOrganizePreviewLoading] = useState(false);
  const [organizePreviewCategoryId, setOrganizePreviewCategoryId] = useState<number | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const organizePreviewLoadedRef = useRef(false);
  const organizePreviewRequestIdRef = useRef(0);

  // 仅首次冷加载展示 loading，后续快速分类/盖章时静默原地更新，避免侧栏整理树闪空与顶栏按钮宽度抖动。
  const loadOrganizePreview = useCallback(async () => {
    const requestId = ++organizePreviewRequestIdRef.current;
    if (!organizePreviewLoadedRef.current) setOrganizePreviewLoading(true);
    try {
      const list = await api.getVideos({
        mediaType: 'video',
        sortBy: 'name',
        sortDir: 'asc',
      });
      if (requestId !== organizePreviewRequestIdRef.current) return;
      organizePreviewLoadedRef.current = true;
      setOrganizePreviewVideos(list.filter((video) => video.organize_category_id != null));
    } finally {
      if (requestId === organizePreviewRequestIdRef.current) {
        setOrganizePreviewLoading(false);
      }
    }
  }, []);

  const refreshOrganizeCategories = useCallback(async () => {
    setOrganizeCategories(await api.getOrganizeCategories());
  }, []);

  const handleSetOrganizeCategory = useCallback(async (videoId: number, categoryId: number | null): Promise<boolean> => {
    const currentVideo = videos.find((item) => item.id === videoId)
      ?? organizePreviewVideos.find((item) => item.id === videoId);
    if (categoryId != null && (!currentVideo || !isVideoFile(currentVideo.ext))) return false;
    const result = await api.setVideoOrganizeCategory(videoId, categoryId);
    if (!result.success) {
      notify(`设置整理分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    setVideos((prev) => prev.map((video) => (
      video.id === videoId ? { ...video, organize_category_id: categoryId } : video
    )));
    setOrganizePreviewVideos((prev) => {
      if (categoryId == null) return prev.filter((video) => video.id !== videoId);
      const updated = currentVideo ? { ...currentVideo, organize_category_id: categoryId } : null;
      if (!updated) return prev;
      const exists = prev.some((video) => video.id === videoId);
      return exists ? prev.map((video) => (video.id === videoId ? updated : video)) : [...prev, updated];
    });
    setOrganizeCategories((prev) => prev.map((category) => {
      if (!currentVideo) return category;
      if (currentVideo.organize_category_id === category.id && categoryId !== category.id) {
        return { ...category, count: Math.max(0, (category.count ?? 0) - 1) };
      }
      if (currentVideo.organize_category_id !== category.id && categoryId === category.id) {
        return { ...category, count: (category.count ?? 0) + 1 };
      }
      return category;
    }));
    if (categoryId == null) await loadVideos();
    await loadOrganizePreview();
    return true;
  }, [videos, organizePreviewVideos, notify, setVideos, loadVideos, loadOrganizePreview]);

  const handleBatchSetOrganizeCategory = useCallback(async (videoIds: number[], categoryId: number | null): Promise<boolean> => {
    const videoIdsInView = new Set(
      [...videos, ...organizePreviewVideos].filter((video) => isVideoFile(video.ext)).map((video) => video.id),
    );
    const ids = Array.from(new Set(videoIds.filter((id) => (
      Number.isInteger(id) && (categoryId == null || videoIdsInView.has(id))
    ))));
    if (ids.length === 0) return false;
    const result = await api.batchSetVideoOrganizeCategory(ids, categoryId);
    if (!result.success) {
      notify(`批量设置整理分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    setVideos((prev) => prev.map((video) => (
      ids.includes(video.id) ? { ...video, organize_category_id: categoryId } : video
    )));
    setOrganizePreviewVideos((prev) => {
      const sourceById = new Map(
        [...videos, ...organizePreviewVideos]
          .filter((video) => ids.includes(video.id))
          .map((video) => [video.id, video]),
      );
      if (categoryId == null) return prev.filter((video) => !ids.includes(video.id));
      const updatedById = new Map(
        ids
          .map((id) => sourceById.get(id))
          .filter((video): video is Video => Boolean(video))
          .map((video) => [video.id, { ...video, organize_category_id: categoryId }]),
      );
      return prev.filter((video) => !ids.includes(video.id)).concat(Array.from(updatedById.values()));
    });
    await refreshOrganizeCategories();
    if (categoryId == null) await loadVideos();
    await loadOrganizePreview();
    return true;
  }, [videos, organizePreviewVideos, notify, setVideos, refreshOrganizeCategories, loadVideos, loadOrganizePreview]);

  const handleCreateOrganizeCategory = useCallback(async (name: string): Promise<OrganizeCategory | boolean> => {
    const result = await api.createOrganizeCategory(name);
    if (!result.success) {
      notify(`新建分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    await refreshOrganizeCategories();
    return result.category ?? true;
  }, [notify, refreshOrganizeCategories]);

  const handleDeleteOrganizeCategory = useCallback(async (categoryId: number) => {
    const result = await api.deleteOrganizeCategory(categoryId);
    if (!result.success) {
      notify(`删除分类失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    setVideos((prev) => prev.map((video) => (
      video.organize_category_id === categoryId ? { ...video, organize_category_id: null } : video
    )));
    setOrganizePreviewVideos((prev) => prev.filter((video) => video.organize_category_id !== categoryId));
    setOrganizePreviewCategoryId((prev) => (prev === categoryId ? null : prev));
    setStampCategoryId((prev) => (prev === categoryId ? null : prev));
    await refreshOrganizeCategories();
  }, [notify, setVideos, setStampCategoryId, refreshOrganizeCategories]);

  const handleBatchDeleteOrganizeCategories = useCallback(async (categoryIds: number[]): Promise<boolean> => {
    const ids = Array.from(new Set(categoryIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (ids.length === 0) return false;
    const result = await api.batchDeleteOrganizeCategories(ids);
    if (!result.success) {
      notify(`批量删除分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    const idSet = new Set(ids);
    setVideos((prev) => prev.map((video) => (
      video.organize_category_id != null && idSet.has(video.organize_category_id)
        ? { ...video, organize_category_id: null }
        : video
    )));
    setOrganizePreviewVideos((prev) => prev.filter((video) => (
      video.organize_category_id != null && !idSet.has(video.organize_category_id)
    )));
    setOrganizePreviewCategoryId((prev) => (prev != null && idSet.has(prev) ? null : prev));
    setStampCategoryId((prev) => (prev != null && idSet.has(prev) ? null : prev));
    await refreshOrganizeCategories();
    notify(`已删除 ${result.deletedCount ?? ids.length} 个分类标签。`, 'success');
    return true;
  }, [notify, setVideos, setStampCategoryId, refreshOrganizeCategories]);

  const handleToggleOrganizeCategory = useCallback(async (categoryId: number, enabled: boolean) => {
    const result = await api.setOrganizeCategoryEnabled(categoryId, enabled);
    if (!result.success) {
      notify(`${enabled ? '启用' : '停用'}分类失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshOrganizeCategories();
  }, [notify, refreshOrganizeCategories]);

  const handleReorderOrganizeCategories = useCallback(async (categoryIds: number[]) => {
    const result = await api.reorderOrganizeCategories(categoryIds);
    if (!result.success) {
      notify(`分类排序失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshOrganizeCategories();
  }, [notify, refreshOrganizeCategories]);

  const handleOrganizeFolder = useCallback(async () => {
    const pendingCount = organizePreviewVideos.filter((video) => (
      needsOrganizingVideo(video, organizeCategories, organizeOutputPath)
    )).length;
    if (pendingCount === 0) {
      notify('当前没有需要整理的视频。', 'info');
      return;
    }
    if (!await ask(
      `整理 ${pendingCount} 个待处理视频？`,
      `程序会按分类创建子文件夹并移动这 ${pendingCount} 个视频；同名目标文件会直接覆盖，跨盘文件会按盘符分开整理，未分类视频不会移动。`,
      'warning',
    )) return;

    setOrganizing(true);
    try {
      let result = await api.organizeFolders([], organizeOutputPath ?? undefined);
      if (result.requiresConfirmation && result.existingDestinations?.length) {
        const destinationList = result.existingDestinations.join('\n');
        const shouldContinue = await ask(
          '发现整理目录已存在',
          `${destinationList}\n\n是否继续整理到该目录？`,
          'warning',
        );
        if (!shouldContinue) return;
        result = await api.organizeFolders([], organizeOutputPath ?? undefined, true);
      }
      setOperationProgress(null);
      if (!result.success) {
        notify(`整理失败：${result.error ?? '未知错误'}`, 'danger');
        return;
      }
      setSelectedFolderIds([]);
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      await refreshAll();
      await loadVideos();
      await loadOrganizePreview();
      await loadOverview();
      await refreshOrganizeCategories();
      const detail = result.errors?.length ? `\n\n${result.errors.length} 个文件未能移动。` : '';
      const importDetail = result.importedFolders
        ? `\n已自动导入 ${result.importedFolders} 个整理目录，发现 ${result.importedFiles ?? 0} 个新文件。`
        : '';
      const missingDetail = result.missingFolders?.length
        ? `\n有 ${result.missingFolders.length} 个整理目录未找到。`
        : '';
      const crossDriveDetail = result.crossDriveFallbackCount
        ? `\n跨盘文件 ${result.crossDriveFallbackCount} 个已按原盘符整理，避免跨盘复制。`
        : '';
      const destinationDetail = result.destinations?.length
        ? `\n整理位置：\n${result.destinations.map((destination) => `• ${destination.path}（${destination.movedCount} 个）`).join('\n')}`
        : '';
      const overwriteDetail = result.overwrittenCount ? `\n已覆盖同名文件 ${result.overwrittenCount} 个。` : '';
      const deletedSourceFoldersDetail = result.deletedSourceFolders
        ? `\n已删除 ${result.deletedSourceFolders} 个空源文件夹。`
        : '';
      notify(
        `整理完成：移动 ${result.movedCount ?? 0} 个，跳过 ${result.skippedCount ?? 0} 个。`
        + `${importDetail}${missingDetail}${crossDriveDetail}${destinationDetail}${overwriteDetail}${deletedSourceFoldersDetail}${detail}`,
        result.errors?.length ? 'warning' : 'success',
      );
    } finally {
      setOrganizing(false);
      setImportProgress(null);
    }
  }, [
    organizePreviewVideos,
    organizeCategories,
    organizeOutputPath,
    notify,
    ask,
    setOperationProgress,
    setSelectedFolderIds,
    setSidebarFolderTab,
    refreshAll,
    loadVideos,
    loadOrganizePreview,
    loadOverview,
    refreshOrganizeCategories,
    setImportProgress,
  ]);

  return {
    organizeCategories,
    organizePreviewVideos,
    setOrganizePreviewVideos,
    organizePreviewLoading,
    organizePreviewCategoryId,
    setOrganizePreviewCategoryId,
    organizing,
    loadOrganizePreview,
    refreshOrganizeCategories,
    handleSetOrganizeCategory,
    handleBatchSetOrganizeCategory,
    handleCreateOrganizeCategory,
    handleDeleteOrganizeCategory,
    handleBatchDeleteOrganizeCategories,
    handleToggleOrganizeCategory,
    handleReorderOrganizeCategories,
    handleOrganizeFolder,
  };
}
