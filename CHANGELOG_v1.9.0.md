# MediaNest 1.9.0

## 原生 EPUB 2 / 3 电子书支持
- **零依赖 ZIP / EPUB 解析引擎**：新增 `electron/zipReader.ts`（支持 EOCD / ZIP64、UTF-8 与 GB18030 中文文件名解码、Deflate/Stored 读取、LRU 目录缓存及输出体积保护）与 `electron/epub.ts`（解析 `container.xml`、OPF `spine`/`manifest`、EPUB 3 `nav.xhtml` 与 EPUB 2 `toc.ncx` 章节目录及 XHTML 正文段落）。
- **全链路接入小说媒体库与阅读器**：媒体库扫描、导入、单文件导入与刷新全面识别 `.epub`；阅读器 `src/components/TextReader.tsx` 优先采用 EPUB 精确章节偏移生成目录，与纸张 3D 翻页、跟手拖页、OpenCC 简繁转换、书签、搜索与沉浸模式无缝协同。

## 原生 CBZ / ZIP 漫画压缩包免解压直读
- **智能归档识别与章节分组**：新增 `electron/comicArchive.ts`，自动校验压缩包内是否为漫画图片集（安全过滤普通软件 `.zip` 安装包），剥离单层外壳目录并按自然序自动分组章节与页面。
- **流式协议读取、异步封面与超大页缓存**：`comic://` 协议新增 `/archive` 端点，经路径白名单、防目录穿越与图片扩展名校验后直接流式返回归档内单页；媒体库刷新自动补齐 `.cbz`/`.zip` 漫画封面；阅读缓存扩展支持归档内超大图片按需缩放落盘；健康中心准确区分漫画文件夹与漫画压缩包文件。

## 前端大组件模块化瘦身
- **MusicPlayer**：拆出 `MusicMiniPlayer.tsx`、`MusicLyricsPanel.tsx`、`MusicQueueDrawer.tsx` 与 `musicPlayerUtils.tsx`（主文件 1,194 → 856 行）。
- **FileAnalysis**：拆出 `FileAnalysisDetail.tsx`、`FileAnalysisDuplicates.tsx` 与 `fileAnalysisUtils.tsx`（主文件 1,219 → 764 行）。
- **VideoGrid**：抽离 `useVideoGridCategoryTooltip.ts` 与 `useVideoGridKeyboardNav.ts`（主文件 1,276 → 721 行）。
- **IntroOutroTrimView**：拆出 `IntroOutroTrimGroupList.tsx`、`IntroOutroTrimMarkerPanel.tsx`、`IntroOutroTrimAdvancedDrawer.tsx`、`IntroOutroTrimMembersList.tsx` 与 `introOutroTrimUtils.ts`（主文件 1,518 → 938 行）。

## 工程清理与测试扩展
- 清理 `release/` 下 26 个历史临时备份与预览目录，释放 **1.75 GB** 磁盘空间。
- 新增 `npm run test:epub-cbz`（`scripts/test-epub-cbz.mjs`）并纳入 `test:ci`，覆盖 ZIP/EPUB 章节正文解析、CBZ/ZIP 漫画章节排序、普通压缩包过滤与防路径穿越测试。
