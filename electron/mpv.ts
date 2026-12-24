// mpv 播放控制模块：进程启动、JSON IPC socket 通信、原生窗口嵌入定位、
// 全局快捷键截帧设背景。从 main.ts 抽出，main 通过 initMpv 注入主窗口访问器。
import { app, BrowserWindow, globalShortcut } from 'electron';
import { spawn, execFile, ChildProcess } from 'child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, unlinkSync } from 'fs';
import { join, normalize } from 'path';
import * as net from 'net';
import { getSetting, setSetting, savePlaybackProgress, getPlaybackProgress, getVideoStatusByPath, toggleFavorite, toggleMarkedForDeletion } from './queries';
import { setPlaybackIoActive } from './thumbnailQueue';
import { isAudioFile } from './media';
import { ensureMpvInputConfig, buildMpvInputConfig } from './mpvInput';
import { getPlayerShortcuts } from './shortcuts';
import { SHORTCUT_ACTIONS, mpvShortcut, type ShortcutMap } from '../src/shortcuts';

declare const __dirname: string;

const DEFAULT_WINDOWS_MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const PLAYER_TOPBAR_HEIGHT = 56;
// 播放控制完全交给 mpv 原生 OSC，React 不再占用底部控制区。
const PLAYER_BOTTOMBAR_HEIGHT = 0;
// mpv 视频区 = 顶栏之下、底部控制栏之上的中间区域
const RESERVED_VERTICAL = PLAYER_TOPBAR_HEIGHT + PLAYER_BOTTOMBAR_HEIGHT;
// 唯一 ASCII 标题：用于按标题定位 mpv 窗口（避免编码/PID 问题）
const MPV_WINDOW_TITLE = 'MediaNestMpvEmbedWindow';
// mpv 是独立进程，不能读取 app.asar 内的脚本；安装版必须优先使用
// electron-builder extraResources 放到 resources/osc.lua 的外部文件。
const externalOscScript = join(process.resourcesPath, 'osc.lua');
const bundledOscScript = join(__dirname, 'osc.lua');
const sourceOscScript = join(app.getAppPath(), 'electron', 'osc.lua');
// 开发预览必须直接读取源码脚本，否则 dist/electron/osc.lua 的旧副本
// 会遮住正在调试的版本。正式运行仍优先使用 resources/osc.lua。
const OSC_SCRIPT = process.env.NODE_ENV === 'development' && existsSync(sourceOscScript)
  ? sourceOscScript
  : existsSync(externalOscScript)
    ? externalOscScript
    : existsSync(bundledOscScript)
      ? bundledOscScript
      : sourceOscScript;
// mpv 全屏时 app 收不到普通按键，故用系统级快捷键截帧设背景。
// 播放器运行期间只在 mpv 场景注册 B；保留组合键作为备用入口。
let wallpaperAccelerator: string | null = null;

let getWin: () => BrowserWindow | null = () => null;

// main 注入主窗口访问器，避免与 main.ts 循环依赖
export function initMpv(getWindow: () => BrowserWindow | null) {
  getWin = getWindow;
}

let mpvProcess: ChildProcess | null = null;
export async function waitForPlaybackIdle(): Promise<void> {
  do {
    while (mpvProcess) await new Promise(resolve => setTimeout(resolve, 250));
    // Allow the key that closed the native player to be released.
    await new Promise(resolve => setTimeout(resolve, 700));
  } while (mpvProcess);
}
let ipcSocket: net.Socket | null = null;
let socketPath = '';
let requestId = 0;
let currentPlaylistPaths: string[] = [];
let mpvPlacementTimer: NodeJS.Timeout | null = null;
let placementWorker: ChildProcess | null = null;
let mpvScreenshotBusy = false;
let playbackOperation: Promise<unknown> = Promise.resolve();
let currentMpvWindowTitle = MPV_WINDOW_TITLE;

// 当前 mpv 播放项的断点缓存。time-pos 事件频率较高，写库按时间节流，
// 在切换/退出时再强制落盘，避免频繁同步 SQLite 影响播放流畅度。
const PLAYBACK_PERSIST_INTERVAL_MS = 2000;
let currentPlaybackPath: string | null = null;
let currentPlaybackPosition = 0;
let playbackLatestObservedPosition = 0;
let currentPlaybackDuration: number | null = null;
let lastPlaybackPersistAt = 0;
let playbackIpcConnected = false;
let playbackRestorePending = false;
let playbackRestoreTarget: number | null = null;
let playbackRestoreIssued = false;
let playbackRestoreRequestId: number | null = null;
let playbackRestoreTimer: NodeJS.Timeout | null = null;
let playbackPersistSuppressed = false;
let playbackSuppressedAtPosition: number | null = null;
// 连续按左右键时不要把一长串 seek 同时写入 mpv。密集 seek 会让音频解码器
// 反复重置，表现为画面已经恢复但声音要过几秒才回来；把这一小段输入合并
// 成一次相对跳转可以保留快进步长，同时给解码器一个稳定点。
const RELATIVE_SEEK_DEBOUNCE_MS = 120;
let pendingRelativeSeek = 0;
let relativeSeekTimer: NodeJS.Timeout | null = null;

const PLAYBACK_RESTORE_TIMEOUT_MS = 10000;

function normalizePathForCompare(filePath: string): string {
  return normalize(filePath).toLowerCase();
}

export function suppressCurrentPlaybackPersist(targetPath?: string): void {
  if (!currentPlaybackPath) return;
  if (targetPath && normalizePathForCompare(currentPlaybackPath) !== normalizePathForCompare(targetPath)) return;
  playbackPersistSuppressed = true;
  playbackSuppressedAtPosition = currentPlaybackPosition;
}

function persistCurrentPlayback(force = false) {
  if (!currentPlaybackPath || !playbackIpcConnected || playbackRestorePending || playbackPersistSuppressed) return;
  const now = Date.now();
  if (!force && now - lastPlaybackPersistAt < PLAYBACK_PERSIST_INTERVAL_MS) return;
  try {
    savePlaybackProgress(
      currentPlaybackPath,
      currentPlaybackPosition,
      currentPlaybackDuration,
    );
    lastPlaybackPersistAt = now;
  } catch (error) {
    // 播放断点写入失败不应中断 mpv；下次事件/退出时会再次尝试。
    console.warn('[mpv] failed to persist playback progress:', error);
  }
}

