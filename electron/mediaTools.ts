import * as fs from 'fs';
import * as path from 'path';

const WINDOWS_FFMPEG_DIR = 'C:\\Users\\sususu\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.1.2-full_build\\bin';

export function resolveBinary(name: 'ffmpeg' | 'ffprobe'): string {
  const fromEnv = process.env[name === 'ffmpeg' ? 'FFMPEG_BIN' : 'FFPROBE_BIN'];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const exe = path.join(WINDOWS_FFMPEG_DIR, `${name}.exe`);
  return fs.existsSync(exe) ? exe : name;
}
