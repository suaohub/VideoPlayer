import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { api } from '../src/api';
import { AppFeedbackProvider } from '../src/components/AppFeedback';
import { VideoMergeView } from '../src/components/VideoMergeView';
import { VideoMergeTaskPanel, type MergeTaskGroup } from '../src/components/VideoMergeTaskPanel';
import { selectedMergeVolume, type MergeRequest } from '../src/mergeGroups';
import type { MergeInspection } from '../src/mergeOutput';
import type { MergeProgressInfo, MergeResult, Video } from '../src/types';
import '../src/themes.css';

const video = (id: number, path: string, duration: number | null, ext = '.mp4'): Video => ({
  id, path, duration, ext, name: '片段 ' + id + ext, width: 1920, height: 1080, size: (120 + id * 30) * 1024 ** 2,
  aspect_ratio: 16 / 9, thumbnail_path: 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="' + (id % 2 ? '#9bb4bd' : '#c3a397') + '"/><stop offset="1" stop-color="#d5d3b8"/></linearGradient></defs><path fill="url(#s)" d="M0 0h640v360H0z"/><circle fill="#ead9a5" cx="' + (410 + id * 8) + '" cy="110" r="32"/><path fill="#55717b" d="M0 270 130 110 245 255 370 160 640 300V360H0Z"/><path fill="#294f56" d="M0 350 245 230 400 315 540 190 640 270V360H0Z"/></svg>'),
  folder_id: 1, added_at: 1, mtime: 1,
  favorited: 0, marked_for_deletion: 0, video_codec: 'h264',
});
const records = [
  video(1, 'F:/one/a.mp4', 35), video(2, 'F:/one/b.mp4', 10), video(3, 'F:/one/c.mp4', 25),
  { ...video(4, 'F:/one/d.mkv', 30, '.mkv'), video_codec: 'hevc' },
  { ...video(5, 'F:/one/e.mp4', 50), video_codec: 'hevc' },
  { ...video(6, 'F:/one/f.mp4', 301), video_codec: 'av1' },
  { ...video(7, 'F:/one/g.mp4', null), video_codec: 'av1' },
  video(8, 'F:/one/h.mp3', 20, '.mp3'),
];
let chosenDefault: string | undefined;
let played: Video | undefined;
let submissions: MergeRequest[] = [];
let probes = 0;
let fail = false;
let hdr = false;
const inspectSources = async (paths: string[]): Promise<MergeInspection> => {
  probes += paths.length;
  const result: MergeInspection = { sources: [], failures: [] };
  for (const path of paths) {
    const item = records.find(video => video.path === path)!;
    if (fail && item.id === 4) {
      result.failures.push({ path, error: '无法读取源视频' });
      continue;
    }
    result.sources.push({ path, duration: item.duration ?? 600, width: item.width!, height: item.height!, fps: item.id === 3 ? 60 : 30,
      rate: item.id === 3 ? '60/1' : '30/1', codec: item.video_codec!, audioCodec: 'aac', audioChannels: 2, hdr: hdr && item.id === 4,
      copyKey: item.video_codec + (item.id === 3 ? '-60' : '-30') });
  }
  return result;
};

const root = createRoot(document.getElementById('root')!);
let viewKey = 0;
let hideBoard = false;
let tasks: MergeTaskGroup[] | null = null;
let stopped = false;
let playedPath = '';
let openedPath = '';
let marked = -1;
let retried = -1;
let cleared = false;
const render = () => root.render(<main className="library-main" style={{ height: '100%' }}>
  <VideoMergeView key={viewKey} hidden={hideBoard} videos={[...records, records[0]]}
    inspectSources={inspectSources} onMerge={request => { submissions.push(request); }}
    onPlay={video => { played = video; }} onCancel={() => { hideBoard = true; render(); }}
    onChooseOutput={async directory => { chosenDefault = directory; return 'F:/输出/'; }} />
  {tasks && <VideoMergeTaskPanel groups={tasks} progress={.5} busy={tasks.some(task => task.status === 'running')}
    cleanupId={null} onClose={() => { tasks = null; render(); }} onPlay={path => { playedPath = path; }}
    onReveal={path => { openedPath = path; }} onMarkSources={group => { marked = group.id; }}
    onCancel={() => { stopped = true; }} onRetry={group => { retried = group ?? -1; }}
    onClear={() => { cleared = true; tasks = null; render(); }} />}
</main>);
render();

