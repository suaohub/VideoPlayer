# MediaNest 开发指南与架构文档（v1.10.1）

> 本文档面向参与或接手开发的工程师。MediaNest 仅面向 **Windows x64**，主路径不维护 macOS/Linux 兼容分支。

## 一、技术栈与构建链路

| 层次 | 选型 | 说明 |
| --- | --- | --- |
| 应用容器 | Electron 31 | 无边框窗口，`contextIsolation: true`，`sandbox: true`，单实例锁 |
| 前端渲染 | React 19 + TypeScript 7 + Vite 8 | 输出至 `dist/renderer/`，`@dnd-kit` 拖拽，`lucide-react` 图标，`opencc-js` 简繁转换 |
| 主进程编译 | esbuild（[electron/build.mjs](file:///d:/CodeStore/VideoPlayer/electron/build.mjs)） | 编译 `electron/main.ts` 与 `electron/preload.ts` 为 CJS（`dist/electron/*.cjs`）并同步 `osc.lua` |
| 本地数据库 | `better-sqlite3`（SQLite WAL + FTS5 trigram） | 主进程独占访问，通过 IPC 向渲染进程提供查询接口 |
| 外部工具链 | mpv / FFmpeg / ffprobe / whisper.cpp | 播放走 mpv JSON IPC；抽帧、合并、压缩、指纹走 FFmpeg；转写按需下载 whisper.cpp |
| 安装包打包 | `electron-builder`（NSIS x64） | 输出至 `release/v<version>/`，`better-sqlite3` 走 `asarUnpack` |

---

## 二、代码目录与模块架构

```text
MediaNest/
├── electron/
│   ├── main.ts                 # 生命周期、窗口创建、单实例锁、自定义协议与 IPC 装配入口
│   ├── preload.ts              # contextBridge 暴露 window.electronAPI
│   ├── ipc/                    # 按业务域拆分的 IPC 处理器注册模块
│   │   ├── context.ts          # 共享 IpcContext、路径白名单与活跃任务引用
│   │   ├── playback.ts         # mpv 播放、快捷键、断点历史、文本/漫画/音乐与音频转文字
│   │   ├── mediaWorkbench.ts   # 视频合并、压缩、双画面对比、查重、片头片尾、文件分析、悬停预览
│   │   ├── organize.ts         # 整理分类 CRUD、空目录清理与全库/目录归档移动
│   │   ├── collections.ts      # 跨目录自定义合集/歌单 CRUD、成员增删与排序
│   │   ├── library.ts          # 导入/刷新、查询、健康中心、缩略图/元数据、收藏与删除/回收站
│   │   └── system.ts           # 窗口控制、偏好读写、统一任务中心、DB 备份恢复、日志与目录监听
│   ├── db.ts / queries.ts / dbBackup.ts
│   ├── queries/                # SQLite 查询领域子模块（shared / playback / organize / collections，由 queries.ts 统一导出）
│   ├── scanner.ts / folderWatcher.ts / pathGuard.ts
│   ├── mpv.ts / mpvHelpers.ts / mpvInput.ts / osc.lua / shortcuts.ts
│   ├── thumbnail.ts / thumbnailQueue.ts / thumbnailFailures.ts / mediaMetadata.ts
│   ├── mediaTools.ts           # FFmpeg/ffprobe 与可选 HEVC FFmpeg 动态探测
│   ├── merge.ts / compress.ts / duplicates.ts / duplicateScanTask.ts / introOutroTrim.ts / introOutroFingerprints.ts / hoverPreview.ts
│   ├── zipReader.ts / epub.ts  # 零依赖纯 Node ZIP/ZIP64 解析与 EPUB 2/3 目录、正文与封面提取
│   ├── comics.ts / comicArchive.ts / comicReadingCache.ts / musicArtwork.ts
│   ├── audioTranscription.ts / audioCaptionTasks.ts
│   └── health.ts / cacheManager.ts / taskManager.ts / logger.ts
├── src/
│   ├── App.tsx                 # 应用主壳、路由视图切换与 React.lazy 按需分包组装（全仓所有 TS/TSX 均 <1,000 行）
│   ├── api.ts / types.ts       # 前端 IPC 封装（含浏览器 UI 预览 Mock 回退与 mockCollections）
│   ├── organizePaths.ts        # 整理目标路径与待整理状态纯函数
│   ├── themes.css              # 全局主题样式入口（按顺序引入 src/styles/ 下 10 个领域样式表）
│   ├── styles/                 # 拆分后的领域 CSS（base / topbar / sidebar / library / video-list / motion-and-chrome 等）
│   ├── hooks/                  # 从 App 抽离的领域状态与业务 Hooks
│   │   ├── useAppBoot.ts               # 冷启动偏好恢复与首屏数据加载编排
│   │   ├── useAppNavigation.ts         # 页面路由、媒体分类、合集/目录跳转与筛选导航
│   │   ├── useCollections.ts           # 跨目录自定义合集与歌单状态、增删改与排序
│   │   ├── useLibrarySelection.ts      # 批量选择、印章分类与视频合并/压缩工作台入口状态
│   │   ├── useLibraryDerivedView.ts    # 当前视图派生列表、整理提示与批量/合并候选集计算
│   │   ├── usePreferences.ts           # 持久化用户偏好、主题切换、壁纸与输出目录
│   │   ├── useThemeInteractiveState.ts # 圣诞与诗意主题互动状态
│   │   ├── useWindowChrome.ts          # 窗口最大化/全屏、侧栏拖拽缩放与移动磁盘轮询
│   │   ├── useLibraryData.ts           # 媒体列表、目录树、全局计数与概览摘要防乱序加载
│   │   ├── useLibraryHealth.ts         # 健康中心诊断、缩略图加速与全速编码探测
│   │   ├── useOrganizeWorkflow.ts      # 整理分类管理、预览与执行整理
│   │   ├── useMergeTasks.ts            # 视频合并任务队列、取消/重试与原片移入回收站
│   │   ├── useBackgroundEvents.ts      # 主进程推送事件统一订阅（导入/缩略图/任务中心/目录监听/字幕）
│   │   └── useLibraryActions.tsx       # 媒体库导入、刷新、播放分发、清理、目录管理与收藏/标删
│   ├── components/             # AppMainView、AppSidebar（含 AppSidebarCollections）、AppOverlays、AppShellBackdrop、CommandPalette（Ctrl+K 全局面板）、TaskCenter（含任务完成后自动关机倒计时）、ThemeFxToolbarControl（顶栏主题氛围气泡）、ShortcutSettings（重构后的分组键帽快捷键配置）、Toolbar、Overview、VideoGrid（含 VideoCard/VideoListRow/VideoGridThumb/VideoGridOverlays 及 categoryTooltip/keyboardNav hooks）、TextReader（含 TextReaderPanels/useTextReaderBookFlip/useTextReaderTts/TextReaderTtsControl）、ComicReader、MusicPlayer（拆出 MiniPlayer/LyricsPanel/QueueDrawer）、FileAnalysis（拆出 Detail/Duplicates）、IntroOutroTrimView（拆出 GroupList/MarkerPanel/AdvancedDrawer/MembersList）、AudioCaptionView（拆出 ConfigSidebar/TrackList）及各懒加载工作台
│   └── masonry.ts / listLayout.ts / spatialNav.ts / treemap.ts / compressAdvice.ts / merge*.ts
├── media-tools/                # 可选外部工具目录（media-tools/hevc/ 由 .gitignore 忽略）
├── scripts/                    # 单元/集成测试运行脚本与辅助工具
└── tests/                      # Electron 与浏览器夹具测试
```

### 关键架构设计原则
- **重活隔离**：目录遍历、SQLite 查询、FFmpeg 抽帧/转码/指纹、mpv 进程与 whisper.cpp 推理全部留在主进程或独立子进程，渲染进程仅负责 UI 与交互。
- **播放期磁盘 I/O 让路**：mpv 播放开始时调用 `setPlaybackIoActive(true)` 主动中止/暂停后台缩略图与编码探测，退出后恢复，避免磁盘与解码器争抢。
- **自定义协议安全边界**：
  - `thumb://`：仅限缩略图缓存目录内的 `.jpg`；
  - `comic://`：经 [pathGuard.ts](file:///d:/CodeStore/VideoPlayer/electron/pathGuard.ts) 校验位于已导入媒体库或缓存内且为图片扩展名；压缩包漫画经 `comic:///archive?file=...&entry=...` 二次校验源归档路径白名单、防路径穿越与图片扩展名后流式解压返回；
  - `media://`：`wallpaper` 与 `compare` 受主进程内存路径白名单保护，`stream/<id>` 仅按数据库 `videos.id` 解析。
- **外部工具内置优先与自动回退**（[electron/mediaTools.ts](file:///d:/CodeStore/VideoPlayer/electron/mediaTools.ts)）：
  - **mpv**：`MPV_BIN` → **内置 `resources/media-tools/mpv/mpv.exe`** → 开发目录 `media-tools/mpv/mpv.exe` → `C:\Program Files\MPV Player\mpv.exe` → `PATH`；
  - **FFmpeg / ffprobe**：`FFMPEG_BIN`/`FFPROBE_BIN` → **内置 `resources/media-tools/ffmpeg/bin/`** → 兼容旧路径 `media-tools/hevc/` → 常见安装目录 → 动态扫描 WinGet → `PATH`。
  - 本地或 CI 发布前可执行 `npm run prepare:tools`（或 `--download`）自动整理并校验内置工具，在「健康中心 → 核心媒体工具链」实时查看来源与版本。

---

## 三、开发环境搭建

### 1. 环境依赖
- Windows 10 / 11（x64）
- Node.js 22+（CI 使用 Node 22）
- Visual Studio Build Tools（编译 `better-sqlite3` 原生模块所需）
- mpv、FFmpeg 与 ffprobe

### 2. 安装与原生模块重建
```bash
npm install
npm run rebuild:electron
```
> 若遇到 `better-sqlite3` 跳过源码编译导致 Electron 运行时 ABI 不匹配，可手动在 `node_modules/better-sqlite3` 下执行：
> `npx node-gyp rebuild --force_build=1 --runtime=electron --target=31.3.1 --dist-url=https://electronjs.org/headers`

### 3. 常用命令
```bash
npm run dev          # 并行启动 Vite、esbuild watch 与 Electron
npm run typecheck    # 同时检查渲染进程（tsconfig.json）与主进程（tsconfig.node.json）
npm run build        # typecheck + Vite 构建 + esbuild 主进程构建
npm start            # 启动已构建的 Electron 应用
npm run dist         # 构建并生成 Windows x64 NSIS 安装包
```

---

## 四、测试与回归校验

| 命令 | 覆盖范围 |
| --- | --- |
| `npm test` | 本地核心测试集：`test:ci` + `test:comic-cache` |
| `npm run test:ci` | 无外部二进制依赖的 CI 测试集：`test:db-hardening`、`test:mpv-input`、`test:shortcuts`、`test:tasks`、`test:tools`、`test:thumbnails`、`test:captions`、`test:merge`、`test:epub-cbz` |
| `npm run test:tools` | 内置优先工具链解析（`env` > `bundled` > `system`）与 HEVC FFmpeg 发现回归 |
| `npm run test:tasks` | 后台任务中心重型任务登记、重复查重任务与完成后自动关机状态机/倒计时回归 |
| `npm run test:epub-cbz` | 零依赖 ZIP/EPUB 2/3 章节正文提取、CBZ/ZIP 漫画归档识别与防路径穿越回归 |
| `npm run test:db-hardening` | 外键约束、孤儿记录自愈、FTS5 trigram 检索与在线热备份（检测到 Node/Electron ABI 不一致时自动切换 `ELECTRON_RUN_AS_NODE=1` 执行） |
| `npm run test:mpv-input` | mpv 输入绑定、旋转/镜像、回车退出与最小化任务栏行为 |
| `npm run test:shortcuts` | 快捷键持久化、标准化、冲突检测与 mpv 映射 |
| `npm run test:comic-cache` | 漫画超大页按需缩放缓存与并发复用（需本机可用 `ffmpeg`/`ffprobe`） |
| `npm run test:thumbnails` | 缩略图超时、失败日志与播放期间磁盘让路回归 |
| `npm run test:startup` | 开屏场景、数据就绪等待与退出过渡（Electron 无头/窗口测试） |
| `npm run test:list` | 虚拟化列表/网格布局、滚回顶部入场动效门闩与交互回归 |
| `node scripts/test-app-layout.mjs` | 1280px–960px 全页面布局、概览点击零抖动、设置、主题、音频/小说交互回归 |
| `MEDIANEST_TEST_MEDIA_UI=1 node scripts/test-app-layout.mjs` | 1280px 与 960px 下音乐播放器、小说阅读器、漫画阅读器（含双页 RTL/封面单页）专项 UI 回归 |
| `node scripts/test-library-toolbar.mjs` / `test-video-merge-view.mjs` | 媒体库工具栏响应与视频合并工作台交互回归 |

### CI 流程（[.github/workflows/ci.yml](file:///d:/CodeStore/VideoPlayer/.github/workflows/ci.yml)）
- 每次 push / PR 到 `main`/`master` 在 `windows-latest` 执行：`npm ci` → `npm run build` → `npm run test:ci`（覆盖 DB、mpv 输入、快捷键、缩略图生命周期、播放期 I/O 让路、音频转写任务、视频合并核心）。
- 推送 `v*` 标签时自动执行 `node scripts/prepare-media-tools.mjs --download` 准备内置 `mpv` 与 `FFmpeg/ffprobe`，随后运行 `electron-builder --win --x64 --publish never` 并上传开箱即用的完整安装程序产物。`media-tools/README.md` 保证空工具目录下 `extraResources` 始终存在；二进制目录 `media-tools/mpv/` 与 `media-tools/ffmpeg/` 由 `.gitignore` 忽略不入库。

---

## 五、协作与提交建议

- 推荐遵循 **Conventional Commits**（如 `feat(merge): ...`、`fix(db): ...`、`refactor(ipc): ...`、`docs: ...`），方便版本回溯与变更日志整理。
- 新增 IPC 接口请按业务归属放入 `electron/ipc/` 对应模块，并同步更新 [electron/preload.ts](file:///d:/CodeStore/VideoPlayer/electron/preload.ts) 与 [src/api.ts](file:///d:/CodeStore/VideoPlayer/src/api.ts)。
- 新增跨组件状态优先抽离至 `src/hooks/` 或纯逻辑模块，避免再次堆积到 [src/App.tsx](file:///d:/CodeStore/VideoPlayer/src/App.tsx)。
