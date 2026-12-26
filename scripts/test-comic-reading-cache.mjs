import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-comic-reading-cache-'));

function resolveTool(envKey, binaryName) {
  const fromEnv = process.env[envKey]?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const bundled = join(root, 'media-tools', 'ffmpeg', 'bin', `${binaryName}.exe`);
  if (existsSync(bundled)) return bundled;
  return binaryName;
}

const resolvedFfmpeg = resolveTool('FFMPEG_BIN', 'ffmpeg');
const resolvedFfprobe = resolveTool('FFPROBE_BIN', 'ffprobe');

try {
  const bundled = await build({
    absWorkingDir: root,
    entryPoints: ['electron/comicReadingCache.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [{
      name: 'comic-cache-runtime',
      setup(builder) {
        builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'comic-cache-electron' }));
        builder.onLoad({ filter: /.*/, namespace: 'comic-cache-electron' }, () => ({
          contents: 'export const app = { getPath: () => globalThis.comicCacheUserData };',
        }));
        builder.onResolve({ filter: /^\.\/media$/ }, () => ({ path: 'media', namespace: 'comic-cache-media' }));
        builder.onLoad({ filter: /^media$/, namespace: 'comic-cache-media' }, () => ({
          contents: `import { extname } from 'node:path';
            export const isImageFile = path => ['.jpg','.jpeg','.png','.webp','.gif','.bmp','.avif'].includes(extname(path).toLowerCase());
            export const isComicArchiveFile = path => ['.cbz','.zip'].includes(extname(path).toLowerCase());
            export const comicImageUrl = path => 'comic:///' + encodeURIComponent(path.replace(/\\\\/g, '/'));`,
        }));
        builder.onResolve({ filter: /^\.\/mediaTools$/ }, () => ({ path: 'media-tools', namespace: 'comic-cache-tools' }));
        builder.onLoad({ filter: /^media-tools$/, namespace: 'comic-cache-tools' }, () => ({
          contents: `export const resolveBinary = name => name === 'ffmpeg' ? ${JSON.stringify(resolvedFfmpeg)} : name === 'ffprobe' ? ${JSON.stringify(resolvedFfprobe)} : name;`,
        }));
      },
    }],
  });
  globalThis.comicCacheUserData = directory;
  const module = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const source = join(directory, 'chapter', 'page 01.jpg');
  const small = join(directory, 'chapter', 'small.png');
  const animated = join(directory, 'chapter', 'animated.gif');
  const invalid = join(directory, 'chapter', 'invalid.jpg');
  const generated = join(directory, 'chapter', 'generated.jpg');
  const ffmpeg = resolvedFfmpeg;
  const ffprobe = resolvedFfprobe;

  await mkdir(dirname(source), { recursive: true });
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=3200x4800', '-frames:v', '1', '-q:v', '1', '-y', source], { windowsHide: true });
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=white:s=1200x1800', '-frames:v', '1', '-y', small], { windowsHide: true });
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=white:s=1200x1800:d=0.2:r=2', '-y', animated], { windowsHide: true });
  await copyFile(source, generated);
  await writeFile(invalid, 'not an image');

  const [first, concurrent] = await Promise.all([
    module.getComicReadingCache(source),
    module.getComicReadingCache(source),
  ]);
  assert.equal(first, concurrent, 'Concurrent requests should share one cache result');
  assert(first?.startsWith('comic:///'), 'A large page should receive a local cache URL');
  const cachePath = decodeURIComponent(first.slice('comic:///'.length)).replace(/\//g, sep);
  const [originalInfo, cacheInfo] = await Promise.all([stat(source), stat(cachePath)]);
  assert(cacheInfo.size < originalInfo.size, 'The reading cache should reduce bytes read from disk');
  const dimensions = execFileSync(ffprobe, [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', cachePath,
  ], { encoding: 'utf8', windowsHide: true }).trim().split('x').map(Number);
  assert(Math.max(...dimensions) <= 2400, 'The reading cache should cap its longest edge at 2400 pixels');
  assert.equal(await module.getComicReadingCache(source), first, 'A completed cache should be reused');

  const smallResult = await module.getComicReadingCache(small);
  assert.equal(smallResult, null, 'An image that already fits the reading size should use its original');
  assert.equal(await module.getComicReadingCache(animated), null, 'Animated GIF pages should keep their original animation');
  assert.equal(await module.getComicReadingCache(invalid), null, 'An unreadable source should fall back to the original');

  const previousTime = (await stat(source)).mtime;
  await copyFile(generated, source);
  const changedTime = new Date(previousTime.getTime() + 5000);
  await utimes(source, changedTime, changedTime);
  const refreshed = await module.getComicReadingCache(source);
  assert(refreshed && refreshed !== first, 'A changed source file should get a new cache key');
  console.log('PASS Large images are resized on demand, concurrent reads share a cache, and changed/small/animated/invalid sources are handled safely');
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..')
      || !basename(directory).startsWith('medianest-comic-reading-cache-')) throw new Error('Unexpected cache test cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
