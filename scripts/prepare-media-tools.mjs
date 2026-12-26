import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { get as httpsGet } from 'node:https';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const toolsRoot = join(root, 'media-tools');
const mpvTargetDir = join(toolsRoot, 'mpv');
const ffmpegTargetDir = join(toolsRoot, 'ffmpeg');
const ffmpegBinTargetDir = join(ffmpegTargetDir, 'bin');
const legacyHevcDir = join(toolsRoot, 'hevc');

const args = new Set(process.argv.slice(2));
const verifyOnly = args.has('--verify-only');
const forceRefresh = args.has('--force');
const preferDownload = args.has('--download');
const allowDownload = preferDownload || args.has('--allow-download') || process.env.CI === 'true';
const cleanLegacy = args.has('--clean-legacy') || !args.has('--keep-legacy');

function runWhere(exeName) {
  try {
    const out = execFileSync('where.exe', [exeName], { encoding: 'utf8', windowsHide: true });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && existsSync(line));
  } catch {
    return [];
  }
}

function findLocalMpvDir() {
  const candidates = [];
  if (process.env.MPV_BIN && existsSync(process.env.MPV_BIN)) {
    candidates.push(dirname(process.env.MPV_BIN));
  }
  for (const hit of runWhere('mpv.exe')) {
    candidates.push(dirname(hit));
  }
  for (const hit of runWhere('mpv.com')) {
    candidates.push(dirname(hit));
  }
  candidates.push('C:\\Program Files\\MPV Player');
  candidates.push('D:\\DevTools\\mpv');
  if (process.env.LOCALAPPDATA) {
    candidates.push(join(process.env.LOCALAPPDATA, 'Programs', 'mpv'));
  }

  for (const dir of [...new Set(candidates)]) {
    if (!dir || resolve(dir).toLowerCase() === resolve(mpvTargetDir).toLowerCase()) continue;
    if (existsSync(join(dir, 'mpv.exe'))) return dir;
  }
  return null;
}

function findLocalFfmpegBinDir() {
  const candidates = [];
  if (process.env.FFMPEG_BIN && existsSync(process.env.FFMPEG_BIN)) {
    candidates.push(dirname(process.env.FFMPEG_BIN));
  }
  for (const hit of runWhere('ffmpeg.exe')) {
    candidates.push(dirname(hit));
  }
  candidates.push('D:\\DevTools\\ffmpeg\\current\\bin');
  if (process.env.ProgramFiles) {
    candidates.push(join(process.env.ProgramFiles, 'ffmpeg', 'bin'));
  }
  candidates.push('C:\\ffmpeg\\bin');

  for (const dir of [...new Set(candidates)]) {
    if (!dir || resolve(dir).toLowerCase() === resolve(ffmpegBinTargetDir).toLowerCase()) continue;
    if (existsSync(join(dir, 'ffmpeg.exe')) && existsSync(join(dir, 'ffprobe.exe'))) {
      return dir;
    }
  }
  return null;
}

function copyDirClean(targetDir) {
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
}

function stageMpvFromDir(srcDir) {
  copyDirClean(mpvTargetDir);
  copyFileSync(join(srcDir, 'mpv.exe'), join(mpvTargetDir, 'mpv.exe'));
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.dll') || lower === 'license' || lower === 'license.txt' || lower === 'copying') {
      copyFileSync(join(srcDir, entry.name), join(mpvTargetDir, entry.name));
    }
  }
  console.log(`[prepare-tools] Staged mpv from ${srcDir} -> ${mpvTargetDir}`);
}

function stageFfmpegFromBinDir(srcBinDir) {
  copyDirClean(ffmpegTargetDir);
  mkdirSync(ffmpegBinTargetDir, { recursive: true });
  copyFileSync(join(srcBinDir, 'ffmpeg.exe'), join(ffmpegBinTargetDir, 'ffmpeg.exe'));
  copyFileSync(join(srcBinDir, 'ffprobe.exe'), join(ffmpegBinTargetDir, 'ffprobe.exe'));
  for (const entry of readdirSync(srcBinDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.dll')) {
      copyFileSync(join(srcBinDir, entry.name), join(ffmpegBinTargetDir, entry.name));
    }
  }
  const parentDir = dirname(srcBinDir);
  for (const name of ['LICENSE', 'LICENSE.txt', 'README.txt']) {
    const lic = join(parentDir, name);
    if (existsSync(lic)) copyFileSync(lic, join(ffmpegTargetDir, name));
  }
  console.log(`[prepare-tools] Staged ffmpeg+ffprobe from ${srcBinDir} -> ${ffmpegBinTargetDir}`);
}

