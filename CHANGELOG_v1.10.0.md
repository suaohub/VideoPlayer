# MediaNest 1.10.0

## 跨目录自定义合集与歌单
- **SQLite 持久化与级联安全**：在 `electron/db.ts` 新增 `collections` 与 `collection_items` 表（支持自定义顺序 `sort_order` 与 `ON DELETE CASCADE`），并补充 `electron/queries/collections.ts`、`electron/ipc/collections.ts` 及前端 `src/hooks/useCollections.ts` 与浏览器 Mock 实现。
- **全流程合集交互**：侧栏新增可折叠「合集 / 歌单」区块（支持快捷新建、内联重命名与删除）；网格与列表视图均支持右键一键勾选加入/移出合集、快捷「新建合集并加入」及合集内「置顶 / 上移 / 下移 / 移出」；批量操作栏新增批量「加入合集」与「移出合集」；合集视图支持顶部一键「顺序播放」按自定义顺序连续播放视频或音频歌单。

## Ctrl+K 全局快捷命令与全库媒体秒搜面板
- **一站式直达面板**：新增懒加载组件 `src/components/CommandPalette.tsx`，按 `Ctrl+K` 或点击搜索栏快捷键徽章即可随时唤起。
- **四分组即时检索**：支持 110ms 防抖全库媒体秒搜（跨视频/音频/小说/漫画，回车直接播放或打开并高亮命中关键词）、自定义合集/歌单直达、导入目录跳转与 16 项常用页面/工作台/昼夜切换命令，并支持全键盘 `↑↓` / `Enter` / `Esc` 操作。

## 阅读体验全面升级
- **EPUB 2 / 3 书籍真实封面提取与展示**：扩展 `electron/epub.ts`、`electron/media.ts` 与 `electron/scanner.ts`，自动解析 EPUB 3 `properties="cover-image"`、EPUB 2 `<meta name="cover">`（含封面 XHTML 包装页）及启发式封面图，经 `comic:///archive` 安全流式协议渲染至书架卡片并区分显示 `EPUB` / `TXT` 格式徽章。
- **小说阅读器本地 TTS 语音听书**：新增 `src/components/useTextReaderTts.ts` 与 `src/components/TextReaderTtsControl.tsx`，调用 Windows 本地语音合成（优先排序中文音色），支持播放/暂停/停止、0.8×–2.0× 语速记忆、15/30/60 分钟定时关闭、朗读段落高亮与自动滚动跟随。
- **漫画阅读器交互增强**：支持放大状态（>100%）鼠标左键拖拽平移画面、章节目录抽屉内即时关键词筛选（超 5 章显示）与 `C` 快捷键切换、以及末章翻页自动弹出提示并连读下一本漫画。

## 全仓千行大文件全面清零
- **TextReader**：抽离 `textReaderUtils.ts`、`TextReaderPanels.tsx` 与 `useTextReaderBookFlip.ts`（1,493 → 995 行）。
- **AudioCaptionView**：抽离 `AudioCaptionConfigSidebar.tsx` 与 `AudioCaptionTrackList.tsx`（1,090 → 751 行）。
- **App**：抽离 `AppMainView.tsx`、`AppShellBackdrop.tsx`、`useAppBoot.ts`、`useAppNavigation.ts`、`useLibraryDerivedView.ts` 与 `useLibrarySelection.ts`（1,552 → 988 行）。
- **主进程**：抽离 `electron/introOutroFingerprints.ts`（`introOutroTrim.ts` 1,159 → 786 行）与 `electron/mpvHelpers.ts`（`mpv.ts` 1,118 → 904 行），全仓库 `src/` 与 `electron/` 全部 `.ts`/`.tsx` 文件均控制在 1,000 行以内。

## 测试覆盖扩展
- `scripts/test-epub-cbz.mjs` 新增 EPUB 3 / EPUB 2 真实封面解析、URL 校验与字节读取断言。
- `scripts/test-db-hardening.mjs` 新增 `collections` / `collection_items` 去重、自定义排序与双边外键级联删除断言。
