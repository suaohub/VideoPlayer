# MediaNest 1.10.1

## 后台任务中心：完成后自动关机
- **任务完成自动关机状态机**：在 `electron/taskManager.ts`、`electron/ipc/system.ts` 与 `electron/main.ts` 实现全任务监听与安全关机链路（关机前自动停止 mpv 并执行 SQLite WAL checkpoint，再调用 Windows `shutdown.exe /s /t 0`）。
- **60 秒可取消倒计时与防误触机制**：在 `src/components/TaskCenter.tsx` 底部新增「任务完成后自动关机」开关，支持待命开启、多段顺序队列 2 秒防抖防闪烁、倒计时期间新任务加入自动顺延、手动取消唯一任务自动解除武装，以及带进度条的 60 秒全屏倒计时对话框（支持「取消关机 (`Esc`)」与「立即关机」）。
- **自动化测试**：新增 `npm run test:tasks`（`scripts/test-task-manager.mjs`）并纳入 `test:ci`。

## 文件分析：重复视频查重支持后台运行与任务监控
- **主进程持久化查重任务**：新增 `electron/duplicateScanTask.ts`，将重复视频查重纳入 `taskManager` 重型后台任务监管，支持切离「文件分析」页面后后台继续运行、任务中心实时展示进度/一键取消/回跳查重标签页、窗口防误关及自动关机联动。
- **状态恢复与侧栏进度**：`src/components/FileAnalysis.tsx` 重新进入时自动恢复主进程查重进度与结果缓存并同步标删状态，`src/components/AppSidebar.tsx` 的「文件分析」导航项实时显示后台查重进度徽标。

## 主题互动控件迁移至顶部标题栏气泡
- 从侧栏左下角移除圣诞/诗意主题互动卡片，释放左侧目录树与自定义合集空间。
- 新增 `src/components/ThemeFxToolbarControl.tsx` 并置于顶部标题栏任务中心旁（经典主题零占位），点击展开悬浮气泡操作礼花/灯效/彩蛋/青雨白噪音，收起气泡不中断白噪音播放。

## 设置中心快捷键模块全面重构
- **修复核心缺陷**：`electron/shortcuts.ts` 仅对全局热键（`scope === 'global'`，壁纸截帧）调用 `globalShortcut.register` 检测系统占用，消除对 mpv 窗口本地快捷键的误报阻塞；新增 `electronAccelerator` 映射（如 `Ctrl+Enter` → `Ctrl+Return`）并在重绑前先注销旧热键；`src/shortcuts.ts` 支持不区分大小写、容忍空格与常见键名别名；`SettingsModal.tsx` 在录键期间按 `Esc` 仅取消录键，不再误关设置窗。
- **全新分组键帽交互**：重构 `src/components/ShortcutSettings.tsx`，拆分为「播放器窗口快捷键 / 全局快捷热键」两组，支持物理键帽录键、实时修饰键预览、内联手工编辑、重复冲突一键「移给当前项」、单项恢复默认/禁用、放弃更改与「内置快捷键一览」只读参考；同步扩展 `scripts/test-shortcuts.mjs`。
