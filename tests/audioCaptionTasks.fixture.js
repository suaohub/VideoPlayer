// App fixture API, isolated from local audio, model downloads and the user's library.
const captionListeners = new Set();
const captionResults = new Set();
let captionTask = null;
let captionTaskSequence = 0;
const captionCalls = { requests: [], cancels: 0, legacyCancels: 0 };
const publishCaptionTask = () => {
  for (const listener of captionListeners) listener(structuredClone(captionTask));
};
api.getAudioCaptionTask = async () => structuredClone(captionTask);
api.onAudioCaptionTaskChanged = callback => {
  captionListeners.add(callback);
  return () => captionListeners.delete(callback);
};
api.getAudioCaptions = async path => captionResults.has(path)
  ? { success: true, lrc: '[00:00.00]后台识别完成', srt: null, source: 'sidecar', sidecarLrcExists: true, lrcLocation: 'sidecar', transcriptionModels: { lrc: 'small' } }
  : { success: true, lrc: null, srt: null, source: 'empty' };
api.startAudioCaptionTask = async request => {
  captionCalls.requests.push(structuredClone(request));
  captionTask = {
    id: 'caption-' + ++captionTaskSequence, mode: request.mode, model: request.model, language: request.language,
    items: request.tracks.map((track, index) => ({ ...track, status: index === 0 ? 'running' : 'waiting' })),
    status: 'running', currentIndex: 0, progress: { phase: 'recognition', percent: 15, message: '正在本机识别语音' },
  };
  publishCaptionTask();
  return { success: true, task: structuredClone(captionTask) };
};
api.cancelAudioCaptionTask = async id => {
  if (id !== captionTask?.id) return false;
  captionCalls.cancels += 1;
  captionTask = { ...captionTask, status: 'canceled', progress: null,
    items: captionTask.items.map(item => item.status === 'running' || item.status === 'waiting' ? { ...item, status: 'canceled' } : item) };
  publishCaptionTask();
  return true;
};
api.cancelAudioTranscription = async () => { captionCalls.legacyCancels += 1; return true; };
api.dismissAudioCaptionTask = async id => {
  if (id !== captionTask?.id) return false;
  captionTask = null;
  publishCaptionTask();
  return true;
};
window.captionTaskFixture = {
  calls: captionCalls,
  getTask: () => structuredClone(captionTask),
  progress: percent => {
    captionTask = { ...captionTask, progress: { phase: 'recognition', percent, message: '正在本机识别语音' } };
    publishCaptionTask();
  },
  finish: () => {
    for (const item of captionTask.items) captionResults.add(item.path);
    captionTask = { ...captionTask, status: 'completed', progress: null,
      items: captionTask.items.map(item => ({ ...item, status: 'generated', lrcLocation: 'sidecar' })) };
    publishCaptionTask();
  },
};
