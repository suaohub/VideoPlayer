(async () => {
  const results = [];
  const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const wait = async (predicate, message) => {
    const deadline = performance.now() + 5000;
    while (!predicate()) {
      if (performance.now() > deadline) throw new Error(message);
      await pause();
    }
    await pause();
  };
  const click = async element => { assert(element, 'Missing test control'); element.click(); await pause(120); };
  const findButton = text => [...document.querySelectorAll('button')].find(button => button.textContent.includes(text));
  const fixture = window.captionTaskFixture;
  await click([...document.querySelectorAll('.sidebar-nav-item')].find(button => button.textContent.includes('媒体库')));
  await click([...document.querySelectorAll('.media-tab')].find(button => button.textContent.includes('音频')));
  await wait(() => document.querySelector('.video-card, .video-list-row'), 'Audio library is empty');
  const firstId = document.querySelector('.video-card, .video-list-row').dataset.videoId;
  await click(document.querySelector('.video-card, .video-list-row'));
  await wait(() => document.querySelector('.music-player'), 'Music player did not open');
  await click(document.querySelector('[aria-label="歌词与识别选项"]'));
  await click(findButton('后台识别当前音频'));
  await wait(() => document.querySelector('.music-background-task'), 'Background task did not reach the player');
  await click(document.querySelector('[aria-label="下一首"]'));
  await pause(350);
  assert(fixture.calls.cancels === 0 && fixture.calls.legacyCancels === 0, 'Changing tracks canceled caption generation');
  await click(document.querySelector('[aria-label="关闭播放器"]'));
  await wait(() => !document.querySelector('.music-player'), 'Music player did not close');
  assert(fixture.calls.cancels === 0 && fixture.calls.legacyCancels === 0, 'Closing the player canceled caption generation');
  fixture.progress(63);
  await wait(() => document.querySelector('[aria-label="查看字幕后台任务"]'), 'Global progress entry is missing');
  await click(document.querySelector('[aria-label="查看字幕后台任务"]'));
  await wait(() => document.querySelector('.caption-task-panel')?.textContent.includes('63%'), 'Detached player lost background progress');
  await click(document.querySelector('[aria-label="收起字幕任务面板"]'));
  fixture.finish();
  await wait(() => document.querySelector('[aria-label="查看字幕后台任务"]')?.textContent.includes('完成'), 'Task completion did not reach global status');
  results.push('Single subtitle generation survives track changes and closing the player, with global progress and completion');

  await click(document.querySelector(`[data-video-id="${firstId}"]`));
  await wait(() => document.querySelector('.music-player'), 'Music player did not reopen');
  await wait(() => document.querySelector('.music-caption-line-text')?.textContent.includes('后台识别完成'), 'Saved subtitles were not loaded on reopening the player');
  await click(document.querySelector('[aria-label="歌词与识别选项"]'));
  await click(findButton('后台批量识别'));
  await wait(() => fixture.getTask()?.mode === 'batch', 'Batch task did not start');
  assert(fixture.getTask().items.length > 1, 'Batch did not capture the playback queue');
  await click(document.querySelector('[aria-label="关闭播放器"]'));
  await wait(() => !document.querySelector('.music-player'), 'Player did not close during batch generation');
  assert(fixture.calls.cancels === 0 && fixture.calls.legacyCancels === 0, 'Closing the player canceled the batch');
  await click(document.querySelector('[aria-label="查看字幕后台任务"]'));
  await click(findButton('停止任务'));
  await wait(() => document.querySelector('.caption-task-panel')?.textContent.includes('字幕任务已取消'), 'Global cancellation did not update the task');
  assert(fixture.calls.cancels === 1 && fixture.calls.legacyCancels === 0, 'Cancel used an obsolete task owner');
  await click(findButton('清除结果'));
  await wait(() => !document.querySelector('.caption-task-panel') && !document.querySelector('[aria-label="查看字幕后台任务"]'), 'Task result could not be dismissed');
  results.push('Reopened players load saved lyrics; batch generation survives closing and supports global cancel and result dismissal');
  return results;
})()
