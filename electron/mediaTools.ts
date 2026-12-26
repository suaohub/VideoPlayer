import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { MediaToolInfo, MediaToolName, MediaToolSource, MediaToolchainStatus } from '../src/types';

type FfmpegBinaryName = 'ffmpeg' | 'ffprobe';

interface ResolvedTool {
  path: string;
  source: MediaToolSource;
}

const resolvedCache = new Map<MediaToolName, ResolvedTool>();

const DEFAULT_WINDOWS_MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';

export function clearMediaToolsCache(): void {
  resolvedCache.clear();
}

function getResourcesPath(): string | undefined {
  return (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
}

function findWinGetFfmpegBinary(exeName: string): string | null {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;

  // WinGet creates shims under Microsoft\WinGet\Links when available.
  const wingetLink = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exeName);
  if (fs.existsSync(wingetLink)) return wingetLink;

  // Fallback: dynamically scan WinGet FFmpeg package directories instead of hardcoding a user/version path.
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  let packageDirs: fs.Dirent[];
  try {
    packageDirs = fs.readdirSync(packagesDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const ffmpegPackages = packageDirs
    .filter((entry) => entry.isDirectory() && /^(?:Gyan|BtbN)\.FFmpeg/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  for (const pkgName of ffmpegPackages) {
    const pkgPath = path.join(packagesDir, pkgName);
    const directBin = path.join(pkgPath, 'bin', exeName);
    if (fs.existsSync(directBin)) return directBin;

    let subEntries: fs.Dirent[];
    try {
      subEntries = fs.readdirSync(pkgPath, { withFileTypes: true });
    } catch {
      continue;
    }
    const buildDirs = subEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const buildDir of buildDirs) {
      const candidate = path.join(pkgPath, buildDir, 'bin', exeName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function getBundledFfmpegDirs(): string[] {
  const dirs: string[] = [];
  const resourcesPath = getResourcesPath();
  if (resourcesPath) {
    dirs.push(path.join(resourcesPath, 'media-tools', 'ffmpeg', 'bin'));
    dirs.push(path.join(resourcesPath, 'media-tools', 'hevc'));
    dirs.push(path.join(resourcesPath, 'media-tools'));
  }
  dirs.push(path.join(process.cwd(), 'media-tools', 'ffmpeg', 'bin'));
  dirs.push(path.join(process.cwd(), 'media-tools', 'hevc'));
  return [...new Set(dirs)];
}

function getSystemFfmpegDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.ProgramFiles) {
    dirs.push(path.join(process.env.ProgramFiles, 'ffmpeg', 'bin'));
  }
  dirs.push('C:\\ffmpeg\\bin');
  if (process.env.USERPROFILE) {
    dirs.push(path.join(process.env.USERPROFILE, 'scoop', 'shims'));
  }
  return dirs;
}

function getBundledMpvPaths(): string[] {
  const candidates: string[] = [];
  const resourcesPath = getResourcesPath();
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'media-tools', 'mpv', 'mpv.exe'));
    candidates.push(path.join(resourcesPath, 'media-tools', 'mpv.exe'));
  }
  candidates.push(path.join(process.cwd(), 'media-tools', 'mpv', 'mpv.exe'));
  return [...new Set(candidates)];
}

export function resolveToolInfo(name: MediaToolName): ResolvedTool {
  const envKey = name === 'mpv' ? 'MPV_BIN' : name === 'ffmpeg' ? 'FFMPEG_BIN' : 'FFPROBE_BIN';
  const fromEnv = process.env[envKey]?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) {
    return { path: fromEnv, source: 'env' };
  }

  const cached = resolvedCache.get(name);
  if (cached && (cached.path === name || fs.existsSync(cached.path))) {
    return cached;
  }

  if (process.platform === 'win32') {
    if (name === 'mpv') {
      for (const candidate of getBundledMpvPaths()) {
        if (fs.existsSync(candidate)) {
          const hit: ResolvedTool = { path: candidate, source: 'bundled' };
          resolvedCache.set(name, hit);
          return hit;
        }
      }
      if (fs.existsSync(DEFAULT_WINDOWS_MPV)) {
        const hit: ResolvedTool = { path: DEFAULT_WINDOWS_MPV, source: 'system' };
        resolvedCache.set(name, hit);
        return hit;
      }
    } else {
      const exeName = `${name}.exe`;
      for (const dir of getBundledFfmpegDirs()) {
        const candidate = path.join(dir, exeName);
        if (fs.existsSync(candidate)) {
          const hit: ResolvedTool = { path: candidate, source: 'bundled' };
          resolvedCache.set(name, hit);
          return hit;
        }
      }
      for (const dir of getSystemFfmpegDirs()) {
        const candidate = path.join(dir, exeName);
        if (fs.existsSync(candidate)) {
          const hit: ResolvedTool = { path: candidate, source: 'system' };
          resolvedCache.set(name, hit);
          return hit;
        }
      }
      const wingetCandidate = findWinGetFfmpegBinary(exeName);
      if (wingetCandidate) {
        const hit: ResolvedTool = { path: wingetCandidate, source: 'system' };
        resolvedCache.set(name, hit);
        return hit;
      }
    }
  }

  const fallback: ResolvedTool = { path: name, source: 'system' };
  resolvedCache.set(name, fallback);
  return fallback;
}

export function resolveBinary(name: FfmpegBinaryName): string {
  return resolveToolInfo(name).path;
}

export function resolveMpvBinary(): string {
  return resolveToolInfo('mpv').path;
}

export function resolveHevcFfmpegCandidates(toolRoots: string[]): string[] {
  if (process.platform !== 'win32') return [];
  const uniqueRoots = [...new Set(toolRoots.filter(Boolean))];
  const candidates: string[] = [];
  for (const directory of uniqueRoots) {
    candidates.push(path.join(directory, 'media-tools', 'ffmpeg', 'bin', 'ffmpeg.exe'));
    candidates.push(path.join(directory, 'media-tools', 'hevc', 'ffmpeg.exe'));
  }
  return [...new Set(candidates)].filter((candidate) => fs.existsSync(candidate));
}

function probeBinaryVersion(name: MediaToolName, binPath: string): Promise<{ ok: boolean; version: string | null }> {
  const args = name === 'mpv' ? ['--version'] : ['-version'];
  return new Promise((resolve) => {
    execFile(binPath, args, { windowsHide: true, timeout: 3000, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, version: null });
        return;
      }
      const text = `${stdout || ''}\n${stderr || ''}`.trim();
      const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? null;
      const cleaned = firstLine
        ? firstLine.replace(/\s+Copyright.*$/i, '').trim()
        : null;
      resolve({ ok: true, version: cleaned });
    });
  });
}

export async function inspectMediaToolchain(): Promise<MediaToolchainStatus> {
  clearMediaToolsCache();
  const names: MediaToolName[] = ['mpv', 'ffmpeg', 'ffprobe'];
  const tools: MediaToolInfo[] = await Promise.all(names.map(async (name) => {
    const resolved = resolveToolInfo(name);
    const probe = await probeBinaryVersion(name, resolved.path);
    return {
      name,
      source: probe.ok ? resolved.source : 'missing',
      path: resolved.path,
      available: probe.ok,
      version: probe.version,
    };
  }));
  return {
    checkedAt: Date.now(),
    allBundled: tools.every((t) => t.available && t.source === 'bundled'),
    tools,
  };
}
