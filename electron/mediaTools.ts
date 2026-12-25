import * as fs from 'fs';
import * as path from 'path';

type BinaryName = 'ffmpeg' | 'ffprobe';

const resolvedCache = new Map<BinaryName, string>();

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

function getCommonWindowsCandidateDirs(): string[] {
  const dirs: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    dirs.push(path.join(resourcesPath, 'media-tools', 'ffmpeg', 'bin'));
    dirs.push(path.join(resourcesPath, 'media-tools'));
  }
  dirs.push(path.join(process.cwd(), 'media-tools', 'ffmpeg', 'bin'));
  if (process.env.ProgramFiles) {
    dirs.push(path.join(process.env.ProgramFiles, 'ffmpeg', 'bin'));
  }
  dirs.push('C:\\ffmpeg\\bin');
  if (process.env.USERPROFILE) {
    dirs.push(path.join(process.env.USERPROFILE, 'scoop', 'shims'));
  }
  return dirs;
}

export function resolveBinary(name: BinaryName): string {
  const envKey = name === 'ffmpeg' ? 'FFMPEG_BIN' : 'FFPROBE_BIN';
  const fromEnv = process.env[envKey]?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const cached = resolvedCache.get(name);
  if (cached && (cached === name || fs.existsSync(cached))) {
    return cached;
  }

  const exeName = process.platform === 'win32' ? `${name}.exe` : name;
  if (process.platform === 'win32') {
    for (const dir of getCommonWindowsCandidateDirs()) {
      const candidate = path.join(dir, exeName);
      if (fs.existsSync(candidate)) {
        resolvedCache.set(name, candidate);
        return candidate;
      }
    }
    const wingetCandidate = findWinGetFfmpegBinary(exeName);
    if (wingetCandidate) {
      resolvedCache.set(name, wingetCandidate);
      return wingetCandidate;
    }
  }

  resolvedCache.set(name, name);
  return name;
}

export function resolveHevcFfmpegCandidates(toolRoots: string[]): string[] {
  if (process.platform !== 'win32') return [];
  const uniqueRoots = [...new Set(toolRoots.filter(Boolean))];
  return uniqueRoots
    .map((directory) => path.join(directory, 'media-tools', 'hevc', 'ffmpeg.exe'))
    .filter((candidate) => fs.existsSync(candidate));
}
