import { api } from '../src/api';
import { revealApplication } from '../src/bootTransition';

const parameters = new URLSearchParams(location.search);
// An offscreen Electron window reports a zero-height screen; model normal/fullscreen displays explicitly.
Object.defineProperty(window.screen, 'height', {
  configurable: true, get: () => parameters.has('fullscreen') ? window.innerHeight : 1080,
});
localStorage.setItem('setting:theme', parameters.get('theme') ?? 'night');
localStorage.setItem('setting:themePalette', parameters.get('palette') ?? 'classic');
let release: () => void;
const dataReady = new Promise<void>(resolve => { release = resolve; });
const getVideos = api.getVideos;
api.getVideos = async filter => {
  await dataReady;
  return getVideos(filter);
};
if (parameters.has('fail-settings')) {
  api.getSetting = async () => { throw new Error('Intentional startup settings failure'); };
}
if (parameters.has('no-animation-api')) {
  Object.defineProperty(Element.prototype, 'animate', { value: undefined, configurable: true });
}
Object.assign(window, { startupCheck: { releaseData: () => release(), revealApplication } });
void import('../src/main');
