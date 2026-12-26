<div align="center">

<img src="assets/icon.png" alt="MediaNest" width="84" height="84" />

# MediaNest

**专为 Windows 打造的私人本地影音库、沉浸阅读室与全能媒体工作台**

视频 · 音频 · 小说 · 漫画统一管理 · 12 套诗意主题（日/夜双模式）· 完整内置 `mpv` / `FFmpeg` / `ffprobe` · 100% 本地私密离线

[🌐 官方网站与交互演示](https://suaohub.github.io/VideoPlayer/) · [📦 下载 Windows 安装包 (v1.10.2)](https://github.com/suaohub/VideoPlayer/releases/latest) · [📋 最新更新日志](CHANGELOG_v1.10.2.md)

</div>

---

## 为什么选择 MediaNest

当硬盘、移动硬盘和 NAS 里的视频、剧集、无损音乐、长篇小说与漫画越来越多时，系统资源管理器只适合找单个文件，并不适合持续浏览、整理、阅读与批处理。

MediaNest 将**媒体库浏览、原画播放、纸感阅读、空间分析、重复查重、合并压缩与片头跳过**整合进一个原生 Windows 桌面客户端：

* **开箱即用，零环境配置**：安装包已完整内置便携版 `mpv`、`FFmpeg`（含 `libx264` / `libx265` 及 NVENC / QSV / AMF 硬件编码）与 `ffprobe`，安装完成立即可用，不再折腾环境变量。
* **100% 本地离线私密**：基于本地 SQLite + FTS5 索引，无需账号、绝不上传任何文件名或封面，每日自动热备最近 5 份数据库快照；导入仅只读扫描，原文件原封不动。
* **24 种沉浸式情绪氛围**：内置 12 套诗意主题，每套均支持日间 / 夜间双模式与专属动态光影彩蛋。

---

## 界面实拍预览

> 以下均为 MediaNest v1.10.2 真机实拍截图；前往 [**MediaNest 官方网站**](https://suaohub.github.io/VideoPlayer/) 可体验全套 **28 张交互式细节演示** 与网页日/夜切换。

| 概览工作台 · 云端黄昏（夜间） | 诗意主题与顶部互动控件 · 东方水墨（宣纸日间） |
| :---: | :---: |
| ![概览工作台](website/assets/shots/theme-twilight.webp) | ![东方水墨主题](website/assets/shots/theme-ink.webp) |

| 多栏瀑布流 · 6 维排序与目录自然排序 | 高密度紧凑列表视图 |
| :---: | :---: |
| ![瀑布流与多维排序](website/assets/shots/detail-sort-menu.webp) | ![紧凑列表视图](website/assets/shots/detail-list-view.webp) |

| `Ctrl + K` 全局命令与全库毫秒秒搜 | 小说纸张双页 3D 翻书与排版/简繁控制 |
| :---: | :---: |
| ![Ctrl+K 全局秒搜](website/assets/shots/feature-command-palette.webp) | ![小说双页翻书与排版](website/assets/shots/detail-reader-typo-toc.webp) |

| 高画质压缩 · 左右并排同步对比 | 压缩画质 · 卷帘滑动逐像素验收 |
| :---: | :---: |
| ![左右并排画质对比](website/assets/shots/detail-compare-side.webp) | ![卷帘滑动画质对比](website/assets/shots/detail-compare-curtain.webp) |

| 文件分析 · 智能重复视频查重 | 视频合并工作台 · 按编码分组与转码校验 |
| :---: | :---: |
| ![智能重复视频查重](website/assets/shots/feature-duplicates.webp) | ![视频合并工作台](website/assets/shots/detail-merge-workbench.webp) |

| 重构快捷键中心 · 键帽可视化与冲突解冲 | 健康中心 · 应用内置核心工具链与每日热备 |
| :---: | :---: |
| ![重构快捷键中心](website/assets/shots/detail-settings-shortcuts.webp) | ![健康中心与内置工具链](website/assets/shots/feature-toolchain.webp) |

---

## 核心功能一览

### 1. 媒体库浏览、排序与整理
* **概览首页**：自动记录观看与阅读断点，展示「继续播放」大海报进度条、为你选的片单、最近添加与收藏精选。
* **多视图自由切换**：支持**多栏自适应瀑布流网格**（贴合横竖屏比例，虚拟滚动 60fps 零抖动）与**高密度紧凑列表视图**一键切换；展开「更多」可无级拖动 `120px ~ 420px` 卡片大小、开关「固定列表布局」或进入「沉浸式竖屏刷视频」模式。
* **全维度排序与目录树**：媒体列表支持按**最近添加 / 名称 / 文件大小 / 视频时长 / 修改时间 / 随机洗牌**排序及升降序反转；左侧目录树保留原始层级，支持 **Windows 风格自然排序**、导入日期与目录大小排序，支持多目录复选筛选及「侧栏联动 / 顶栏筛选」双导航模式。
* **`Ctrl + K` 全局命令面板**：基于 SQLite FTS5 倒排索引，毫秒模糊直达全库视频、音频、小说、漫画、目录、合集与快捷操作。
* **跨目录合集与高效整理**：不移动原文件即可自由创建自定义合集/歌单并连续播放；支持**印章模式**单击快分、**批量整理**悬浮操作条、**虚拟整理预览树**（零风险确认后再移动）、隐藏目录与安全回收站二次复核。

### 2. 原画播放与无损音乐
* **内置 `mpv` 原生播放引擎**：流畅硬解高码率 HEVC、10-bit、MKV、RMVB、MOV、WEBM 等几乎全格式视频；支持播放内顺时针旋转、水平镜像翻转、自定义 OSC 与任务栏最小化还原。
* **一键截帧设壁纸**：视频播放期间按下全局快捷键（默认 `Ctrl + Alt + B`）即可将当前画面设为应用背景壁纸。
* **独立音乐播放器 & 语音转文字**：支持 MP3 / FLAC / WAV / M4A / OGG / OPUS，内嵌封面提取、迷你底栏、播放队列抽屉与 LRC 同步歌词；内置音频转文字工作台，可批量导出 LRC / SRT 字幕并统一简繁。

### 3. 纸感小说与漫画沉浸阅读
* **TXT / EPUB 小说阅读器**：自动识别编码并提取 EPUB 真实封面，智能解析中文章节目录；**纸张模式 + 横向双页**呈现书脊阴影与 **3D 仿真翻书**特效；支持多款护眼纸色、字体/字号/行距/段距细调、**OpenCC 简繁一键转换**、全文搜索、书签与**本地离线 TTS 语音听书**（段落高亮跟随 + 定时休眠）。
* **漫画与图集阅读器**：原生支持本地图片目录及 **CBZ / ZIP 归档免解压直读**；支持条漫滚动、单页、双页跨页（含封面单页偏移与日漫翻页方向）、放大拖拽平移、章节抽屉关键词过滤（`C` 键）、自动读取下一本与大图后台缓存提速。

### 4. 内置 FFmpeg 全能影音工作台
* **文件分析（空间树图 / 大文件排行 / 智能重复查重）**：交互式 Treemap 直观展示各目录与媒体类型占用；Top 50 大文件排行直达压缩或清理；后台两阶段重复视频查重（同大小快速哈希完全重复 + 画面指纹相似查重），支持**双视频同框画质对比**并自动推荐保留原件。
* **视频合并工作台**：按编码或无损兼容性自动分组，支持多片段拖拽排序、优先极速无损直拼、异构编码智能硬件重编码，并在落盘前自动校验时长与音轨完整性。
* **高画质视频压缩工作台**：支持 H.265 (HEVC) / H.264 及 NVENC / QSV / AMF 硬件加速，提供码率与体积建议，压缩完成后支持双画面对比画质。
* **片头片尾智能跳过与批量裁剪**：针对连续剧自动识别片头片尾区间，既可零改动原文件自动跳过（完整保留云盘秒传哈希），也支持批量无损裁剪输出纯净版。
* **统一后台任务中心 + 完成后自动关机**：顶部常驻任务进度胶囊，支持切页后台运行；可勾选**「全部任务完成后自动关机」**（任务结束后弹出 60 秒可取消安全倒计时，执行前自动完成 SQLite WAL checkpoint）。

### 5. 12 套诗意主题 × 日夜双模式
全部内置主题均支持日间与夜间两套配色及顶部互动氛围控件：

`极简默认` · `樱吹雪` · `霜雪初霁` · `秋枫晚照` · `青雨听檐`（含雨声白噪音）· `夏夜流萤` · `极光汐语` · `有菜星光` · `圣诞夜语`（彩灯/礼花/雪橇）· `胶片放映室`（35mm 胶片边框）· `云端黄昏` · `东方水墨`（宣纸千里江山/飞鹤）

同时支持自定义背景壁纸、壁纸透明度、弹窗毛玻璃模糊度与全重构的**分组快捷键中心**（全局与播放内键帽独立映射、实时冲突检测与一键解冲）。

### 6. 健康中心与数据守护
* **核心媒体工具链自检**：实时查看 `mpv`、`FFmpeg`、`ffprobe` 的来源（应用内置 / 环境变量 / 系统环境）、版本号与二进制路径。
* **移动硬盘 / NAS 友好**：自动检测离线盘符并优雅隐藏对应目录，保留全部收藏、分类与播放进度，插回磁盘后立即恢复。
* **数据库每日热备与缓存治理**：自动定时热备并保留最近 5 份快照，支持一键导出与恢复；支持失效文件检查、缩略图失败诊断与按类别精细清理缓存。

---

## 下载与安装（Windows x64）

1. 前往 [**GitHub Releases**](https://github.com/suaohub/VideoPlayer/releases/latest) 下载最新的 `MediaNest.Setup.x.x.x.exe`。
2. 双击安装即可直接使用——**无需单独安装 mpv 或 FFmpeg**。
3. 进阶用户如需自定义替换内置引擎，可通过环境变量 `MPV_BIN`、`FFMPEG_BIN`、`FFPROBE_BIN` 显式覆盖。

---

## 本地开发与自行构建

环境要求：Windows 10 / 11 (x64)、Node.js 22+。

```powershell
# 1. 安装依赖
npm install

# 2. 启动开发模式（Vite + Electron）
npm run dev

# 3. 准备便携版 mpv / FFmpeg / ffprobe（优先复用本机，缺失时可加 --download 自动拉取）
npm run prepare:tools
# 或：node scripts/prepare-media-tools.mjs --download

# 4. 类型检查、构建与自动化回归测试
npm run build
npm test

# 5. 构建包含内置媒体引擎的 Windows x64 安装包（输出至 release/v<version>/）
npm run dist
```

### 技术栈与目录结构

| 层级 | 技术栈 |
| :--- | :--- |
| 桌面壳与主进程 | Electron 31 · TypeScript 7 · esbuild · better-sqlite3 (WAL + FTS5) |
| 渲染前端 | React 19 · Vite 8 · lucide-react · `@dnd-kit` · `opencc-js` |
| 内置媒体引擎 | `mpv` (JSON IPC + 自定义 `osc.lua`) · `FFmpeg` / `ffprobe` |
| 官方网站 | 零依赖纯静态站（`website/`），由 GitHub Actions 自动部署至 GitHub Pages |

```text
├── electron/       # 主进程、SQLite 数据库/备份、扫描器、mpv/FFmpeg 调度与工作台 IPC
├── src/            # React 前端页面、12 套主题样式、播放器/阅读器/工作台组件与 Hooks
├── scripts/        # 便携媒体工具准备脚本与 10+ 组核心自动化回归测试
├── website/        # MediaNest 官方静态网站源码与 WebP 界面实拍资源
├── assets/         # 应用图标与品牌 SVG 标识
└── .github/        # CI 自动化测试/发版流水线（ci.yml）与官网自动部署（pages.yml）
```

---

## 隐私与本地数据说明

* 应用数据、SQLite 数据库（`videoplayer.db`）、自动热备快照与缩略图缓存默认保存在 `%APPDATA%\videoplayer\`（可通过环境变量 `MEDIANEST_USER_DATA` 指定隔离目录）。
* MediaNest 不含任何账号体系、云端同步或隐私上报逻辑，你的所有媒体文件与记录完全掌握在本地设备中。
