# Bundled External Media Tools

This directory is packaged into `resources/media-tools/` by `electron-builder`.

- `media-tools/mpv/`: Windows x64 portable `mpv.exe` + runtime DLLs (`d3dcompiler_43.dll`) and license.
- `media-tools/ffmpeg/bin/`: Windows x64 `ffmpeg.exe` + `ffprobe.exe` (with `libx264` / `libx265` / NVENC / QSV / AMF support) and any shared DLLs.
- Large binaries under `media-tools/mpv/`, `media-tools/ffmpeg/`, and legacy `media-tools/hevc/` are ignored by Git (`.gitignore`).
- Run `npm run prepare:tools` locally (copies & verifies from local tools, or pass `--download` to fetch official Windows x64 releases) before `npm run dist`.
- When bundled binaries are absent in development, MediaNest automatically falls back to `MPV_BIN` / `FFMPEG_BIN` / `FFPROBE_BIN`, WinGet/standard Windows paths, or `PATH`.
