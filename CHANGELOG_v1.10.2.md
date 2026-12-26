# MediaNest 1.10.2

## 外部依赖一体化内置打包（开箱即用）
- **完整内置 `mpv` + `FFmpeg` + `ffprobe`**：统一将 Windows x64 便携版 `mpv.exe`（含 `d3dcompiler_43.dll`）与 `ffmpeg.exe` / `ffprobe.exe`（含 `libx264` / `libx265` / NVENC / QSV / AMF 硬编硬解）打入 `resources/media-tools/`，换机安装后零外部环境配置直接可用；移除旧版重复的 `media-tools/hevc/` 单文件。
- **内置优先解析器与灵活覆盖**：升级 `electron/mediaTools.ts` 与 `electron/mpvHelpers.ts`，按「环境变量（`MPV_BIN` / `FFMPEG_BIN` / `FFPROBE_BIN`）→ 应用内置 `resources/media-tools/` → 系统安装路径 / `PATH`」顺序解析，同时兼容开发态回退与定制替换。
- **一键准备脚本与 CI 联动**：新增 `scripts/prepare-media-tools.mjs`（支持本地自动整理校验及 `--download` 在线拉取，并纳入 `npm run prepare:tools` / `npm run dist` 及 `.github/workflows/ci.yml` 发版流程）；二进制目录由 `.gitignore` 忽略不污染仓库。
- **健康中心工具链诊断与测试**：新增 `src/components/MediaToolchainCard.tsx`，在「健康中心 → 核心媒体工具链」实时展示 `mpv` / `ffmpeg` / `ffprobe` 的来源、版本号与路径；新增单元测试 `scripts/test-media-tools.mjs`（`npm run test:tools`）并纳入 `test:ci`。
