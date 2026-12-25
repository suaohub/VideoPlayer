import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { MediaLibraryHealth, MetadataGenerationProgress, ThumbnailProgress } from '../types';

interface UseLibraryHealthOptions {
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

// 管理健康中心诊断数据、缩略图生成/速度切换与全速编码元数据探测。
export function useLibraryHealth({ notify }: UseLibraryHealthOptions) {
  const [libraryHealth, setLibraryHealth] = useState<MediaLibraryHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthThumbProgress, setHealthThumbProgress] = useState<ThumbnailProgress | null>(null);
  const [generatingHealthThumbnails, setGeneratingHealthThumbnails] = useState(false);
  const [changingHealthThumbnailSpeed, setChangingHealthThumbnailSpeed] = useState(false);
  const thumbnailSpeedChangingRef = useRef(false);
  const [generatingHealthMetadata, setGeneratingHealthMetadata] = useState(false);
  const [metadataProgress, setMetadataProgress] = useState<MetadataGenerationProgress | null>(null);
  const metadataGenerationRef = useRef(false);
  const healthLoadedRef = useRef(false);

  const loadLibraryHealth = useCallback(async (silent = false) => {
    if (!silent || !healthLoadedRef.current) setHealthLoading(true);
    setHealthError(null);
    try {
      const next = await api.getLibraryHealth();
      healthLoadedRef.current = true;
      setLibraryHealth(next);
    } catch (error) {
      console.error('[health] failed to load:', error);
      if (!healthLoadedRef.current) setLibraryHealth(null);
      setHealthError(error instanceof Error ? error.message : String(error));
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const handleGenerateHealthThumbnails = useCallback(async (boost = false) => {
    if (generatingHealthThumbnails) return;
    setGeneratingHealthThumbnails(true);
    try {
      const result = await api.generateThumbnails(boost);
      if (!result.success) {
        setGeneratingHealthThumbnails(false);
        notify('缩略图生成任务启动失败。', 'danger');
      } else {
        setHealthThumbProgress(result.progress);
        const running = result.progress.active > 0 || result.progress.pending > 0;
        setGeneratingHealthThumbnails(running);
        if (boost && running) notify('全速生成已启动，最多同时处理 8 个缩略图任务。', 'info');
      }
    } catch (error) {
      setGeneratingHealthThumbnails(false);
      notify(`缩略图生成失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      await loadLibraryHealth(true);
    }
  }, [generatingHealthThumbnails, loadLibraryHealth, notify]);

  const handleSetHealthThumbnailBoost = useCallback(async (boost: boolean) => {
    if (thumbnailSpeedChangingRef.current) return;
    thumbnailSpeedChangingRef.current = true;
    setChangingHealthThumbnailSpeed(true);
    try {
      const result = await api.setThumbnailGenerationBoost(boost);
      if (!result.success) throw new Error('任务速度切换失败');
      setHealthThumbProgress(result.progress);
      const running = result.progress.active > 0 || result.progress.pending > 0;
      setGeneratingHealthThumbnails(running);
      if (running) notify(boost ? '已切换为全速生成，继续当前队列。' : '已恢复普通速度，正在处理的视频会继续完成。', 'info');
    } catch (error) {
      notify(`切换生成速度失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      thumbnailSpeedChangingRef.current = false;
      setChangingHealthThumbnailSpeed(false);
    }
  }, [notify]);

  useEffect(() => {
    const off = api.onMetadataGenerationProgress((progress) => {
      setMetadataProgress(progress);
      setGeneratingHealthMetadata(!progress.done);
      metadataGenerationRef.current = !progress.done;
      if (progress.done) {
        if (progress.error) notify(`编码信息获取失败：${progress.error}`, 'danger');
        else {
          notify(
            progress.total === 0
              ? '没有需要补充编码信息的视频。'
              : `编码信息获取完成：成功 ${progress.completed} 个，未获取 ${progress.failed} 个。`,
            progress.failed ? 'info' : 'success',
          );
        }
        void loadLibraryHealth(true);
      }
    });
    return () => { off?.(); };
  }, [loadLibraryHealth, notify]);

  const handleGenerateHealthMetadata = useCallback(async () => {
    if (metadataGenerationRef.current) return;
    metadataGenerationRef.current = true;
    setGeneratingHealthMetadata(true);
    setMetadataProgress(null);
    try {
      const result = await api.generateMetadataFullSpeed();
      if (result.total === 0) {
        metadataGenerationRef.current = false;
        setGeneratingHealthMetadata(false);
        setMetadataProgress({ total: 0, completed: 0, failed: 0, active: 0, done: true, paused: false });
      }
    } catch (error) {
      notify(`编码信息获取失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      metadataGenerationRef.current = false;
      setGeneratingHealthMetadata(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!metadataProgress?.done || metadataProgress.failed > 0 || metadataProgress.error) return;
    const timer = window.setTimeout(() => setMetadataProgress((current) => (
      current?.done && current.failed === 0 && !current.error ? null : current
    )), 3000);
    return () => window.clearTimeout(timer);
  }, [metadataProgress?.done, metadataProgress?.failed, metadataProgress?.error, metadataProgress?.total]);

  useEffect(() => {
    if (!healthThumbProgress?.finished || healthThumbProgress.active > 0 || healthThumbProgress.pending > 0 || healthThumbProgress.failed > 0) return;
    const batchId = healthThumbProgress.batchId;
    const timer = window.setTimeout(() => setHealthThumbProgress((current) => (
      current?.batchId === batchId && current.finished && current.active === 0 && current.pending === 0 && current.failed === 0
        ? null
        : current
    )), 3000);
    return () => window.clearTimeout(timer);
  }, [healthThumbProgress?.finished, healthThumbProgress?.batchId, healthThumbProgress?.active, healthThumbProgress?.pending, healthThumbProgress?.failed]);

  return {
    libraryHealth,
    setLibraryHealth,
    healthLoading,
    healthError,
    setHealthError,
    healthThumbProgress,
    setHealthThumbProgress,
    generatingHealthThumbnails,
    setGeneratingHealthThumbnails,
    changingHealthThumbnailSpeed,
    generatingHealthMetadata,
    metadataProgress,
    setMetadataProgress,
    loadLibraryHealth,
    handleGenerateHealthThumbnails,
    handleSetHealthThumbnailBoost,
    handleGenerateHealthMetadata,
  };
}