const pause = (ms = 55) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const wait = async (condition: () => unknown, message: string) => {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (condition()) return;
    await pause();
  }
  throw new Error(message);
};
const query = <T extends HTMLElement = HTMLElement>(selector: string, scope: ParentNode = document) => {
  const element = scope.querySelector<T>(selector);
  if (!element) throw new Error('Missing element ' + selector);
  return element;
};
const button = async (label: string, scope: ParentNode = document) => {
  const item = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(element => element.textContent?.trim() === label);
  if (!item) throw new Error('Missing button ' + label);
  item.click();
  await pause();
};
const click = async (selector: string, scope: ParentNode = document) => { query(selector, scope).click(); await pause(); };
const select = async (label: string, value: string, scope: ParentNode = document) => {
  const element = query<HTMLSelectElement>('[aria-label="' + label + '"]', scope);
  element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); await pause();
};
const input = async (element: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true })); await pause();
};
const pressCardKey = async (id: number, key: string) => {
  const card = query('[data-merge-clip="' + id + '"]');
  card.focus();
  card.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await pause();
};
const lane = (id: string) => query('[data-merge-lane="codec:' + id + '"]');
const laneClips = (element: ParentNode) => [...element.querySelectorAll<HTMLElement>('[data-merge-clip]')].map(item => item.dataset.mergeClip).join(',');
const submit = (scope: ParentNode) => query<HTMLButtonElement>('.merge-lane-submit', scope);