function clearPlaybackRestoreTimer() {
  if (playbackRestoreTimer) {
    clearTimeout(playbackRestoreTimer);
    playbackRestoreTimer = null;
  }
}

function issuePlaybackRestore(expectedProcess: ChildProcess) {
  if (!playbackRestorePending || playbackRestoreTarget == null || playbackRestoreIssued) return;
  if (mpvProcess !== expectedProcess || !playbackIpcConnected) return;

  // 若断点已落入视频最后 5 秒（或已接近末尾最后一个关键帧之后），直接从头播放，
  // 避免 D3D11 硬解直接撞上 EOF 导致黑屏无画面。
  if (currentPlaybackDuration != null && currentPlaybackDuration > 0 && playbackRestoreTarget >= currentPlaybackDuration - 5) {
    writeRuntimeLog(`[mpv-resume-skip-near-eof] target=${playbackRestoreTarget.toFixed(2)} duration=${currentPlaybackDuration.toFixed(2)}`);
    clearPlaybackRestoreTimer();
    playbackRestorePending = false;
    playbackRestoreTarget = null;
    playbackRestoreIssued = false;
    playbackRestoreRequestId = null;
    currentPlaybackPosition = 0;
    setProperty('pause', 'no');
    return;
  }

  const target = currentPlaybackDuration != null && currentPlaybackDuration > 0
    ? Math.min(playbackRestoreTarget, Math.max(0, currentPlaybackDuration - 5))
    : playbackRestoreTarget;
  playbackRestoreTarget = target;
  currentPlaybackPosition = target;
  playbackRestoreIssued = true;
  writeRuntimeLog(`[mpv-resume-seek] target=${target.toFixed(2)} duration=${currentPlaybackDuration ?? 'unknown'}`);
  // 使用 keyframe 对齐的 absolute 跳转，保证恢复瞬间立即解出有效关键帧，不黑屏。
  playbackRestoreRequestId = sendCommand(['seek', target, 'absolute']);
  setProperty('pause', 'no');

  clearPlaybackRestoreTimer();
  playbackRestoreTimer = setTimeout(() => {
    if (mpvProcess !== expectedProcess || !playbackIpcConnected || !playbackRestorePending) return;
    currentPlaybackPosition = playbackLatestObservedPosition;
    writeRuntimeLog(`[mpv-resume-timeout] target=${playbackRestoreTarget ?? 'none'} position=${currentPlaybackPosition}`);
    playbackRestorePending = false;
    playbackRestoreTarget = null;
    playbackRestoreIssued = false;
    playbackRestoreRequestId = null;
    playbackRestoreTimer = null;
    persistCurrentPlayback(true);
  }, PLAYBACK_RESTORE_TIMEOUT_MS);
}

function preparePlaybackRestore(filePath: string, expectedProcess: ChildProcess) {
  clearPlaybackRestoreTimer();
  clearRelativeSeek();
  currentPlaybackPosition = 0;
  playbackLatestObservedPosition = 0;
  currentPlaybackDuration = null;
  playbackRestoreTarget = null;
  playbackRestorePending = false;
  playbackRestoreIssued = false;
  playbackRestoreRequestId = null;
  playbackPersistSuppressed = false;
  playbackSuppressedAtPosition = null;
  try {
    const progress = mpvProcess === expectedProcess && filePath
      ? getPlaybackProgress(filePath)
      : null;
    const duration = progress?.duration ?? null;
    const position = progress?.position ?? 0;
    // 接近结尾（最后 5 秒）或已完成的内容一律从头开始，避免切曲后落在 EOF 无画面。
    const canResume = Boolean(
      progress
      && !progress.completed
      && position > 5
      && (!duration || position < duration - 5),
    );
    if (canResume && mpvProcess === expectedProcess) {
      currentPlaybackPosition = position;
      playbackRestoreTarget = position;
      playbackRestorePending = true;
      writeRuntimeLog(`[mpv-resume-pending] path=${filePath} target=${position.toFixed(2)} duration=${duration ?? 'unknown'}`);
    }
  } catch (error) {
    console.warn('[mpv] failed to restore playback progress:', error);
  }
}

function clearRelativeSeek() {
  if (relativeSeekTimer) {
    clearTimeout(relativeSeekTimer);
    relativeSeekTimer = null;
  }
  pendingRelativeSeek = 0;
}

function resetCurrentPlayback() {
  clearPlaybackRestoreTimer();
  clearRelativeSeek();
  currentPlaybackPath = null;
  currentPlaybackPosition = 0;
  playbackLatestObservedPosition = 0;
  currentPlaybackDuration = null;
  lastPlaybackPersistAt = 0;
  playbackIpcConnected = false;
  playbackRestorePending = false;
  playbackRestoreTarget = null;
  playbackRestoreIssued = false;
  playbackRestoreRequestId = null;
  playbackPersistSuppressed = false;
  playbackSuppressedAtPosition = null;
}

