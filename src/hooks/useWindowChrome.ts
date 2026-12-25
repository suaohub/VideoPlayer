import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { clampSidebarWidth } from '../layout';

interface UseWindowChromeOptions {
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
}

// 管理桌面窗口状态（最大化/全屏/视口全屏）、侧栏拖拽缩放以及可移动磁盘挂载轮询。
export function useWindowChrome({ sidebarWidth, setSidebarWidth }: UseWindowChromeOptions) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const sidebarResizeRef = useRef<{ startX: number; startWidth: number; currentWidth: number } | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isViewportFullscreen, setIsViewportFullscreen] = useState(false);
  const [unmountedDrives, setUnmountedDrives] = useState<string[]>([]);

  const checkDrives = useCallback(async () => {
    const result = await api.checkRemovableDrives();
    const unmounted = result.drives.filter((d) => !result.mounted.includes(d));
    setUnmountedDrives((previous) => (
      previous.length === unmounted.length && previous.every((drive, index) => drive === unmounted[index])
        ? previous
        : unmounted
    ));
  }, []);

  const isUnmountedPath = useCallback((filePath: string | null | undefined) => {
    if (!filePath) return false;
    const drive = filePath.match(/^([A-Za-z]):[\\/]/)?.[1]?.toUpperCase();
    return Boolean(drive && unmountedDrives.includes(`${drive}:\\`));
  }, [unmountedDrives]);

  useEffect(() => {
    void checkDrives();
    const timer = setInterval(() => { void checkDrives(); }, 30_000);
    return () => clearInterval(timer);
  }, [checkDrives]);

  useEffect(() => {
    api.isWindowMaximized().then(setIsMaximized);
    api.getFullscreen().then(setIsFullscreen);
    const updateViewportMode = () => {
      const fullscreenViewport = window.innerHeight >= window.screen.height - 4;
      setIsViewportFullscreen(fullscreenViewport);
    };
    updateViewportMode();
    window.addEventListener('resize', updateViewportMode);
    const offMaximized = api.onWindowMaximized(() => setIsMaximized(true));
    const offUnmaximized = api.onWindowUnmaximized(() => setIsMaximized(false));
    const offFullscreenChanged = api.onFullscreenChanged(setIsFullscreen);
    return () => {
      offMaximized?.();
      offUnmaximized?.();
      offFullscreenChanged?.();
      window.removeEventListener('resize', updateViewportMode);
    };
  }, []);

  useEffect(() => {
    if (!sidebarResizing) return;
    const handlePointerMove = (event: PointerEvent) => {
      const resize = sidebarResizeRef.current;
      if (!resize) return;
      const nextWidth = clampSidebarWidth(resize.startWidth + event.clientX - resize.startX);
      resize.currentWidth = nextWidth;
      setSidebarWidth(nextWidth);
    };
    const handlePointerUp = () => {
      const resize = sidebarResizeRef.current;
      sidebarResizeRef.current = null;
      setSidebarResizing(false);
      if (resize) void api.setSetting('sidebarWidth', String(Math.round(resize.currentWidth)));
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [sidebarResizing, setSidebarWidth]);

  const startSidebarResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sidebarResizeRef.current = {
      startX: event.clientX,
      startWidth: sidebarWidth,
      currentWidth: sidebarWidth,
    };
    setSidebarResizing(true);
  }, [sidebarWidth]);

  const handleMinimize = useCallback(() => {
    api.minimizeWindow();
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    const result = await api.toggleMaximizeWindow();
    if (result.success) setIsMaximized(result.maximized);
  }, []);

  return {
    sidebarOpen,
    setSidebarOpen,
    sidebarResizing,
    startSidebarResize,
    isMaximized,
    isFullscreen,
    isViewportFullscreen,
    unmountedDrives,
    isUnmountedPath,
    handleMinimize,
    handleToggleMaximize,
  };
}