function downloadFile(url, destination, redirects = 0) {
  if (redirects > 8) return Promise.reject(new Error(`Too many redirects for ${url}`));
  return new Promise((resolvePromise, reject) => {
    const req = httpsGet(url, { headers: { 'User-Agent': 'MediaNest-Build/1.0' } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        downloadFile(nextUrl, destination, redirects + 1).then(resolvePromise, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
        return;
      }
      const out = createWriteStream(destination);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolvePromise(destination)));
      out.on('error', reject);
    });
    req.on('error', reject);
  });
}

function fetchJson(url) {
  return new Promise((resolvePromise, reject) => {
    const headers = {
      'User-Agent': 'MediaNest-Build/1.0',
      Accept: 'application/vnd.github+json',
    };
    const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
    if (token && url.startsWith('https://api.github.com/')) {
      headers.Authorization = `Bearer ${token}`;
    }
    httpsGet(url, { headers }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
        return;
      }
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try { resolvePromise(JSON.parse(raw)); } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

function extractArchive(archivePath, destDir) {
  mkdirSync(destDir, { recursive: true });
  const lower = archivePath.toLowerCase();
  // Prefer 7z (handles both .7z and .zip reliably and avoids Windows PowerShell 5.1 / pwsh 7 PSModulePath Archive conflicts)
  const sevenZipCandidates = ['7z', 'C:\\Program Files\\7-Zip\\7z.exe'];
  for (const bin of sevenZipCandidates) {
    const res = spawnSync(bin, ['x', '-y', `-o${destDir}`, archivePath], { stdio: 'inherit', windowsHide: true });
    if (res.status === 0) return;
  }
  const tarRes = spawnSync('tar.exe', ['-xf', archivePath, '-C', destDir], { stdio: 'inherit', windowsHide: true });
  if (tarRes.status === 0) return;
  if (lower.endsWith('.zip')) {
    for (const shell of ['pwsh', 'powershell.exe']) {
      const res = spawnSync(shell, [
        '-NoProfile', '-Command',
        `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ], { stdio: 'inherit', windowsHide: true });
      if (res.status === 0) return;
    }
  }
  throw new Error(`Failed to extract ${archivePath} (7z, tar, and Expand-Archive all failed)`);
}

function findFileRecursive(dir, filenameLower) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === filenameLower) return full;
    if (entry.isDirectory()) {
      const nested = findFileRecursive(full, filenameLower);
      if (nested) return nested;
    }
  }
  return null;
}

async function downloadAndStageFfmpeg() {
  const url = process.env.FFMPEG_DOWNLOAD_URL || 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
  const workDir = join(tmpdir(), `medianest-ffmpeg-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const archive = join(workDir, basename(new URL(url).pathname) || 'ffmpeg.zip');
  try {
    console.log(`[prepare-tools] Downloading FFmpeg from ${url} ...`);
    await downloadFile(url, archive);
    const extracted = join(workDir, 'extracted');
    extractArchive(archive, extracted);
    const found = findFileRecursive(extracted, 'ffmpeg.exe');
    if (!found) throw new Error('ffmpeg.exe not found inside downloaded archive');
    stageFfmpegFromBinDir(dirname(found));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function downloadAndStageMpv() {
  let url = process.env.MPV_DOWNLOAD_URL || '';
  if (!url) {
    console.log('[prepare-tools] Querying latest mpv Windows x64 portable release...');
    const releaseEndpoints = [
      'https://api.github.com/repos/zhongfly/mpv-winbuild/releases/latest',
      'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest',
    ];
    let lastError = null;
    for (const endpoint of releaseEndpoints) {
      try {
        const release = await fetchJson(endpoint);
        const asset = (release.assets || []).find((a) => /^mpv-x86_64-\d+.*\.7z$/i.test(a.name) && !/v3/i.test(a.name))
          || (release.assets || []).find((a) => /^mpv-x86_64-.*\.7z$/i.test(a.name) && !/^mpv-dev-/i.test(a.name));
        if (asset?.browser_download_url) {
          url = asset.browser_download_url;
          break;
        }
      } catch (error) {
        lastError = error;
        console.warn(`[prepare-tools] ${endpoint} failed: ${error.message}`);
      }
    }
    if (!url) throw lastError || new Error('Could not find mpv x86_64 release asset');
  }
  const workDir = join(tmpdir(), `medianest-mpv-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const archive = join(workDir, basename(new URL(url).pathname) || 'mpv.7z');
  try {
    console.log(`[prepare-tools] Downloading mpv from ${url} ...`);
    await downloadFile(url, archive);
    const extracted = join(workDir, 'extracted');
    extractArchive(archive, extracted);
    const found = findFileRecursive(extracted, 'mpv.exe');
    if (!found) throw new Error('mpv.exe not found inside downloaded archive');
    stageMpvFromDir(dirname(found));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function verifyStagedTools() {
  const mpvExe = join(mpvTargetDir, 'mpv.exe');
  const ffmpegExe = join(ffmpegBinTargetDir, 'ffmpeg.exe');
  const ffprobeExe = join(ffmpegBinTargetDir, 'ffprobe.exe');

  for (const file of [mpvExe, ffmpegExe, ffprobeExe]) {
    if (!existsSync(file)) throw new Error(`Missing staged binary: ${file}`);
  }

  const mpvVer = execFileSync(mpvExe, ['--version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0];
  const ffmpegVer = execFileSync(ffmpegExe, ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0];
  const ffprobeVer = execFileSync(ffprobeExe, ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0];
  const encoders = execFileSync(ffmpegExe, ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true });
  if (!encoders.includes('libx264') || !encoders.includes('libx265')) {
    throw new Error('Staged ffmpeg.exe is missing required libx264/libx265 encoders');
  }

  const totalBytes = [mpvTargetDir, ffmpegTargetDir].reduce((sum, dir) => {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).reduce((acc, ent) => {
      const p = join(d, ent.name);
      return acc + (ent.isDirectory() ? walk(p) : statSync(p).size);
    }, 0);
    return sum + walk(dir);
  }, 0);

  console.log(`[verify-tools] OK mpv:     ${mpvVer}`);
  console.log(`[verify-tools] OK ffmpeg:  ${ffmpegVer}`);
  console.log(`[verify-tools] OK ffprobe: ${ffprobeVer}`);
  console.log(`[verify-tools] OK codecs:  libx264 + libx265 verified`);
  console.log(`[verify-tools] Total staged size: ${(totalBytes / (1024 * 1024)).toFixed(1)} MB`);
}

async function main() {
  if (verifyOnly) {
    verifyStagedTools();
    return;
  }

  const hasMpv = existsSync(join(mpvTargetDir, 'mpv.exe'));
  const hasFfmpeg = existsSync(join(ffmpegBinTargetDir, 'ffmpeg.exe')) && existsSync(join(ffmpegBinTargetDir, 'ffprobe.exe'));

  if (forceRefresh || !hasMpv) {
    const localMpv = preferDownload ? null : findLocalMpvDir();
    if (localMpv) {
      stageMpvFromDir(localMpv);
    } else if (allowDownload) {
      await downloadAndStageMpv();
    } else {
      throw new Error('Local mpv.exe not found. Re-run with --download or install mpv first.');
    }
  } else {
    console.log('[prepare-tools] Bundled mpv already present (use --force to refresh).');
  }

  if (forceRefresh || !hasFfmpeg) {
    const localFfmpeg = preferDownload ? null : findLocalFfmpegBinDir();
    if (localFfmpeg) {
      stageFfmpegFromBinDir(localFfmpeg);
    } else if (allowDownload) {
      await downloadAndStageFfmpeg();
    } else {
      throw new Error('Local ffmpeg.exe + ffprobe.exe not found. Re-run with --download or install FFmpeg first.');
    }
  } else {
    console.log('[prepare-tools] Bundled ffmpeg+ffprobe already present (use --force to refresh).');
  }

  verifyStagedTools();

  if (cleanLegacy && existsSync(legacyHevcDir)) {
    rmSync(legacyHevcDir, { recursive: true, force: true });
    console.log('[prepare-tools] Removed legacy redundant media-tools/hevc/ directory.');
  }
}

await main();