function waitForProcessExit(child: ChildProcess, timeoutMs = 1500): Promise<boolean> {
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

async function terminateProcessTree(child: ChildProcess): Promise<void> {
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

function resolveMpvBin() {
  if (process.env.MPV_BIN) return process.env.MPV_BIN;
  if (existsSync(DEFAULT_WINDOWS_MPV)) return DEFAULT_WINDOWS_MPV;
  return 'mpv';
}

/**
 * MediaNest 只通过 mpv 官方 OSC 的 script-opts 调整外观，不接管渲染和输入。
 * 这些参数随每次启动传入，因此不会修改用户机器上的 mpv.conf 或 osc.conf。
 */
function getMpvStyleArgs() {
  // 视频播放器统一采用 IINA / Infuse 风格深色影院暗幕，避免日间模式下亮灰底栏刺眼；
  // 进度条已播段与高亮态跟随用户的主题色（默认 / 樱吹雪 / 霜雪 / 秋枫 / 青雨 / 流萤 / 极光）。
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
  // 原生 OSC 是唯一的播放控制层。所有视觉参数通过启动参数注入，
  // 不修改用户机器上的 mpv.conf / osc.conf。
  return [
    '--osc=no',
    `--script=${OSC_SCRIPT}`,
    '--osd-level=1',
    `--script-opts=osc-layout=medianest,osc-icon_style=fluent,osc-scalefullscreen=0.72,osc-scalewindowed=0.72,osc-background_color=${background},osc-glass_border_color=${border},osc-boxalpha=255,osc-timecode_color=${foreground},osc-title_color=${foreground},osc-time_pos_color=${foreground},osc-time_pos_outline_color=#0b0e14,osc-seekrange_color=${muted},osc-buttons_color=${foreground},osc-held_element_color=${accent},osc-seekbarstyle=knob,osc-seekbarhandlesize=0.46,osc-seekrangestyle=slider,osc-seekrangeseparate=yes,osc-seekrangealpha=255,osc-seekbarkeyframes=no,osc-fadeduration=220,osc-fadein=yes,osc-hidetimeout=2800,osc-deadzonesize=0,osc-visibility=auto,osc-timetotal=yes,osc-showfullscreenbutton=yes,osc-showwindowedbutton=no,osc-showontopbutton=no,osc-showinfo=yes,osc-showtitle=yes,osc-playlist_prev_mbtn_left_command=script-message-to osc prev-item,osc-playlist_next_mbtn_left_command=script-message-to osc next-item,osc-chapter_prev_mbtn_left_command=script-message-to osc prev-item,osc-chapter_prev_mbtn_mid_command=script-message-to osc prev-item,osc-chapter_prev_mbtn_right_command=script-message-to osc prev-item,osc-chapter_next_mbtn_left_command=script-message-to osc next-item,osc-chapter_next_mbtn_mid_command=script-message-to osc next-item,osc-chapter_next_mbtn_right_command=script-message-to osc next-item`,
  ];
}

function writeRuntimeLog(message: string) {
  try {
    const logPath = join(app.getPath('userData'), 'runtime.log');
    appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    // 日志失败不能影响播放。
  }
}

function getMpvBounds() {
  const mainWindow = getWin()!;
  const bounds = mainWindow.getContentBounds();
  const fullscreen = mainWindow.isFullScreen();
  // 嵌入模式：SetParent 后 mpv 是主窗口的子窗口，坐标相对父窗口客户区，
  // 所以 x 从 0 开始、y 让出顶栏高度；原生全屏时顶栏已隐藏，播放器从 y=0 开始。
  return {
    x: 0,
    y: fullscreen ? 0 : PLAYER_TOPBAR_HEIGHT,
    width: Math.max(1, bounds.width),
    height: Math.max(1, bounds.height - (fullscreen ? PLAYER_BOTTOMBAR_HEIGHT : RESERVED_VERTICAL)),
  };
}

// 主窗口原生句柄（HWND），SetParent 的父句柄用
function getMainWindowHandle() {
  const mainWindow = getWin();
  if (!mainWindow) return '0';
  const buffer = mainWindow.getNativeWindowHandle();
  try {
    return buffer.readBigUInt64LE(0).toString();
  } catch {
    return buffer.readUInt32LE(0).toString();
  }
}

export function syncMpvWindowBounds() {
  // 视频使用 mpv 自己的独立全屏窗口，不再跟随 Electron 内容区定位。
}

const PLACEMENT_WORKER_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$signature = @'
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public static class WinApi {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);
  [DllImport("user32.dll", SetLastError=true)]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll", SetLastError=true)]
  public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, ref RECT lpRect);
  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder s, int max);

  public static IntPtr FindWindowByTitle(string title, IntPtr parent) {
    IntPtr found = IntPtr.Zero;
    EnumWindowsProc cb = delegate(IntPtr hWnd, IntPtr lParam) {
      var sb = new System.Text.StringBuilder(256);
      GetWindowText(hWnd, sb, 256);
      if (sb.ToString() == title) { found = hWnd; return false; }
      return true;
    };
    EnumWindows(cb, IntPtr.Zero);
    if (found == IntPtr.Zero && parent != IntPtr.Zero) EnumChildWindows(parent, cb, IntPtr.Zero);
    return found;
  }
}
'@
Add-Type -TypeDefinition $signature -ErrorAction SilentlyContinue
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $req = $line | ConvertFrom-Json
    $parentHandle = [IntPtr]::new([Int64]$req.parent)
    $handle = [WinApi]::FindWindowByTitle([string]$req.title, $parentHandle)
    if ($handle -ne [IntPtr]::Zero) {
      if ($req.show) {
        $GWL_STYLE = -16
        $WS_CHILD = 0x40000000
        $WS_VISIBLE = 0x10000000
        $WS_POPUP = -2147483648
        $WS_CAPTION = 0x00C00000
        $WS_THICKFRAME = 0x00040000
        $style = [WinApi]::GetWindowLong($handle, $GWL_STYLE)
        $style = ($style -bor $WS_CHILD -bor $WS_VISIBLE) -band (-bnot $WS_POPUP) -band (-bnot $WS_CAPTION) -band (-bnot $WS_THICKFRAME)
        [WinApi]::SetWindowLong($handle, $GWL_STYLE, $style) | Out-Null
        [WinApi]::SetParent($handle, $parentHandle) | Out-Null
        [WinApi]::SetWindowPos($handle, [IntPtr]::Zero, [int]$req.x, [int]$req.y, [int]$req.width, [int]$req.height, 0x0014) | Out-Null
        [WinApi]::ShowWindow($handle, 9) | Out-Null
      } else {
        [WinApi]::ShowWindow($handle, 0) | Out-Null
      }
    }
  } catch { }
}
`;

function ensurePlacementWorker(): ChildProcess | null {
  if (process.platform !== 'win32') return null;
  if (placementWorker && placementWorker.exitCode === null && !placementWorker.killed && placementWorker.stdin?.writable) {
    return placementWorker;
  }
  const worker = spawn('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle', 'Hidden',
    '-EncodedCommand',
    Buffer.from(PLACEMENT_WORKER_SCRIPT, 'utf16le').toString('base64'),
  ], {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  worker.once('exit', () => {
    if (placementWorker === worker) placementWorker = null;
  });
  worker.once('error', () => {
    if (placementWorker === worker) placementWorker = null;
  });
  placementWorker = worker;
  return worker;
}

export function disposeMpvHelpers(): void {
  const worker = placementWorker;
  placementWorker = null;
  if (!worker) return;
  try { worker.stdin?.end(); } catch { /* ignore */ }
  try { worker.kill(); } catch { /* ignore */ }
}

function scheduleMpvWindowPlacement(delay = 80) {
  if (!mpvProcess || !getWin()) return;
  if (mpvPlacementTimer) clearTimeout(mpvPlacementTimer);
  mpvPlacementTimer = setTimeout(() => {
    mpvPlacementTimer = null;
    placeMpvWindow(true);
  }, delay);
}
function placeMpvWindow(show: boolean) {
  const mainWindow = getWin();
  if (!mpvProcess || !mainWindow || process.platform !== 'win32') return;
  const bounds = getMpvBounds();
  const worker = ensurePlacementWorker();
  if (!worker?.stdin?.writable) return;
  const payload = JSON.stringify({
    title: currentMpvWindowTitle,
    parent: getMainWindowHandle(),
    show,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
  try {
    worker.stdin.write(`${payload}\n`);
  } catch {
    disposeMpvHelpers();
  }
}

export function hideMpvWindow() {
  // 独立全屏窗口由 mpv 自己管理，Electron 最小化时不做 SetParent/SetWindowPos。
}
function enqueuePlaybackOperation<T>(operation: () => Promise<T>): Promise<T> {
  const run = playbackOperation.then(operation, operation);
  playbackOperation = run.then(() => undefined, () => undefined);
  return run;
}

export function playVideo(videoPath: string, playlistPaths?: string[]): Promise<{ success: boolean; error?: string }> {
  return enqueuePlaybackOperation(() => playVideoInternal(videoPath, playlistPaths));
}

async function playVideoInternal(videoPath: string, playlistPaths?: string[]): Promise<{ success: boolean; error?: string }> {
  if (!getWin()) return { success: false, error: 'no window' };
  const startedAt = Date.now();
  writeRuntimeLog(`[play-request] ${videoPath}`);

  // 预检：文件不存在（常见于所在磁盘/移动硬盘未挂载）时，明确报错，
  // 不去启动一个必然秒退的 mpv 进程（否则播放器会闪开又闪关，看着像“打不开”）。
  if (!existsSync(videoPath)) {
    console.warn('[mpv] file not found:', videoPath);
    writeRuntimeLog(`[play-file-missing] ${videoPath}`);
    return { success: false, error: `文件不存在，所在磁盘可能未挂载：\n${videoPath}` };
  }

  try {
    // 先快速结束旧进程，避免旧 mpv 的退出事件干扰新进程。
    await stopMpvInternal();
    // 停止旧进程时会把最新位置强制落盘，因此必须在 stop 之后再读取断点。
    let previousProgress: ReturnType<typeof getPlaybackProgress> = null;
    try {
      previousProgress = getPlaybackProgress(videoPath);
    } catch {
      previousProgress = null;
    }
    setPlaybackIoActive(true);

    const audioOnly = isAudioFile(videoPath);
    console.log(`[mpv] ${audioOnly ? 'Audio' : 'Video'} path:`, videoPath);
    writeRuntimeLog(`[mpv-start] audioOnly=${audioOnly} elapsedMs=${Date.now() - startedAt} bin=${resolveMpvBin()}`);

    socketPath = `\\\\.\\pipe\\mpv-${process.pid}-${Date.now()}`;
    currentMpvWindowTitle = `${MPV_WINDOW_TITLE}-${Date.now()}`;

    const playlist = !audioOnly
      ? [...new Set((playlistPaths ?? [videoPath]).filter((path) => typeof path === 'string' && path.length > 0))]
      : [videoPath];
    if (!playlist.includes(videoPath)) playlist.push(videoPath);
    const playlistStart = Math.max(0, playlist.indexOf(videoPath));
    currentPlaylistPaths = playlist;
    writeRuntimeLog(`[mpv-playlist] count=${playlist.length} start=${playlistStart} current=${videoPath}`);
    const savedVolumeRaw = getSetting('playerVolume');
    const savedSpeedRaw = getSetting('playerSpeed');
    const savedMuteRaw = getSetting('playerMute');
    const parsedVolume = savedVolumeRaw != null ? Number(savedVolumeRaw) : 100;
    const initialVolume = Number.isFinite(parsedVolume) ? Math.min(130, Math.max(0, Math.round(parsedVolume))) : 100;
    const parsedSpeed = savedSpeedRaw != null ? Number(savedSpeedRaw) : 1;
    const initialSpeed = Number.isFinite(parsedSpeed) ? Math.min(4, Math.max(0.25, parsedSpeed)) : 1;
    const initialMute = savedMuteRaw === 'yes' ? 'yes' : 'no';

    const args = [
      '--no-terminal',
      // 启动时直接注入已保存的音量/倍速/静音，避免 mpv 先以默认 100% 音量出声再由 IPC 拉回。
      `--volume=${initialVolume}`,
      `--speed=${initialSpeed}`,
      `--mute=${initialMute}`,
      // mpv 的 yes 只保证最后一个 playlist 项停住；always 才会阻止
      // 播放列表中间的文件在 EOF 时自动推进到下一项。
      '--keep-open=always',
      '--no-config',
      // Load before the window accepts input: default ENTER advances the playlist.
      // Binding over IPC after appending a large playlist leaves a startup race.
      `--input-conf=${ensureMpvInputConfig(app.getPath('userData'), getPlayerShortcuts())}`,
      // 关闭 mpv 原生居中的 seek 进度条；自定义 OSC 仍保留底部沉浸式时间轴，
      // 音量调节的原生 OSD 提示不受影响。
      '--osd-on-seek=no',
      // OSC 按钮位于原生 mpv 窗口，显式确保鼠标事件由 mpv 接收，避免
      // 点击被透传到后方窗口；前后播放按钮的命令在 OSC 选项中单独指定。
      '--input-cursor=yes',
      '--input-cursor-passthrough=no',
      '--input-default-bindings=yes',
      '--input-vo-keyboard=yes',
      '--focus-on=all',
      ...(!audioOnly ? getMpvStyleArgs() : []),
      `--input-ipc-server=${socketPath}`,
      `--title=${currentMpvWindowTitle}`,
      '--border=no',
      // The OSC minimize control calls window-minimized. Keep a taskbar button
      // so a minimized fullscreen player always has a visible restore path.
      '--show-in-taskbar=yes',
      '--taskbar-progress=no',
      // 优先使用显卡解码，损坏/不兼容时安全回退到软件解码。
      // hflip 会让 mpv 在不支持该滤镜的硬件帧路径上自动回退，不必关闭所有视频的硬解。
      '--hwdec=auto-safe',
      // 本地文件默认可能不使用缓存。给 USB 磁盘上下载/写入造成的短时
      // 读取延迟留出内存缓冲，限制前读和回看缓存，避免无限占用内存。
      '--cache=yes',
      '--cache-on-disk=no',
      '--cache-secs=30',
      '--demuxer-readahead-secs=30',
      '--demuxer-max-bytes=128MiB',
      '--demuxer-max-back-bytes=32MiB',
      '--cache-pause=yes',
      '--cache-pause-wait=3',
      ...(audioOnly
        ? ['--no-video', '--force-window=no', '--keep-open-pause=no']
        // 先以普通无边框窗口创建，再由 Windows SetParent 嵌入 Electron。
        // 不能带 --fullscreen，否则 mpv 会先抢占整块桌面，盖住 React 控制栏。
        : ['--force-window=immediate', '--fullscreen=yes']),
      // 先只加载当前文件，连接 IPC 后再逐项 append，避免 Windows 版 mpv
      // 将多个命令行文件参数折叠成单条目，导致 OSC 上下曲按钮被禁用。
      videoPath,
    ];

    const currentProcess = spawn(resolveMpvBin(), args, {
      detached: false,
      windowsHide: false,
    });
    mpvProcess = currentProcess;
    const previousDuration = previousProgress?.duration ?? null;
    const previousPosition = previousProgress?.position ?? 0;
    const canResume = previousProgress && !previousProgress.completed && previousPosition > 5
      && (!previousDuration || previousPosition < previousDuration - 3);
    writeRuntimeLog(`[mpv-resume-source] found=${Boolean(previousProgress)} position=${previousPosition} duration=${previousDuration ?? 'unknown'} completed=${previousProgress?.completed ?? 'none'} canResume=${Boolean(canResume)}`);
    currentPlaybackPath = videoPath;
    currentPlaybackPosition = canResume ? previousPosition : 0;
    currentPlaybackDuration = previousDuration;
    lastPlaybackPersistAt = 0;
    playbackIpcConnected = false;
    playbackRestorePending = true;
    playbackRestoreTarget = null;
    playbackRestoreIssued = false;
    clearPlaybackRestoreTimer();

    currentProcess.stderr?.on('data', (d) => {
      const text = String(d).trim();
      if (text) {
        console.log(`[mpv stderr] ${text}`);
        writeRuntimeLog(`[mpv-stderr] ${text.replace(/\r?\n/g, ' | ')}`);
      }
    });
    currentProcess.on('exit', (code) => {
      console.log(`[mpv] exited: ${code}`);
      writeRuntimeLog(`[mpv-exit] code=${code}`);
      if (mpvProcess !== currentProcess) return;
      persistCurrentPlayback(true);
      mpvProcess = null;
      resetCurrentPlayback();
      setPlaybackIoActive(false);
      if (mpvPlacementTimer) {
        clearTimeout(mpvPlacementTimer);
        mpvPlacementTimer = null;
      }
      // 全屏退出后立即恢复主窗口焦点
      const mainWindow = getWin();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
      mainWindow?.webContents.send('mpv-stopped');
    });
    currentProcess.on('error', (err) => {
      console.error('[mpv] error:', err);
      writeRuntimeLog(`[mpv-error] ${String(err)}`);
      if (mpvProcess !== currentProcess) return;
      setPlaybackIoActive(false);
      // spawn 失败不会可靠触发 exit；主动清理状态并通知播放器关闭等待层。
      if (ipcSocket) {
        ipcSocket.destroy();
        ipcSocket = null;
      }
      unregisterMpvWallpaperShortcut();
      if (mpvPlacementTimer) {
        clearTimeout(mpvPlacementTimer);
        mpvPlacementTimer = null;
      }
      mpvProcess = null;
      resetCurrentPlayback();
      getWin()?.webContents.send('mpv-stopped');
    });

    // 视频（非纯音频）播放期间，注册全局快捷键 B：截当前帧设为背景
    if (audioOnly) unregisterMpvWallpaperShortcut();
    else registerMpvWallpaperShortcut();

    const connected = await waitAndConnectSocket(currentProcess, socketPath, startedAt, audioOnly, videoPath);
    if (!connected || mpvProcess !== currentProcess) {
      if (mpvProcess === currentProcess) await stopMpvInternal();
      return { success: false, error: '播放引擎连接超时，无法控制该媒体' };
    }
    // 只有播放器已建立 IPC 连接后才记录最近播放，避免 spawn 失败留下 0 秒假记录。
    persistCurrentPlayback(true);
    return { success: true };
  } catch (error) {
    console.error('[mpv] Failed to start:', error);
    setPlaybackIoActive(false);
    resetCurrentPlayback();
    return { success: false, error: String(error) };
  }
}

// 等待 socket 文件创建并建立连接
function waitAndConnectSocket(
  expectedProcess: ChildProcess,
  expectedSocketPath: string,
  startedAt: number,
  audioOnly: boolean,
  videoPath: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    let attempts = 0;
    let settled = false;
    let activeSocket: net.Socket | null = null;
    let retryTimer: NodeJS.Timeout | null = null;
    let timeout: NodeJS.Timeout;
    const onProcessExit = () => finish(false);
    const finish = (connected: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      expectedProcess.removeListener('exit', onProcessExit);
      if (!connected) activeSocket?.destroy();
      resolve(connected);
    };
    timeout = setTimeout(() => finish(false), 5000);
    expectedProcess.once('exit', onProcessExit);
    const tryConnect = () => {
      if (settled) return;
      if (mpvProcess !== expectedProcess || expectedProcess.exitCode !== null) {
        finish(false);
        return;
      }
      attempts++;
      const sock = net.connect(expectedSocketPath);
      activeSocket = sock;

      sock.on('connect', () => {
        // 超时/进程退出后，迟到的 connect 不能重新写入全局 IPC 状态。
        if (settled || activeSocket !== sock) {
          sock.destroy();
          return;
        }
        if (mpvProcess !== expectedProcess || socketPath !== expectedSocketPath) {
          sock.destroy();
          finish(false);
          return;
        }
        console.log('[mpv] IPC connected');
        writeRuntimeLog(`[mpv-ipc-connected] elapsedMs=${Date.now() - startedAt}`);
        ipcSocket = sock;
        activeSocket = null;
        playbackIpcConnected = true;
        setupIpcListeners(sock, expectedProcess, expectedSocketPath);
        // 启动参数已带入音量/倍速/静音，IPC 建立后再同步一次确保一致；
        // 先完成设置再订阅 property-change，防止初始默认值反向覆盖 SQLite 设置。
        const savedVolume = getSetting('playerVolume');
        const savedSpeed = getSetting('playerSpeed');
        const savedMute = getSetting('playerMute');
        if (savedVolume) setProperty('volume', Number(savedVolume));
        if (savedSpeed) setProperty('speed', Number(savedSpeed));
        if (savedMute) setProperty('mute', savedMute === 'yes' ? 'yes' : 'no');
        // 订阅属性变化
        // mpv requires an integer observer id. A fractional id makes the
        // subscription fail, leaving every persisted playback position at 0.
        observeProperty('time-pos', 1);
        observeProperty('duration', 2);
        observeProperty('pause', 3);
        observeProperty('volume', 4);
        observeProperty('speed', 5);
        observeProperty('mute', 6);
        observeProperty('filename', 7);
        observeProperty('path', 9);
        sendCommand(['enable_event', 'client-message']);
        if (audioOnly) observeProperty('eof-reached', 8);
        if (!audioOnly && currentPlaybackPath) {
          const status = getVideoStatusByPath(currentPlaybackPath);
          sendCommand(['script-message-to', 'osc', 'medianest-set-favorited', status?.favorited ? '1' : '0']);
        }
        if (!audioOnly) {
          const currentIndex = currentPlaylistPaths.indexOf(videoPath);
          const rest = currentIndex >= 0
            ? currentPlaylistPaths.slice(currentIndex + 1).concat(currentPlaylistPaths.slice(0, currentIndex))
            : currentPlaylistPaths.filter((path) => path !== videoPath);
          // append 只加入播放列表，不改变当前正在播放的文件；append-play
          // 会立即切换到追加项，导致用户点选的视频被后续条目覆盖。
          for (const path of rest) sendCommand(['loadfile', path, 'append']);
          writeRuntimeLog(`[mpv-playlist-append] current=${videoPath} appended=${rest.length}`);
        }
        // 从上次离开的位置继续播放；接近结尾或已完成的内容从头开始，
        // 避免用户每次打开都落在最后一帧或 EOF 无画面。
        if (currentPlaybackPath) {
          preparePlaybackRestore(currentPlaybackPath, expectedProcess);
        }
        finish(true);
      });

      sock.on('error', () => {
        if (settled || activeSocket !== sock) return;
        sock.destroy();
        activeSocket = null;
        if (attempts < 50) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            tryConnect();
          }, 100); // 每 100ms 重试，最多 5 秒
        } else {
          console.error('[mpv] IPC connect timeout');
          finish(false);
        }
      });
    };
    tryConnect();
  });
}
// 处理 mpv 返回的 JSON 消息
function setupIpcListeners(sock: net.Socket, expectedProcess: ChildProcess, expectedSocketPath: string) {
  let buffer = '';
  sock.on('data', (chunk) => {
    // 切换媒体时，旧 mpv 可能还有一小段待处理输出；不能让它污染新媒体的断点。
    if (mpvProcess !== expectedProcess || socketPath !== expectedSocketPath || ipcSocket !== sock) return;
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        handleMpvMessage(msg);
      } catch {
        // ignore malformed
      }
    }
  });

  sock.on('close', () => {
    console.log('[mpv] IPC closed');
    if (ipcSocket !== sock) return;
    // Windows 上 mpv 退出时通常先关闭 IPC 管道，再触发 child_process exit；
    // 此时 exitCode 可能已经有值，但最后一条 time-pos 仍应落盘。
    const isCurrentProcess = mpvProcess === expectedProcess && socketPath === expectedSocketPath;
    if (isCurrentProcess) {
      writeRuntimeLog(`[mpv-ipc-close-persist] position=${currentPlaybackPosition} duration=${currentPlaybackDuration ?? 'unknown'}`);
      persistCurrentPlayback(true);
    }
    ipcSocket = null;
    playbackIpcConnected = false;
    // 进程退出或显式 stop 时由对应路径负责清理；这里只处理仍存活但
    // IPC 已断开的异常状态，避免界面继续显示一个无法控制的播放器。
    if (!isCurrentProcess || expectedProcess.exitCode !== null) return;
    if (mpvPlacementTimer) {
      clearTimeout(mpvPlacementTimer);
      mpvPlacementTimer = null;
    }
    unregisterMpvWallpaperShortcut();
    mpvProcess = null;
    resetCurrentPlayback();
    setPlaybackIoActive(false);
    getWin()?.webContents.send('mpv-stopped');
    void terminateProcessTree(expectedProcess).catch((error) => {
      console.warn('[mpv] failed to stop process after IPC disconnect:', error);
    });
  });
}

// 分发 mpv 的事件
function handleMpvMessage(msg: any) {
  const mainWindow = getWin();
  if (msg.request_id != null && msg.request_id === playbackRestoreRequestId) {
    writeRuntimeLog(`[mpv-resume-ack] requestId=${msg.request_id} error=${msg.error ?? 'none'} data=${msg.data ?? ''}`);
  }
  if (msg.error && msg.request_id != null && msg.error !== 'success') {
    console.warn('[mpv] command failed:', msg.request_id, msg.error, msg.data ?? '');
    writeRuntimeLog(`[mpv-command-error] requestId=${msg.request_id} error=${msg.error} command=${JSON.stringify(msg.command ?? '')}`);
  }
  if (msg.event === 'file-loaded') {
    const current = mpvProcess;
    if (current) {
      writeRuntimeLog('[mpv-file-loaded]');
      if (playbackRestorePending) {
        issuePlaybackRestore(current);
      } else if (currentPlaybackPath && !isAudioFile(currentPlaybackPath)) {
        // 切曲到已播完或无断点的视频时，确保解除 --keep-open=always 遗留的暂停状态，立刻出画面。
        setProperty('pause', 'no');
      }
    }
    return;
  }
  if (msg.event === 'client-message' && Array.isArray(msg.args)) {
    const command = msg.args[0];
    if (command === 'medianest-toggle-favorite' && currentPlaybackPath) {
      const info = getVideoStatusByPath(currentPlaybackPath);
      if (info) {
        const res = toggleFavorite(info.id);
        sendCommand(['script-message-to', 'osc', 'medianest-set-favorited', res.favorited ? '1' : '0']);
        sendCommand(['show-text', res.favorited ? '♥ 已收藏' : '♡ 已取消收藏', 1600]);
      }
      return;
    }
    if (command === 'medianest-mark-delete' && currentPlaybackPath) {
      const info = getVideoStatusByPath(currentPlaybackPath);
      if (info) {
        if (!info.marked) toggleMarkedForDeletion(info.id);
        sendCommand(['show-text', '已移入回收站', 1600]);
        if (currentPlaylistPaths.length > 1) {
          sendCommand(['script-message-to', 'osc', 'next-item']);
        } else {
          sendCommand(['quit']);
        }
      }
      return;
    }
  }
  if (msg.event === 'end-file') {
    if (msg.reason === 'eof' && currentPlaybackPath && !playbackPersistSuppressed) {
      try {
        savePlaybackProgress(
          currentPlaybackPath,
          currentPlaybackDuration ?? currentPlaybackPosition,
          currentPlaybackDuration,
          true,
        );
      } catch (error) {
        console.warn('[mpv] failed to persist completed playback:', error);
      }
    }
    return;
  }
  if (msg.event === 'property-change') {
    switch (msg.name) {
      case 'eof-reached':
        // keep-open=always holds the audio file open at EOF. The React music
        // queue owns advancement, shuffle and repeat for audio playback.
        if (msg.data === true && currentPlaybackPath && isAudioFile(currentPlaybackPath)) {
          if (!playbackPersistSuppressed) {
            try {
              savePlaybackProgress(currentPlaybackPath, currentPlaybackDuration ?? currentPlaybackPosition, currentPlaybackDuration, true);
            } catch (error) {
              console.warn('[mpv] failed to persist completed audio:', error);
            }
          }
          mainWindow?.webContents.send('mpv-ended');
        }
        break;
      case 'filename':
        if (typeof msg.data === 'string' && msg.data.length > 0) {
          // 窗口标题同时用于 mpv 原生标题栏和 OSC 标题。启动时使用唯一标题
          // 便于定位窗口，媒体切换后改成当前文件名，避免标题停留在固定标识。
          setProperty('title', msg.data);
        }
        break;
      case 'path':
        if (typeof msg.data === 'string' && msg.data.length > 0) {
          const switched = currentPlaybackPath != null && currentPlaybackPath.toLowerCase() !== msg.data.toLowerCase();
          if (switched) {
            // 切到下一部前先保存上一部的断点，再为新视频重新计算断点（已播完则从 0 开始）。
            persistCurrentPlayback(true);
          }
          currentPlaybackPath = msg.data;
          if (switched && mpvProcess) {
            preparePlaybackRestore(msg.data, mpvProcess);
          }
          const status = getVideoStatusByPath(msg.data);
          sendCommand(['script-message-to', 'osc', 'medianest-set-favorited', status?.favorited ? '1' : '0']);
        }
        break;
      case 'time-pos':
        if (msg.data != null) {
          const position = Number(msg.data);
          if (Number.isFinite(position) && position >= 0) {
            playbackLatestObservedPosition = position;
            if (playbackRestorePending && playbackRestoreTarget != null) {
              // MPV 通常会先回传一次初始 0，再回传 seek 后的位置。
              // 恢复完成前只更新 UI，不要让这条旧事件覆盖数据库断点。
              const target = playbackRestoreTarget;
              const reachedTarget = position >= Math.max(0, target - 1.5)
                && position <= target + 5;
              if (reachedTarget) {
                currentPlaybackPosition = position;
                playbackRestorePending = false;
                playbackRestoreTarget = null;
                playbackRestoreIssued = false;
                playbackRestoreRequestId = null;
                clearPlaybackRestoreTimer();
                persistCurrentPlayback(true);
              } else if (!playbackRestoreIssued) {
                currentPlaybackPosition = position;
              }
            } else {
              if (
                playbackPersistSuppressed
                && playbackSuppressedAtPosition != null
                && Math.abs(position - playbackSuppressedAtPosition) >= 1
              ) {
                playbackPersistSuppressed = false;
                playbackSuppressedAtPosition = null;
              }
              currentPlaybackPosition = position;
              persistCurrentPlayback();
            }
          }
          mainWindow?.webContents.send('mpv-timeposition', msg.data);
        }
        break;
      case 'duration':
        if (msg.data != null) {
          const duration = Number(msg.data);
          if (Number.isFinite(duration) && duration > 0) {
            currentPlaybackDuration = duration;
            issuePlaybackRestore(mpvProcess!);
            // 时长事件通常先于第一条 time-pos，确保最近播放记录也带有时长。
            persistCurrentPlayback();
          }
          mainWindow?.webContents.send('mpv-duration', msg.data);
        }
        break;
      case 'pause':
        mainWindow?.webContents.send('mpv-paused', msg.data);
        break;
      case 'volume':
        console.log('[mpv] property-change volume:', msg.data);
        if (msg.data != null) {
          mainWindow?.webContents.send('mpv-volume', msg.data);
          // 用户在 mpv 中调整音量时，立即持久化到设置
          const volumeValue = String(Math.round(msg.data));
          console.log('[main] saving volume to settings:', volumeValue);
          setSetting('playerVolume', volumeValue);
          console.log('[main] volume saved successfully');
        }
        break;
      case 'speed':
        console.log('[mpv] property-change speed:', msg.data);
        if (msg.data != null) {
          mainWindow?.webContents.send('mpv-speed', msg.data);
          // 用户在 mpv 中调整速度时，立即持久化到设置
          const speedValue = String(msg.data);
          console.log('[main] saving speed to settings:', speedValue);
          setSetting('playerSpeed', speedValue);
          console.log('[main] speed saved successfully');
        }
        break;
      case 'mute':
        console.log('[mpv] property-change mute:', msg.data);
        if (msg.data != null) {
          mainWindow?.webContents.send('mpv-mute', !!msg.data);
          // 静音状态变化时，单独保存 mute 设置
          const muteValue = msg.data ? 'yes' : 'no';
          console.log('[main] saving mute to settings:', muteValue);
          setSetting('playerMute', muteValue);
          console.log('[main] mute state saved successfully');
        }
        break;
    }
  }
}

// 发送命令给 mpv
function sendCommand(command: any[]): number | null {
  if (!ipcSocket) return null;
  const id = ++requestId;
  const msg = JSON.stringify({ command, request_id: id }) + '\n';
  ipcSocket.write(msg);
  return id;
}

// 订阅属性
function observeProperty(name: string, id: number) {
  sendCommand(['observe_property', id, name]);
}

// 设置属性
function setProperty(name: string, value: any) {
  console.log('[mpv] set_property:', name, '=', value);
  sendCommand(['set_property', name, value]);
}

function cancelPlaybackRestore() {
  if (!playbackRestorePending && playbackRestoreTarget == null) return;
  playbackRestorePending = false;
  playbackRestoreTarget = null;
  clearPlaybackRestoreTimer();
}

// ---------- 播放控制（供 main.ts 的 IPC handler 薄转发） ----------

export function togglePause() {
  sendCommand(['cycle', 'pause']);
}

export function seek(seconds: number) {
  clearRelativeSeek();
  cancelPlaybackRestore();
  sendCommand(['seek', seconds, 'absolute']);
}

export function seekRelative(seconds: number) {
  if (!Number.isFinite(seconds) || seconds === 0) return;
  cancelPlaybackRestore();
  pendingRelativeSeek += seconds;
  if (relativeSeekTimer) clearTimeout(relativeSeekTimer);
  relativeSeekTimer = setTimeout(() => {
    relativeSeekTimer = null;
    const delta = pendingRelativeSeek;
    pendingRelativeSeek = 0;
    if (delta !== 0) sendCommand(['seek', delta, 'relative+keyframes']);
  }, RELATIVE_SEEK_DEBOUNCE_MS);
}

export function setVolume(volume: number) {
  console.log('[ipc] set-volume:', volume);
  setProperty('volume', volume);
}

export function setMute(muted: boolean) {
  setProperty('mute', muted ? 'yes' : 'no');
}

export function setSpeed(speed: number) {
  setProperty('speed', speed);
}

// ---------- 壁纸目录与截帧 ----------

// 壁纸目录（userData/wallpapers）：存放「视频截帧设为背景」保存的图片
function getWallpaperDir(): string {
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

// mpv 截帧设为背景：mpv 全屏时占据 OS 焦点，用全局快捷键触发
async function captureMpvFrameToWallpaper() {
  const processAtStart = mpvProcess;
  const socketAtStart = ipcSocket;
  const titleAtStart = currentMpvWindowTitle;
  if (!processAtStart || !socketAtStart || socketAtStart.destroyed || mpvScreenshotBusy) return;
  mpvScreenshotBusy = true;
  let file: string | null = null;
  let delivered = false;
  try {
    const dir = getWallpaperDir();
    file = join(dir, `frame-${Date.now()}.jpg`);
    // 只截视频画面（不含 OSD/字幕）到指定文件
    if (mpvProcess !== processAtStart || ipcSocket !== socketAtStart || currentMpvWindowTitle !== titleAtStart) return;
    const msg = JSON.stringify({
      command: ['screenshot-to-file', file, 'video'],
      request_id: ++requestId,
    }) + '\n';
    socketAtStart.write(msg);
    // mpv 异步写盘，轮询等待文件出现
    let ok = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      if (mpvProcess !== processAtStart || ipcSocket !== socketAtStart || currentMpvWindowTitle !== titleAtStart) return;
      if (existsSync(file)) { ok = true; break; }
    }
    if (!ok) return;
    if (mpvProcess !== processAtStart || ipcSocket !== socketAtStart || currentMpvWindowTitle !== titleAtStart) return;
    const data = readFileSync(file);
    const dataUrl = `data:image/jpeg;base64,${data.toString('base64')}`;
    getWin()?.webContents.send('wallpaper-captured', { path: file, dataUrl });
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

function registerMpvWallpaperShortcut(accelerator = getPlayerShortcuts().wallpaper) {
  if (!accelerator) return;
  try {
    if (globalShortcut.register(accelerator, () => { void captureMpvFrameToWallpaper(); })) wallpaperAccelerator = accelerator;
  } catch (e) { console.error('[wallpaper] register shortcut failed:', e); }
}

function unregisterMpvWallpaperShortcut() {
  if (wallpaperAccelerator) globalShortcut.unregister(wallpaperAccelerator);
  wallpaperAccelerator = null;
}

const replacedShortcutKeys = new Set<string>();
export function applyPlayerShortcuts(bindings: ShortcutMap, previous: ShortcutMap) {
  ensureMpvInputConfig(app.getPath('userData'), bindings);
  if (!ipcSocket || ipcSocket.destroyed) return false;
  // Clear all previous custom keys before activating the new section.
  for (const action of SHORTCUT_ACTIONS) if (previous[action.id]) replacedShortcutKeys.add(mpvShortcut(previous[action.id]));
  const oldKeys = [...replacedShortcutKeys].map(key => key + ' ignore');
  sendCommand(['define-section', 'medianest-shortcuts', [...oldKeys, buildMpvInputConfig(bindings)].join('\n'), 'force']);
  sendCommand(['enable-section', 'medianest-shortcuts', 'allow-hide-cursor+allow-vo-dragging']);
  unregisterMpvWallpaperShortcut();
  if (mpvProcess && !isAudioFile(currentPlaybackPath ?? '')) registerMpvWallpaperShortcut(bindings.wallpaper);
  return true;
}

async function stopMpvInternal() {
  unregisterMpvWallpaperShortcut();
  if (mpvPlacementTimer) {
    clearTimeout(mpvPlacementTimer);
    mpvPlacementTimer = null;
  }
  // 先保存缓存中的最后位置，再断开 socket/结束进程。
  persistCurrentPlayback(true);
  const processToStop = mpvProcess;
  const socketToStop = ipcSocket;
  // 先从全局状态摘除，旧进程的 exit/error 事件不会清理或通知新播放任务。
  if (mpvProcess === processToStop) mpvProcess = null;
  if (ipcSocket === socketToStop) ipcSocket = null;
  playbackIpcConnected = false;
  resetCurrentPlayback();
  if (socketToStop) {
    socketToStop.destroy();
  }
  if (processToStop) {
    console.log('[mpv] Stopping...');
    await terminateProcessTree(processToStop);
  }
  setPlaybackIoActive(false);
}

export function stopMpv(): Promise<void> {
  return enqueuePlaybackOperation(stopMpvInternal);
}
