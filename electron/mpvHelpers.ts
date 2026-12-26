import { app, BrowserWindow, globalShortcut } from 'electron';
import { execFile, type ChildProcess } from 'child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import type * as net from 'net';
import { getSetting } from './queries';
import { getPlayerShortcuts } from './shortcuts';
import { electronAccelerator } from '../src/shortcuts';

declare const __dirname: string;

const DEFAULT_WINDOWS_MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';

// mpv 是独立进程，不能读取 app.asar 内的脚本；安装版必须优先使用
// electron-builder extraResources 放到 resources/osc.lua 的外部文件。
const externalOscScript = join(process.resourcesPath, 'osc.lua');
const bundledOscScript = join(__dirname, 'osc.lua');
const sourceOscScript = join(app.getAppPath(), 'electron', 'osc.lua');

// 开发预览必须直接读取源码脚本，否则 dist/electron/osc.lua 的旧副本
// 会遮住正在调试的版本。正式运行仍优先使用 resources/osc.lua。
export const OSC_SCRIPT = process.env.NODE_ENV === 'development' && existsSync(sourceOscScript)
  ? sourceOscScript
  : existsSync(externalOscScript)
    ? externalOscScript
    : existsSync(bundledOscScript)
      ? bundledOscScript
      : sourceOscScript;

export function resolveMpvBin(): string {
  if (process.env.MPV_BIN) return process.env.MPV_BIN;
  if (existsSync(DEFAULT_WINDOWS_MPV)) return DEFAULT_WINDOWS_MPV;
  return 'mpv';
}

export function writeRuntimeLog(message: string): void {
  try {
    const logPath = join(app.getPath('userData'), 'runtime.log');
    appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    // 日志失败不能影响播放。
  }
}

export function waitForProcessExit(child: ChildProcess, timeoutMs = 1500): Promise<boolean> {
  if (child.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('exit', finish);
      resolve(child.exitCode !== null);
    };
    const timer = setTimeout(finish, timeoutMs);
    child.once('exit', finish);
  });
}

export async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (process.platform === 'win32' && child.pid) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 1500);
      execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, finish);
    });
  }
  if (child.exitCode === null) {
    try { child.kill(); } catch { /* process may already have exited */ }
  }
  await waitForProcessExit(child, 1000);
}

/**
 * MediaNest 只通过 mpv 官方 OSC 的 script-opts 调整外观，不接管渲染和输入。
 * 这些参数随每次启动传入，因此不会修改用户机器上的 mpv.conf 或 osc.conf。
 */
export function getMpvStyleArgs(): string[] {
  const palette = getSetting('themePalette');
  const accentByPalette: Record<string, string> = {
    sakura: '#ff8fb8',
    snow: '#7ec8ff',
    maple: '#f28b5b',
    rain: '#76c2be',
    firefly: '#f6d265',
    aurora: '#5cf2d6',
    arina: '#ff9ec4',
    christmas: '#f5c76b',
    classic: '#5b9cff',
  };
  const accent = accentByPalette[palette ?? 'classic'] ?? '#5b9cff';
  const background = '#0f131c';
  const foreground = '#f4f7fc';
  const muted = '#586274';
  const border = '#ffffff';
  return [
    '--osc=no',
    `--script=${OSC_SCRIPT}`,
    '--osd-level=1',
    `--script-opts=osc-layout=medianest,osc-icon_style=fluent,osc-scalefullscreen=0.72,osc-scalewindowed=0.72,osc-background_color=${background},osc-glass_border_color=${border},osc-boxalpha=255,osc-timecode_color=${foreground},osc-title_color=${foreground},osc-time_pos_color=${foreground},osc-time_pos_outline_color=#0b0e14,osc-seekrange_color=${muted},osc-buttons_color=${foreground},osc-held_element_color=${accent},osc-seekbarstyle=knob,osc-seekbarhandlesize=0.46,osc-seekrangestyle=slider,osc-seekrangeseparate=yes,osc-seekrangealpha=255,osc-seekbarkeyframes=no,osc-fadeduration=220,osc-fadein=yes,osc-hidetimeout=2800,osc-deadzonesize=0,osc-visibility=auto,osc-timetotal=yes,osc-showfullscreenbutton=yes,osc-showwindowedbutton=no,osc-showontopbutton=no,osc-showinfo=yes,osc-showtitle=yes,osc-playlist_prev_mbtn_left_command=script-message-to osc prev-item,osc-playlist_next_mbtn_left_command=script-message-to osc next-item,osc-chapter_prev_mbtn_left_command=script-message-to osc prev-item,osc-chapter_prev_mbtn_mid_command=script-message-to osc prev-item,osc-chapter_prev_mbtn_right_command=script-message-to osc prev-item,osc-chapter_next_mbtn_left_command=script-message-to osc next-item,osc-chapter_next_mbtn_mid_command=script-message-to osc next-item,osc-chapter_next_mbtn_right_command=script-message-to osc next-item`,
  ];
}