Object.assign(window, {
  lastPreviewId: () => played?.id,
  resetMergeBoard: () => { played = undefined; hideBoard = false; tasks = null; fail = false; hdr = false; viewKey++; render(); },
  runMergeTests: async () => {
    const results: string[] = [];
    const folders = [{ id: 1, path: 'F:/one' }, { id: 2, path: 'f:/two' }, { id: 3, path: 'D:/three' }];
    assert(selectedMergeVolume([], folders) === null && selectedMergeVolume([1, 3], folders) === null
      && selectedMergeVolume([1, 2], folders) === 'F:', 'Only same-drive selected directories support merge');
    await wait(() => document.querySelector('.merge-excluded')?.textContent === '已排除 2 个', 'Measured duration did not exclude a long clip');
    const h264 = lane('H.264'), hevc = lane('HEVC');
    assert(laneClips(h264) === '1,2,3' && laneClips(hevc) === '4,5', 'Initial grouping excluded audio and duplicates and normalized codec labels');
    assert(h264.textContent?.includes('需转码合并') && hevc.textContent?.includes('极速无损拼接'),
      'Matching codecs with different frame rates still require encoding');
    assert(hevc.textContent?.includes('01:20') && hevc.textContent.includes('预估大小'), 'Group totals report duration and source size estimate');
    await button('AV1');
    assert(hevc.hidden && document.body.textContent?.includes('没有符合筛选条件的视频'), 'Codec filter hides unrelated groups');
    await select('长视频时长阈值', '10');
    assert(laneClips(lane('AV1')) === '6,7', 'Threshold includes videos exactly at the limit');
    await click('[role="switch"]');
    assert(query('.merge-excluded').textContent === '已排除 0 个', 'Turning off the switch restores long videos');
    await click('[role="switch"]'); await select('长视频时长阈值', '5'); await button('全部');
    await click('[aria-label="预览 片段 2.mp4"]');
    assert(played?.id === 2 && laneClips(h264) === '1,2,3', 'Preview does not change the sequence');
    results.push('Codec grouping and filters, deduplication, probe-derived duration, threshold and preview');

    await select('分组排序', 'duration', h264);
    assert(laneClips(h264) === '2,3,1' && laneClips(hevc) === '4,5', 'Duration sorting is independent');
    await select('分组排序', 'size', h264);
    assert(laneClips(h264) === '3,2,1', 'Size sorting puts the largest clip first');
    await pressCardKey(2, 'ArrowUp');
    assert(laneClips(h264) === '2,3,1' && query<HTMLSelectElement>('select', h264).value === 'manual',
      'Keyboard-accessible manual moves adopt the visible sequence');
    const initialProbes = probes;
    await button('新建空白分组');
    const custom = query('[data-merge-lane^="custom:"]');
    await input(query('input', custom), '混剪草稿');
    await pressCardKey(3, 'ArrowRight');
    await pressCardKey(3, 'ArrowRight');
    await pressCardKey(4, 'ArrowRight');
    assert(laneClips(custom) === '3,4' && submit(custom).textContent?.includes('（转码）') && probes === initialProbes,
      'Moving between groups preserves inspection and correctly requires encoding');
    assert(h264.textContent?.includes('极速无损拼接'), 'Removing the incompatible clip enables direct copy');
    await button('H.264');
    assert(laneClips(custom) === '3' && custom.textContent?.includes('提交时包含本组全部片段'), 'Filtering is display-only and reports hidden clips');
    await button('全部');
    await click('.merge-lane-output summary', custom);
    await select('输出规格', 'custom', custom);
    await select('自定义分辨率', '1080x1920', custom);
    await select('自定义帧率', '24', custom);
    await select('画面适配', 'cover', custom);
    const name = query<HTMLInputElement>('.merge-field input', custom);
    await input(name, '../bad');
    assert(submit(custom).disabled, 'Invalid names block their own group');
    await input(name, '混剪成品');
    await button('选择目录', custom);
    submit(custom).click(); await pause();
    assert(submissions.length === 1 && submissions[0].videos.map(video => video.id).join() === '3,4'
      && submissions[0].label === '混剪草稿' && submissions[0].outputName === '混剪成品.mp4'
      && submissions[0].outputDirectory === 'F:/输出/' && chosenDefault === 'F:/one/'
      && submissions[0].outputSettings?.width === 1080 && submissions[0].outputSettings?.fps === 24 && submissions[0].outputSettings?.fit === 'cover',
      'Submit snapshots only the chosen group, in order, with its export settings');
    assert(laneClips(h264) === '2,1' && !submit(h264).disabled, 'Unsubmitted groups stay editable');
    await button('退出合并模式');
    assert(query('.merge-view').hidden, 'Exit hides the workbench');
    hideBoard = false; render(); await pause();
    assert(query<HTMLInputElement>('input', custom).value === '混剪草稿' && laneClips(custom) === '3,4', 'Reopening restores the draft');
    await button('按编码自动重置分组');
    assert(!document.querySelector('[data-merge-lane^="custom:"]') && laneClips(h264) === '1,2,3' && laneClips(hevc) === '4,5',
      'Reset restores automatic grouping and order');
    await pressCardKey(1, 'Delete');
    assert(laneClips(h264) === '2,3', 'Clip can be removed from the draft');
    await button('恢复已移出的 1 个片段');
    assert(laneClips(h264) === '1,2,3', 'Clip can be restored');
    results.push('Independent sorting, accessible cross-group moves, reset, per-group output and retained draft');

    fail = true; hdr = true; viewKey++; render();
    await wait(() => lane('HEVC').querySelector('.merge-lane-errors'), 'Source inspection failure was not shown');
    const failureLane = lane('HEVC');
    assert(submit(failureLane).disabled && !submit(lane('H.264')).disabled, 'One unreadable group should not block another group');
    await click('.merge-lane-errors summary', failureLane);
    fail = false;
    await button('重新检查', failureLane);
    await wait(() => failureLane.textContent?.includes('请在输出设置中确认 HDR 转 SDR'), 'HDR confirmation did not appear after retry');
    await click('.merge-lane-output summary', failureLane);
    await click('.merge-hdr-confirm input', failureLane);
    assert(!submit(failureLane).disabled, 'Explicit HDR confirmation allows exporting this group');
    results.push('Group-local inspection failure, retry and HDR confirmation');

    const finished: MergeTaskGroup = { id: 0, status: 'success', progress: 1, outputName: '成品片段.mp4',
      outputPath: 'F:/输出/成品片段 (1).mp4', videos: records.slice(0, 2),
      info: { phase: 'complete', method: 'encode', encoderDetails: ['FFmpeg 8.0.1：hevc_nvenc'] } };
    const failure: MergeTaskGroup = { id: 1, status: 'error', progress: 0, outputName: '其他片段.mp4', error: '源文件不可读取', videos: records.slice(3, 5) };
    tasks = [finished, { ...failure, status: 'running', info: { phase: 'checking', checkedClips: 1, totalClips: 2 } }];
    render(); await pause();
    assert(query('.merge-task-overall').textContent?.includes('检查素材 2 / 2'), 'Panel reports active inspection');
    const clearButton = [...document.querySelectorAll<HTMLButtonElement>('.merge-task-panel footer button')]
      .find(item => item.textContent?.includes('清除已结束任务'))!;
    assert(clearButton.disabled, 'Task records stay available during an active merge');
    clearButton.click();
    assert(!cleared, 'Disabled clear action reached its handler');
    await button('停止任务');
    assert(stopped, 'Cancellation reaches task handler');
    tasks = [finished, failure]; render(); await pause();
    assert(query('.merge-task-overall').textContent?.includes('部分完成') && query('.merge-task-error').textContent?.includes('源文件不可读取'),
      'Panel preserves the successful result when a group fails');
    assert(query('.merge-task-details summary').textContent?.includes('编码详情'), 'Task details identify the FFmpeg diagnostics');
    await click('.merge-task-details summary');
    assert(query('.merge-task-details[open]').textContent?.includes('FFmpeg 8.0.1：hevc_nvenc'), 'The task exposes its FFmpeg and actual encoder');
    await button('重试这组'); await button('播放成品'); await button('打开位置'); await button('原片移入回收站');
    assert(retried === 1 && playedPath === finished.outputPath && openedPath === finished.outputPath && marked === 0,
      'Result actions target the actual output and cleanup is explicit');
    await button('清除已结束任务');
    assert(cleared && !document.querySelector('.merge-task-panel'), 'Finished task cleanup did not reach its handler');
    results.push('Task panel preserves result, retry, cancellation and source cleanup actions and clears ended tasks');
    return results;
  },

  runMergeAppTests: async () => {
    const started: string[][] = [];
    const compressionModes: (string | undefined)[] = [];
    const compressionEncoders: (string | undefined)[] = [];
    const pending: ((result: MergeResult) => void)[] = [];
    let reportProgress: ((progress: number, info?: MergeProgressInfo) => void) | undefined;
    const generated: Video[] = [];
    api.getVideos = async filter => filter.markedForDeletion ? [] : [...records, ...generated];
    api.getFolderTree = async () => [{ id: 1, name: '合并测试目录', path: 'F:/one', parent_id: null, import_root_id: 1, hidden: 0 }];
    api.inspectMergeSources = inspectSources;
    api.onMergeProgress = callback => { reportProgress = callback; };
    api.mergeVideos = async (paths, _duration, _protectedPaths, _name, _directory, settings) => {
      started.push(paths);
      compressionModes.push(settings?.compression);
      compressionEncoders.push(settings?.compressionEncoder);
      return new Promise(resolve => pending.push(resolve));
    };
    root.render(<AppFeedbackProvider><App /></AppFeedbackProvider>);
    const nav = () => [...document.querySelectorAll<HTMLButtonElement>('.sidebar-nav-item')].find(item => item.querySelector('span')?.textContent === '媒体库');
    await wait(() => document.querySelector('.app-shell'), 'App shell did not render');
    await wait(nav, 'App library navigation missing');
    nav()!.click();
    const folder = () => [...document.querySelectorAll<HTMLElement>('.folder-tree-item')].find(item => item.textContent === '合并测试目录');
    await wait(folder, 'Fixture folder missing');
    folder()!.click();
    await wait(() => folder()?.classList.contains('is-selected'), 'Fixture folder was not selected');
    await click('.merge-toolbar-button');
    await wait(() => document.querySelectorAll('.merge-lane-submit:not(:disabled)').length === 2, 'Source groups not ready in production App');
    submit(lane('H.264')).click();
    await wait(() => started.length === 1, 'First job did not start');
    reportProgress?.(.42, { phase: 'encoding' });
    await wait(() => query<HTMLProgressElement>('.merge-view .merge-toolbar-status progress').value === 42, 'Miniature task progress missing');
    assert(query('.merge-view .merge-toolbar-status').textContent?.includes('(1)'), 'Running task is counted');
    const hevc = lane('HEVC');
    await click('.merge-lane-output summary', hevc);
    await select('压缩方式', 'hevc', hevc);
    assert(query<HTMLSelectElement>('[aria-label="压缩质量"]', hevc).value === 'balanced', 'HEVC defaults to balanced quality');
    assert(query<HTMLSelectElement>('[aria-label="编码器"]', hevc).value === 'auto', 'HEVC defaults to GPU priority');
    assert(submit(hevc).textContent?.includes('（压缩）') && hevc.textContent?.includes('HEVC / H.265'),
      'Opting in switches a copy-compatible group to HEVC compression');
    await select('压缩质量', 'quality', hevc);
    await select('编码器', 'cpu', hevc);
    submit(hevc).click();
    await wait(() => query('.merge-view .merge-toolbar-status').textContent?.includes('(2)'), 'Second group was not queued');
    assert(started.length === 1 && !document.querySelector('.merge-task-panel'), 'Submission remains in the workbench and uses one encoder at a time');
    await button('退出合并模式');
    assert(!document.querySelector('.merge-view:not([hidden])') && document.querySelector('.library-content-toolbar'), 'Exit restores the regular library');
    assert(query('.primary-toolbar-row .merge-toolbar-status').textContent?.includes('(2)'), 'Background tasks remain visible in the regular toolbar');
    const firstOutput = 'F:/one/合并成品.mp4';
    generated.push({ ...video(9, firstOutput, 40), folder_id: 1 });
    pending.shift()!({ success: true, path: firstOutput });
    await wait(() => started.length === 2, 'Queued job did not start after leaving the mode');
    assert(compressionModes.join(',') === 'off,quality', 'Each queued job is called with its own selected compression quality');
    assert(compressionEncoders[1] === 'cpu', 'The queued job can explicitly use CPU compression');
    await click('.primary-toolbar-row .merge-toolbar-status');
    assert(query('.merge-task-panel').textContent?.includes('合并成品.mp4'), 'Task panel can open from the normal library');
    pending.shift()!({ success: true, path: 'F:/one/第二个成品.mp4' });
    await wait(() => query('.merge-task-overall').textContent?.includes('2 个成品'), 'Background job results did not update');
    await button('清除已结束任务');
    assert(!document.querySelector('.merge-task-panel') && !document.querySelector('.primary-toolbar-row .merge-toolbar-status'),
      'Clearing finished tasks removes the panel and toolbar result status');
    await click('.merge-toolbar-button');
    assert(laneClips(lane('H.264')) === '1,2,3' && laneClips(lane('HEVC')) === '4,5',
      'Re-entering restores groups without adding completed exports to the draft');
    return 'Production App queues independent groups, reports progress, exits and completes both jobs in the library';
  },

  runMergeTaskClearTests: async () => {
    const finished: MergeTaskGroup = { id: 0, status: 'success', progress: 1, outputName: '成品.mp4', videos: records.slice(0, 2) };
    tasks = [finished, { ...finished, id: 1, status: 'error' }, { ...finished, id: 2, status: 'canceled' }];
    render(); await pause();
    await button('清除已结束任务');
    assert(cleared && !document.querySelector('.merge-task-panel'), 'Terminal task clear action did not close the panel');

    const pending: ((result: MergeResult) => void)[] = [];
    let started = 0;
    let sourceCleanupCalls = 0;
    api.getVideos = async filter => filter.markedForDeletion ? [] : records;
    api.getFolderTree = async () => [{ id: 1, name: '合并测试目录', path: 'F:/one', parent_id: null, import_root_id: 1, hidden: 0 }];
    api.inspectMergeSources = inspectSources;
    api.mergeVideos = async () => { started++; return new Promise(resolve => pending.push(resolve)); };
    api.markMergedSourcesForDeletion = async () => { sourceCleanupCalls++; return { success: true, count: 0 }; };
    root.render(<AppFeedbackProvider><App /></AppFeedbackProvider>);
    await wait(() => document.querySelector('.sidebar-nav-item'), 'App navigation missing');
    const libraryNav = [...document.querySelectorAll<HTMLButtonElement>('.sidebar-nav-item')]
      .find(item => item.querySelector('span')?.textContent === '媒体库')!;
    libraryNav.click();
    const folder = () => [...document.querySelectorAll<HTMLElement>('.folder-tree-item')].find(item => item.textContent === '合并测试目录');
    await wait(folder, 'Fixture folder missing');
    folder()!.click();
    await wait(() => folder()?.classList.contains('is-selected'), 'Fixture folder not selected');
    await click('.merge-toolbar-button');
    await wait(() => document.querySelectorAll('.merge-lane-submit:not(:disabled)').length === 2, 'Merge groups not ready');
    submit(lane('H.264')).click();
    await wait(() => started === 1, 'First merge did not start');
    submit(lane('HEVC')).click();
    await pause();
    await click('.merge-view .merge-toolbar-status');
    pending.shift()!({ success: true, path: 'F:/one/成品.mp4' });
    await wait(() => started === 2, 'Queued merge did not start');
    await pause();
    const clearButton = [...document.querySelectorAll<HTMLButtonElement>('.merge-task-panel footer button')]
      .find(item => item.textContent?.includes('清除已结束任务'))!;
    assert(clearButton.disabled, 'Clear action is enabled during a running merge');
    clearButton.click(); await pause();
    assert(document.querySelectorAll('.merge-task-group').length === 2, 'Running queue lost its records');
    pending.shift()!({ success: false, error: '模拟失败' });
    await wait(() => document.querySelector('.merge-task-group.is-error'), 'Failed task result missing');
    await button('清除已结束任务');
    assert(!document.querySelector('.merge-task-panel') && !document.querySelector('.merge-toolbar-status'),
      'Clearing ended tasks left the panel or toolbar status visible');
    assert(sourceCleanupCalls === 0, 'Clearing task records invoked source cleanup');
    submit(lane('H.264')).click();
    await wait(() => started === 3, 'New merges cannot start after clearing records');
    await click('.merge-view .merge-toolbar-status');
    assert(document.querySelectorAll('.merge-task-group').length === 1, 'Cleared records returned with a new task');
    pending.shift()!({ success: false, canceled: true });
    await wait(() => document.querySelector('.merge-task-group.is-canceled'), 'Canceled task result missing');
    await button('清除已结束任务');
    assert(!document.querySelector('.merge-task-panel'), 'Canceled task cleanup did not close the panel');
    return ['Task panel clears terminal records', 'Production App protects active jobs, clears success/error/canceled records and toolbar status, and accepts new jobs'];
  },
});
