# Optional External Media Tools

This directory is packaged into `resources/media-tools/` by `electron-builder`.

- Optional local HEVC-enabled `ffmpeg.exe` binaries can be placed under `media-tools/hevc/ffmpeg.exe` for hardware/software HEVC merge and compression acceleration.
- Large binaries under `media-tools/hevc/` are ignored by Git (`.gitignore`) and are not required for building or running MediaNest; when absent, MediaNest automatically falls back to `FFMPEG_BIN`, WinGet FFmpeg installations, or `ffmpeg` on `PATH`.
