import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { getThumbnailDir, resolveBinary } from './thumbnail';
import { comicImageUrl, isAudioFile, isImageFile } from './media';

const pending = new Map<string, Promise<string | null>>();

export function getMusicArtwork(filePath: string): Promise<string | null> {
  if (!isAudioFile(filePath)) return Promise.resolve(null);
  const existing = pending.get(filePath);
  if (existing) return existing;
  const request = loadArtwork(filePath).catch(() => null);
  pending.set(filePath, request);
  // Keep a bounded session cache, including files without embedded pictures.
  if (pending.size > 150) pending.delete(pending.keys().next().value!);
  return request;
}

async function loadArtwork(filePath: string): Promise<string | null> {
  const info = await stat(filePath);
  const entries = await readdir(dirname(filePath), { withFileTypes: true });
  const cover = entries.find(entry => entry.isFile() && isImageFile(entry.name) && /^(cover|folder|front|封面|专辑)\./i.test(entry.name));
  if (cover) return comicImageUrl(join(dirname(filePath), cover.name));
  const digest = createHash('sha1').update(filePath + info.mtimeMs + info.size).digest('hex');
  const directory = getThumbnailDir();
  const output = join(directory, 'music-' + digest + '.jpg');
  if (await stat(output).then(value => value.size > 0, () => false)) return 'thumb://' + basename(output);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, 'music-' + randomUUID() + '.jpg');
  try {
    await new Promise<void>((resolve, reject) => execFile(resolveBinary('ffmpeg'), [
      '-v', 'error', '-nostdin', '-i', filePath, '-map', '0:v:0', '-frames:v', '1', '-an',
      '-vf', "scale='min(1000,iw)':-1", '-q:v', '2', '-y', temporary,
    ], { windowsHide: true, timeout: 8000 }, error => error ? reject(error) : resolve()));
    if (!(await stat(temporary)).size) return null;
    await rename(temporary, output);
    return 'thumb://' + basename(output);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
