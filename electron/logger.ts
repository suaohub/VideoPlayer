import { app, BrowserWindow } from 'electron';
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const MAX_LOG_BYTES = 5 * 1024 * 1024;
let logDirPath = '';
let crashHandlersInstalled = false;

export function getLogDir(): string {
  if (!logDirPath) {
    logDirPath = join(app.getPath('userData'), 'logs');
  }
  return logDirPath;
}

function getMainLogFile(): string {
  return join(getLogDir(), 'main.log');
}

function formatError(value: unknown): string {
  if (value instanceof Error) {
    return value.stack || `${value.name}: ${value.message}`;
  }
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function rotateIfNeeded(logFile: string): void {
  try {
    if (!existsSync(logFile)) return;
    const info = statSync(logFile);
    if (info.size < MAX_LOG_BYTES) return;
    const prevFile = join(getLogDir(), 'main.prev.log');
    if (existsSync(prevFile)) {
      unlinkSync(prevFile);
    }
    renameSync(logFile, prevFile);
  } catch {
    // best effort rotation
  }
}

function writeLogLine(level: 'INFO' | 'WARN' | 'ERROR', scope: string, message: string, detail?: unknown): void {
  try {
    const dir = getLogDir();
    mkdirSync(dir, { recursive: true });
    const logFile = getMainLogFile();
    rotateIfNeeded(logFile);
    const ts = new Date().toISOString();
    const extra = detail === undefined ? '' : `\n  ${formatError(detail).replace(/\n/g, '\n  ')}`;
    appendFileSync(logFile, `[${ts}] [${level}] [${scope}] ${message}${extra}\n`, 'utf8');
  } catch {
    // avoid cascading failures when disk is full or unavailable
  }
}

export function logInfo(scope: string, message: string, detail?: unknown): void {
  writeLogLine('INFO', scope, message, detail);
}

export function logWarn(scope: string, message: string, detail?: unknown): void {
  console.warn(`[${scope}]`, message, ...(detail === undefined ? [] : [detail]));
  writeLogLine('WARN', scope, message, detail);
}

export function logError(scope: string, message: string, detail?: unknown): void {
  console.error(`[${scope}]`, message, ...(detail === undefined ? [] : [detail]));
  writeLogLine('ERROR', scope, message, detail);
}

export function installProcessCrashHandlers(): void {
  if (crashHandlersInstalled) return;
  crashHandlersInstalled = true;

  logInfo('app', `MediaNest v${app.getVersion()} starting on ${process.platform} (${process.arch})`);

  process.on('uncaughtException', (error) => {
    logError('process', 'Uncaught exception in main process', error);
  });

  process.on('unhandledRejection', (reason) => {
    logError('process', 'Unhandled promise rejection in main process', reason);
  });

  app.on('child-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      logError('electron', `Child process gone: ${details.type} (${details.reason})`, details);
    }
  });
}

export function attachWindowCrashHandlers(win: BrowserWindow): void {
  win.webContents.on('render-process-gone', (_event, details) => {
    logError('renderer', `Renderer process gone (${details.reason})`, details);
  });
  win.webContents.on('unresponsive', () => {
    logWarn('renderer', 'Main window became unresponsive');
  });
  win.webContents.on('responsive', () => {
    logInfo('renderer', 'Main window recovered responsiveness');
  });
}
