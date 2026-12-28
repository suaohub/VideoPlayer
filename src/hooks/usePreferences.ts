import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '../api';
import { clampSidebarWidth, SIDEBAR_MIN_WIDTH } from '../layout';
import { readThemePalette, themeHasBackdropArt, type ThemePalette } from '../themePalettes';
import type { FolderSortBy, LibraryViewMode, MediaNavMode, SortBy, SortDir, Theme } from '../types';

// 卡片大小（列宽 px）范围，滑块与滚轮缩放共用
export const CARD_MIN = 120;
export const CARD_MAX = 420;
export const DEFAULT_THEME_BACKDROP_OPACITY = 78;
export const DEFAULT_THEME_BACKDROP_BLUR = 0;

export type TransparencyAreas = {
  toolbar: boolean;
  sidebar: boolean;
  content: boolean;
  overview: boolean;
};

export const DEFAULT_TRANSPARENCY_AREAS: TransparencyAreas = {
  toolbar: true,
  sidebar: true,
  content: true,
  overview: true,
};

interface UsePreferencesOptions {
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
  onChristmasActivated?: () => void;
}

// 统一管理所有持久化的用户偏好（主题、壁纸、视图模式、排序、侧栏宽度、透明度、整理输出目录）。
export function usePreferences({ notify, onChristmasActivated }: UsePreferencesOptions) {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === 'day' ? 'day' : 'night'));
  const [themePalette, setThemePalette] = useState<ThemePalette>(() => readThemePalette(document.documentElement.dataset.palette));
  const [cardSize, setCardSize] = useState(220);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_MIN_WIDTH);
  const [sortBy, setSortBy] = useState<SortBy>('added');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [folderSortBy, setFolderSortBy] = useState<FolderSortBy>('name');
  const [folderSortDir, setFolderSortDir] = useState<SortDir>('asc');
  const [mediaNavMode, setMediaNavMode] = useState<MediaNavMode>('toolbar');
  const [categoryTooltipEnabled, setCategoryTooltipEnabled] = useState(true);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true);
  const [fixedLayoutMode, setFixedLayoutMode] = useState(false);

  const [wallpaperPath, setWallpaperPath] = useState<string | null>(null);
  const [wallpaperUrl, setWallpaperUrl] = useState<string | null>(null);
  const [wallpaperOpacity, setWallpaperOpacity] = useState(32);
  const [themeBackdropOpacity, setThemeBackdropOpacity] = useState(DEFAULT_THEME_BACKDROP_OPACITY);
  const [themeBackdropBlur, setThemeBackdropBlur] = useState(DEFAULT_THEME_BACKDROP_BLUR);
  const [settingsBackdropBlur, setSettingsBackdropBlur] = useState(14);
  const [transparencyAreas, setTransparencyAreas] = useState<TransparencyAreas>(DEFAULT_TRANSPARENCY_AREAS);
  const [organizeOutputPath, setOrganizeOutputPath] = useState<string | null>(null);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);

  const runThemeTransition = useCallback((apply: () => void) => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const viewTransition = (document as Document & {
      startViewTransition?: (callback: () => void) => unknown;
    }).startViewTransition;
    if (viewTransition && !reducedMotion) {
      viewTransition.call(document, () => {
        flushSync(apply);
      });
      return;
    }
    if (reducedMotion) {
      apply();
      return;
    }
    document.documentElement.classList.add('theme-transitioning');
    apply();
    window.setTimeout(() => document.documentElement.classList.remove('theme-transitioning'), 320);
  }, []);

  const changeTheme = useCallback((nextTheme: Theme) => {
    if (nextTheme === theme) return;
    runThemeTransition(() => {
      document.documentElement.setAttribute('data-theme', nextTheme);
      setTheme(nextTheme);
    });
  }, [theme, runThemeTransition]);

  const changeThemePalette = useCallback((nextPalette: ThemePalette) => {
    if (nextPalette === themePalette) return;
    runThemeTransition(() => {
      document.documentElement.dataset.palette = nextPalette;
      setThemePalette(nextPalette);
    });
    if (nextPalette === 'christmas') {
      onChristmasActivated?.();
    }
  }, [themePalette, runThemeTransition, onChristmasActivated]);

  // DOM 同步与持久化副作用
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    if (preferencesLoaded) void api.setSetting('theme', theme);
  }, [theme, preferencesLoaded]);

  useEffect(() => {
    document.documentElement.dataset.palette = themePalette;
    if (preferencesLoaded) void api.setSetting('themePalette', themePalette);
  }, [themePalette, preferencesLoaded]);

  useEffect(() => {
    const root = document.documentElement;
    if (themeHasBackdropArt(themePalette)) {
      const normalizedOpacity = Math.min(1, Math.max(0, themeBackdropOpacity / 100));
      const clampedBlur = Math.min(16, Math.max(0, themeBackdropBlur));
      root.style.setProperty('--theme-backdrop-opacity', normalizedOpacity.toFixed(2));
      root.style.setProperty('--theme-backdrop-filter', clampedBlur > 0 ? `blur(${clampedBlur}px)` : 'none');
      root.style.setProperty('--theme-backdrop-transform', clampedBlur > 0 ? `scale(${(1 + clampedBlur * 0.004).toFixed(3)})` : 'none');
    } else {
      root.style.removeProperty('--theme-backdrop-opacity');
      root.style.removeProperty('--theme-backdrop-filter');
      root.style.removeProperty('--theme-backdrop-transform');
    }
  }, [themePalette, themeBackdropOpacity, themeBackdropBlur]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('themeBackdropOpacity', String(themeBackdropOpacity));
  }, [themeBackdropOpacity, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('themeBackdropBlur', String(themeBackdropBlur));
  }, [themeBackdropBlur, preferencesLoaded]);

  useEffect(() => {
    api.setSetting('cardSize', String(cardSize));
  }, [cardSize]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('sortBy', sortBy);
  }, [sortBy, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('sortDir', sortDir);
  }, [sortDir, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('libraryViewMode', viewMode);
  }, [viewMode, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('folderSortBy', folderSortBy);
  }, [folderSortBy, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('folderSortDir', folderSortDir);
  }, [folderSortDir, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('wallpaperOpacity', String(wallpaperOpacity));
  }, [wallpaperOpacity, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('settingsBackdropBlur', String(settingsBackdropBlur));
  }, [settingsBackdropBlur, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('transparencyAreas', JSON.stringify(transparencyAreas));
  }, [transparencyAreas, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) void api.setSetting('mediaNavMode', mediaNavMode);
  }, [mediaNavMode, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('listFixedMode', fixedLayoutMode ? '1' : '0');
  }, [fixedLayoutMode, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) void api.setSetting('categoryTooltipEnabled', categoryTooltipEnabled ? '1' : '0');
  }, [categoryTooltipEnabled, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) void api.setSetting('hoverPreviewEnabled', hoverPreviewEnabled ? '1' : '0');
  }, [hoverPreviewEnabled, preferencesLoaded]);

  // 并行加载所有偏好，在单次 React tick 内批量提交，避免开屏阶段重复重渲染。
  const loadSavedPreferences = useCallback(async (): Promise<{ resolvedMediaNavMode: MediaNavMode }> => {
    const [
      savedTheme,
      savedPalette,
      savedSize,
      savedSidebarWidth,
      savedCategoryTooltip,
      savedHoverPreview,
      savedSortBy,
      savedSortDir,
      savedViewMode,
      savedFolderSortBy,
      savedFolderSortDir,
      savedOpacity,
      savedThemeBackdropOpacity,
      savedThemeBackdropBlur,
      savedSettingsBackdropBlur,
      savedTransparencyAreas,
      savedFixedLayoutMode,
      savedWallpaperPath,
      savedOrganizeOutputPath,
      savedMediaNavMode,
    ] = await Promise.all([
      api.getSetting('theme'),
      api.getSetting('themePalette'),
      api.getSetting('cardSize'),
      api.getSetting('sidebarWidth'),
      api.getSetting('categoryTooltipEnabled'),
      api.getSetting('hoverPreviewEnabled'),
      api.getSetting('sortBy'),
      api.getSetting('sortDir'),
      api.getSetting('libraryViewMode'),
      api.getSetting('folderSortBy'),
      api.getSetting('folderSortDir'),
      api.getSetting('wallpaperOpacity'),
      api.getSetting('themeBackdropOpacity'),
      api.getSetting('themeBackdropBlur'),
      api.getSetting('settingsBackdropBlur'),
      api.getSetting('transparencyAreas'),
      api.getSetting('listFixedMode'),
      api.getSetting('wallpaperPath'),
      api.getSetting('organizeOutputPath'),
      api.getSetting('mediaNavMode'),
    ]);

    let savedWallpaperUrl: string | null = null;
    if (savedWallpaperPath) {
      savedWallpaperUrl = await api.getBackgroundImageUrl(savedWallpaperPath);
      if (!savedWallpaperUrl) void api.setSetting('wallpaperPath', '');
    }

    if (savedTheme === 'day' || savedTheme === 'night') setTheme(savedTheme);
    setThemePalette(readThemePalette(savedPalette));
    if (savedSize) {
      const parsedSize = Number(savedSize);
      if (Number.isFinite(parsedSize)) setCardSize(Math.min(CARD_MAX, Math.max(CARD_MIN, parsedSize)));
    }
    if (savedSidebarWidth) {
      const parsedWidth = Number(savedSidebarWidth);
      if (Number.isFinite(parsedWidth)) setSidebarWidth(clampSidebarWidth(parsedWidth));
    }
    if (savedCategoryTooltip === '0' || savedCategoryTooltip === 'false') setCategoryTooltipEnabled(false);
    if (savedHoverPreview === '0' || savedHoverPreview === 'false') setHoverPreviewEnabled(false);
    if (savedSortBy) setSortBy(savedSortBy as SortBy);
    if (savedSortDir === 'asc' || savedSortDir === 'desc') setSortDir(savedSortDir);
    if (savedViewMode === 'grid' || savedViewMode === 'list') setViewMode(savedViewMode);
    if (savedFolderSortBy === 'name' || savedFolderSortBy === 'size' || savedFolderSortBy === 'imported') setFolderSortBy(savedFolderSortBy);
    if (savedFolderSortDir === 'asc' || savedFolderSortDir === 'desc') setFolderSortDir(savedFolderSortDir);
    if (savedOpacity) {
      const parsedOpacity = Number(savedOpacity);
      if (Number.isFinite(parsedOpacity)) setWallpaperOpacity(Math.min(100, Math.max(0, parsedOpacity)));
    }
    if (savedThemeBackdropOpacity) {
      const parsedThemeOpacity = Number(savedThemeBackdropOpacity);
      if (Number.isFinite(parsedThemeOpacity)) setThemeBackdropOpacity(Math.min(100, Math.max(0, parsedThemeOpacity)));
    }
    if (savedThemeBackdropBlur) {
      const parsedThemeBlur = Number(savedThemeBackdropBlur);
      if (Number.isFinite(parsedThemeBlur)) setThemeBackdropBlur(Math.min(16, Math.max(0, parsedThemeBlur)));
    }
    if (savedSettingsBackdropBlur) {
      const parsedBlur = Number(savedSettingsBackdropBlur);
      if (Number.isFinite(parsedBlur)) setSettingsBackdropBlur(Math.min(30, Math.max(0, parsedBlur)));
    }
    let nextTransparencyAreas: TransparencyAreas | null = null;
    if (savedTransparencyAreas) {
      try {
        const parsed = JSON.parse(savedTransparencyAreas) as Partial<TransparencyAreas>;
        nextTransparencyAreas = {
          toolbar: parsed.toolbar !== false,
          sidebar: parsed.sidebar !== false,
          content: parsed.content !== false,
          overview: parsed.overview !== false,
        };
      } catch { /* ignore invalid preference */ }
    }
    if (savedFixedLayoutMode === '1' || savedFixedLayoutMode === 'true') setFixedLayoutMode(true);
    if (savedWallpaperPath && savedWallpaperUrl) {
      setWallpaperPath(savedWallpaperPath);
      setWallpaperUrl(savedWallpaperUrl);
      if (nextTransparencyAreas) {
        setTransparencyAreas({ ...nextTransparencyAreas, content: true });
      } else {
        setTransparencyAreas((previous) => (previous.content ? previous : { ...previous, content: true }));
      }
    } else if (nextTransparencyAreas) {
      setTransparencyAreas(nextTransparencyAreas);
    }
    if (savedOrganizeOutputPath) setOrganizeOutputPath(savedOrganizeOutputPath);
    const resolvedMediaNavMode: MediaNavMode = savedMediaNavMode === 'sidebar' ? 'sidebar' : 'toolbar';
    if (savedMediaNavMode === 'sidebar' || savedMediaNavMode === 'toolbar') {
      setMediaNavMode(savedMediaNavMode);
    }
    setPreferencesLoaded(true);
    return { resolvedMediaNavMode };
  }, []);

  const handleSelectBackground = useCallback(async () => {
    const result = await api.selectBackgroundImage();
    if (result.canceled || !result.path) return;
    const imageUrl = await api.getBackgroundImageUrl(result.path);
    if (!imageUrl) {
      notify('无法读取这张图片，请选择常见的 JPG、PNG、WebP 或 GIF 图片。', 'warning');
      return;
    }
    setWallpaperPath(result.path);
    setWallpaperUrl(imageUrl);
    setTransparencyAreas((previous) => (previous.content ? previous : { ...previous, content: true }));
    await api.setSetting('wallpaperPath', result.path);
  }, [notify]);

  const applyWallpaper = useCallback(async (path: string, dataUrl: string) => {
    setWallpaperPath(path);
    setWallpaperUrl(dataUrl);
    setTransparencyAreas((previous) => (previous.content ? previous : { ...previous, content: true }));
    await api.setSetting('wallpaperPath', path);
  }, []);

  const handleCaptureWallpaper = useCallback(async (dataUrl: string) => {
    const result = await api.saveWallpaperFrame(dataUrl);
    if (result.success && result.path) {
      await applyWallpaper(result.path, dataUrl);
    }
  }, [applyWallpaper]);

  useEffect(() => {
    const off = api.onWallpaperCaptured(({ path, dataUrl }) => {
      void applyWallpaper(path, dataUrl);
    });
    return () => { off?.(); };
  }, [applyWallpaper]);

  const handleClearBackground = useCallback(async () => {
    setWallpaperPath(null);
    setWallpaperUrl(null);
    await api.setSetting('wallpaperPath', '');
  }, []);

  const handleSelectOrganizeOutputFolder = useCallback(async () => {
    const result = await api.selectOrganizeOutputFolder();
    if (result.canceled || !result.path) return;
    setOrganizeOutputPath(result.path);
    await api.setSetting('organizeOutputPath', result.path);
  }, []);

  const handleClearOrganizeOutputFolder = useCallback(async () => {
    setOrganizeOutputPath(null);
    await api.setSetting('organizeOutputPath', '');
  }, []);

  return {
    theme,
    changeTheme,
    themePalette,
    changeThemePalette,
    cardSize,
    setCardSize,
    sidebarWidth,
    setSidebarWidth,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    viewMode,
    setViewMode,
    folderSortBy,
    setFolderSortBy,
    folderSortDir,
    setFolderSortDir,
    mediaNavMode,
    setMediaNavMode,
    categoryTooltipEnabled,
    setCategoryTooltipEnabled,
    hoverPreviewEnabled,
    setHoverPreviewEnabled,
    fixedLayoutMode,
    setFixedLayoutMode,
    wallpaperPath,
    wallpaperUrl,
    wallpaperOpacity,
    setWallpaperOpacity,
    themeBackdropOpacity,
    setThemeBackdropOpacity,
    themeBackdropBlur,
    setThemeBackdropBlur,
    settingsBackdropBlur,
    setSettingsBackdropBlur,
    transparencyAreas,
    setTransparencyAreas,
    organizeOutputPath,
    preferencesLoaded,
    setPreferencesLoaded,
    loadSavedPreferences,
    handleSelectBackground,
    handleClearBackground,
    handleCaptureWallpaper,
    handleSelectOrganizeOutputFolder,
    handleClearOrganizeOutputFolder,
  };
}
