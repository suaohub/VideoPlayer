import { createRoot } from 'react-dom/client';
import { VideoMergeView } from '../src/components/VideoMergeView';
import { groupMergeVideos, selectedMergeVolume, mergeVolume, type MergeRequest } from '../src/mergeGroups';
import type { Video } from '../src/types';
import '../src/themes.css';

const video = (id: number, path: string, duration: number | null, ext = '.mp4'): Video => ({
  id, path, duration, ext, name: `clip-${id}${ext}`, width: 1920, height: 1080, size: 100,
  aspect_ratio: 16 / 9, thumbnail_path: null, folder_id: 1, added_at: 1, mtime: 1,
  favorited: 0, marked_for_deletion: 0, video_codec: 'h264',
});
const records = [video(1, 'F:/one/long.mp4', 30), video(2, 'F:/two/short.mp4', 10),
  video(3, 'F:/two/medium.mp4', 20), video(4, 'F:/one/only.mkv', 10, '.mkv'),
  video(5, 'F:/three/unknown.mp4', null), video(6, 'F:/music.mp3', 20, '.mp3')];
let submitted: MergeRequest[] = [];
let canceled = false;
let played: { video: Video; playlist: Video[] } | null = null;
createRoot(document.getElementById('root')!).render(<main className="library-main" style={{ height: '100%' }}><VideoMergeView videos={records} onPlay={(video, playlist) => { played = { video, playlist }; }} onMerge={(requests) => { submitted = requests; }} onCancel={() => { canceled = true; }} /></main>);

const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const checkbox = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const start = () => document.querySelector<HTMLButtonElement>('.merge-view-start')!;
Object.assign(window, { runMergeTests: async () => {
  const results: string[] = [];
  const folders = [{ id: 1, path: 'F:/one' }, { id: 2, path: 'f:/two' }, { id: 3, path: 'D:/three' }];
  assert(selectedMergeVolume([], folders) === null, 'All-videos scope must hide merge');
  assert(selectedMergeVolume([1, 3], folders) === null, 'Two selected drives must hide merge');
  assert(selectedMergeVolume([1, 2], folders) === 'F:', 'Same-drive directories must allow merge');
  assert(selectedMergeVolume([99], folders) === null, 'Unknown folder must hide merge');
  assert(mergeVolume('F:' + String.fromCharCode(92) + 'video.mp4') === 'F:', 'Backslash drive parsing');
  assert(mergeVolume('//server/share/clip.mp4') === '//server/share', 'Network share root');
  results.push('Directory selection gates merge: all videos, multiple drives, same drive');
  const groups = groupMergeVideos(records);
  assert(groups.length === 2, 'Group by format and exclude audio');
  assert(groups[0].videos.map((item) => item.id).join(',') === '2,3,1,5', 'Duration ascending, unknown last, cross-directory');
  assert(groupMergeVideos([...records, records[0]]).flatMap((group) => group.videos).length === 5, 'Deduplicate files');
  assert(groupMergeVideos([records[0], { ...records[1], width: 1280 }]).length === 2, 'Different specifications separated');
  results.push('Format groups, same-drive cross-directory ordering, non-video exclusion');
  await pause();
  assert(document.querySelectorAll('.merge-view-group').length === 2, 'Two visible groups');
  assert(start().disabled, 'No selection cannot submit');
  assert(checkbox('选择第 2 组').disabled, 'Singleton cannot be merged');
  assert(!document.querySelector('.merge-view-member'), 'Collapsed groups defer member rendering');
  document.querySelector<HTMLElement>('.merge-view-group summary')!.click(); await pause();
  document.querySelector<HTMLButtonElement>('[aria-label="播放 clip-2.mp4"]')!.click(); await pause();
  assert(played?.video.id === 2 && played.playlist.map((video) => video.id).join(',') === '2,3,1,5', 'Thumbnail opens correct video with ordered group playlist');
  assert(!checkbox('合并 clip-2.mp4').checked && start().disabled, 'Playback must not select video');
  checkbox('选择第 1 组').click(); await pause();
  document.querySelector<HTMLButtonElement>('[aria-label="播放 clip-2.mp4"]')!.click(); await pause();
  assert(checkbox('合并 clip-2.mp4').checked && checkbox('选择第 1 组').checked, 'Playback preserves existing selection');
  results.push('Thumbnail playback uses group playlist and preserves selection');
  assert(!start().disabled, 'Whole-group selection enables merge');
  checkbox('合并 clip-3.mp4').click(); await pause();
  assert(checkbox('选择第 1 组').indeterminate, 'Partial group checkbox');
  start().click(); await pause();
  assert(submitted.length === 1 && submitted[0].videos.map((item) => item.id).join(',') === '2,1,5', 'Excluded video absent and duration order retained');
  assert(submitted[0].outputName === 'clip-2_合并.mp4', 'Default output follows first included video');
  results.push('Whole-group selection, individual exclusions, ordered task snapshot and default name');
  checkbox('合并 clip-1.mp4').click(); checkbox('合并 clip-5.mp4').click(); await pause();
  assert(start().disabled && document.body.textContent?.includes('只选了 1 个视频'), 'One-member selection blocks submit with reason');
  checkbox('全选可合并组').click(); await pause();
  assert(!start().disabled && checkbox('选择第 1 组').checked, 'Select all restores eligible groups');
  const name = document.querySelector<HTMLInputElement>('[aria-label="第 1 组输出文件名"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(name, '../bad'); name.dispatchEvent(new Event('input', { bubbles: true })); await pause();
  start().click(); await pause();
  assert(document.querySelector('[role=alert]')?.textContent?.includes('文件名'), 'Invalid output name rejected');
  document.querySelector<HTMLButtonElement>('.merge-view-toolbar button')!.click(); await pause();
  assert(canceled, 'Return-to-list action');
  results.push('Single-video guard, select all, invalid filename and return action');
  return results;
} });
