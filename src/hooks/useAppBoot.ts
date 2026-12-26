import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { revealApplication, setBootStage } from '../bootTransition';
import type { MediaNavMode, MediaType } from '../types';
import type { AppPage } from '../components/AppSidebar';

interface UseAppBootOptions {
  activePage: AppPage;
  mediaNavMode: MediaNavMode;
  mediaType: MediaType;
  preferencesLoaded: boolean;
  unmountedDrives: string[];
  folderTreeScopeRef: MutableRefObject<string>;
  setPreferencesLoaded: (loaded: boolean) => void;
  loadSavedPreferences: () => Promise<{ resolvedMediaNavMode: MediaNavMode }>;
  refreshOrganizeCategories: () => Promise<void>;
  refreshAll: (overrideMediaType?: MediaType, overrideNavMode?: MediaNavMode) => Promise<void>;
  loadVideos: () => Promise<void>;
  loadOrganizePreview: () => Promise<void>;
  loadOverview: () => Promise<void>;
  loadLibraryHealth: (silent?: boolean) => Promise<void>;
}

export function useAppBoot({
  activePage,
  mediaNavMode,
  mediaType,
  preferencesLoaded,
  unmountedDrives,
  folderTreeScopeRef,
  setPreferencesLoaded,
  loadSavedPreferences,
  refreshOrganizeCategories,
  refreshAll,
  loadVideos,
  loadOrganizePreview,
  loadOverview,
  loadLibraryHealth,
}: UseAppBootOptions) {
  const [bootContentReady, setBootContentReady] = useState(false);
  const initializationStarted = useRef(false);
  const initialVideosLoadedRef = useRef(false);

  // 冷启动初始化：并行读取偏好 + 首屏数据，完成后再揭示主界面
  useEffect(() => {
    if (initializationStarted.current) return;
    initializationStarted.current = true;
    const splashStartedAt = performance.getEntriesByName('medianest-boot-start')[0]?.startTime ?? performance.now();
    let splashFinished = false;
    const finishSplash = (initializationFailed = false) => {
      if (splashFinished) return;
      splashFinished = true;
      setBootStage('ready', initializationFailed ? '部分内容暂未载入，正在进入主界面' : undefined);
      const minimumSplashDuration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1500;
      const remaining = Math.max(0, minimumSplashDuration - (performance.now() - splashStartedAt));
      window.setTimeout(() => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            void revealApplication().then(() => {
              setPreferencesLoaded(true);
              setBootContentReady(true);
            });
          });
        });
      }, remaining);
    };
    (async () => {
      const { resolvedMediaNavMode } = await loadSavedPreferences();
      folderTreeScopeRef.current = `${resolvedMediaNavMode}:video`;
      setBootContentReady(true);
      setBootStage('library');
      await Promise.allSettled([
        refreshOrganizeCategories(),
        refreshAll('video', resolvedMediaNavMode),
        loadVideos(),
        loadOrganizePreview(),
        loadOverview(),
      ]);
      finishSplash();
    })().catch((error) => {
      console.error('[startup] initialization failed', error);
      finishSplash(true);
    });
  }, []);

  useEffect(() => {
    if (preferencesLoaded && bootContentReady && activePage === 'overview') {
      void loadOverview();
    }
  }, [activePage, bootContentReady, loadOverview, preferencesLoaded, unmountedDrives]);

  useEffect(() => {
    if (preferencesLoaded && bootContentReady && activePage === 'health') {
      void loadLibraryHealth(true);
    }
  }, [activePage, bootContentReady, loadLibraryHealth, preferencesLoaded]);

  useEffect(() => {
    const nextScope = `${mediaNavMode}:${mediaType}`;
    if (!preferencesLoaded || !bootContentReady || folderTreeScopeRef.current === nextScope) return;
    folderTreeScopeRef.current = nextScope;
    void refreshAll();
  }, [bootContentReady, mediaNavMode, mediaType, preferencesLoaded, refreshAll, folderTreeScopeRef]);

  // 过滤条件变化时重新加载（跳过冷启动首次）
  useEffect(() => {
    if (!bootContentReady) return;
    if (!initialVideosLoadedRef.current) {
      initialVideosLoadedRef.current = true;
      return;
    }
    void loadVideos();
  }, [bootContentReady, loadVideos]);
}