// 壁纸目录（userData/wallpapers）：存放「视频截帧设为背景」保存的图片
export function getWallpaperDir(): string {
  const dir = join(app.getPath('userData'), 'wallpapers');
  mkdirSync(dir, { recursive: true });
  return dir;
}

// 把一段 JPEG 字节写入壁纸目录，返回文件绝对路径（供渲染进程截帧保存复用）
export function writeWallpaperJpeg(buf: Buffer): string {
  const dir = getWallpaperDir();
  const file = join(dir, `frame-${Date.now()}.jpg`);
  writeFileSync(file, buf);
  return file;
}

interface CaptureContext {
  getProcess: () => ChildProcess | null;
  getSocket: () => net.Socket | null;
  getTitle: () => string;
  nextRequestId: () => number;
  getWin: () => BrowserWindow | null;
}

let mpvScreenshotBusy = false;
let wallpaperAccelerator: string | null = null;

// mpv 截帧设为背景：mpv 全屏时占据 OS 焦点，用全局快捷键触发
export async function captureMpvFrameToWallpaper(ctx: CaptureContext): Promise<void> {
  const processAtStart = ctx.getProcess();
  const socketAtStart = ctx.getSocket();
  const titleAtStart = ctx.getTitle();
  if (!processAtStart || !socketAtStart || socketAtStart.destroyed || mpvScreenshotBusy) return;
  mpvScreenshotBusy = true;
  let file: string | null = null;
  let delivered = false;
  try {
    const dir = getWallpaperDir();
    file = join(dir, `frame-${Date.now()}.jpg`);
    if (ctx.getProcess() !== processAtStart || ctx.getSocket() !== socketAtStart || ctx.getTitle() !== titleAtStart) return;
    const msg = JSON.stringify({
      command: ['screenshot-to-file', file, 'video'],
      request_id: ctx.nextRequestId(),
    }) + '\n';
    socketAtStart.write(msg);
    let ok = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      if (ctx.getProcess() !== processAtStart || ctx.getSocket() !== socketAtStart || ctx.getTitle() !== titleAtStart) return;
      if (existsSync(file)) { ok = true; break; }
    }
    if (!ok) return;
    if (ctx.getProcess() !== processAtStart || ctx.getSocket() !== socketAtStart || ctx.getTitle() !== titleAtStart) return;
    const data = readFileSync(file);
    const dataUrl = `data:image/jpeg;base64,${data.toString('base64')}`;
    ctx.getWin()?.webContents.send('wallpaper-captured', { path: file, dataUrl });
    delivered = true;
  } catch (error) {
    console.error('[wallpaper] mpv screenshot failed:', error);
  } finally {
    if (!delivered && file && existsSync(file)) {
      try { unlinkSync(file); } catch { /* stale capture cleanup is best effort */ }
    }
    mpvScreenshotBusy = false;
  }
}

export function registerMpvWallpaperShortcut(ctx: CaptureContext, accelerator = getPlayerShortcuts().wallpaper): void {
  unregisterMpvWallpaperShortcut();
  const electronAcc = electronAccelerator(accelerator);
  if (!electronAcc) return;
  try {
    if (globalShortcut.register(electronAcc, () => { void captureMpvFrameToWallpaper(ctx); })) {
      wallpaperAccelerator = electronAcc;
    }
  } catch (e) {
    console.error('[wallpaper] register shortcut failed:', e);
  }
}

export function unregisterMpvWallpaperShortcut(): void {
  if (wallpaperAccelerator) globalShortcut.unregister(wallpaperAccelerator);
  wallpaperAccelerator = null;
}
