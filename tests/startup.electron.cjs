const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.argv[2];
app.setPath('userData', path.join(directory, 'user-data'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition, message) => { if (!condition) throw new Error(message); };

app.whenReady().then(async () => {
  const results = [];
  const windows = [];
  const screenshot = async (win, name) => {
    if (!process.env.MEDIANEST_STARTUP_SCREENSHOTS) return;
    fs.mkdirSync(process.env.MEDIANEST_STARTUP_SCREENSHOTS, { recursive: true });
    fs.writeFileSync(path.join(process.env.MEDIANEST_STARTUP_SCREENSHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  const state = win => win.webContents.executeJavaScript(`({
    phase: document.documentElement.dataset.bootState,
    stage: document.querySelector('#boot-splash')?.dataset.stage,
    rootVisible: getComputedStyle(document.querySelector('#root')).visibility,
    inert: document.querySelector('#root').hasAttribute('inert'),
    entering: document.querySelector('#root').classList.contains('app-entering'),
    splash: !!document.querySelector('#boot-splash'),
    opacity: Number(getComputedStyle(document.querySelector('#boot-splash') ?? document.body).opacity),
    flying: document.querySelectorAll('.boot-flying-mark').length,
    effects: document.querySelectorAll('.boot-handoff-effects').length,
    clip: getComputedStyle(document.querySelector('#root')).clipPath,
    logoVisible: getComputedStyle(document.querySelector('.brand-mark img') ?? document.body).visibility,
    theme: document.documentElement.dataset.theme,
    palette: document.documentElement.dataset.palette,
    source: document.querySelector('.splash-mark img')?.getBoundingClientRect().toJSON(),
    target: document.querySelector('.brand-mark img')?.getBoundingClientRect().toJSON(),
    sourceOpacity: Number(getComputedStyle(document.querySelector('.splash-mark') ?? document.body).opacity),
  })`);
  const wait = async (win, predicate, message) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const value = await state(win);
      if (predicate(value)) return value;
      await pause(20);
    }
    throw new Error(message + ': ' + JSON.stringify(await state(win)));
  };
  try {
    for (const settings of [
      { theme: 'night', width: 1280 },
      { theme: 'day', width: 960 },
      { theme: 'night', width: 1280, palette: 'sunset' },
      { theme: 'day', width: 960, palette: 'forest' },
      { theme: 'night', width: 960, palette: 'lunar' },
      { theme: 'night', width: 960, slow: true },
      { theme: 'night', width: 960, fullscreen: true },
      { theme: 'day', width: 960, reduced: true },
      { theme: 'night', width: 960, fail: true },
      { theme: 'night', width: 960, noAnimation: true },
      { theme: 'night', width: 960, paused: true },
      { theme: 'night', width: 960, resize: true },
    ]) {
      const name = settings.palette ?? (settings.slow ? 'slow' : settings.fullscreen ? 'fullscreen' : settings.reduced ? 'reduced' : settings.fail ? 'failure' : settings.noAnimation ? 'fallback' : settings.paused ? 'paused' : settings.resize ? 'resize' : settings.theme);
      const win = new BrowserWindow({ show: false, frame: false, width: settings.width, height: settings.fullscreen ? 720 : 640,
        webPreferences: { offscreen: true, backgroundThrottling: false } });
      windows.push(win);
      await win.loadFile(path.join(directory, 'index.html'), { query: {
        theme: settings.theme, palette: settings.palette ?? 'classic', ...(settings.fail ? { 'fail-settings': '1' } : {}),
        ...(settings.fullscreen ? { fullscreen: '1' } : {}),
        ...(settings.noAnimation ? { 'no-animation-api': '1' } : {}),
      } });
      if (settings.reduced) {
        win.webContents.debugger.attach('1.3');
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
      }
      await win.webContents.executeJavaScript(`new Promise(resolve => {
        const timeout = setTimeout(() => { clearInterval(timer); resolve(); }, 5000);
        const timer = setInterval(() => { if (window.startupCheck && document.querySelector('.brand-mark img')) { clearInterval(timer); clearTimeout(timeout); resolve(); } }, 10);
      })`);
      if (!settings.fail) {
        await pause(settings.reduced ? 50 : 1900);
        const loading = await state(win);
        assert(loading.splash && loading.rootVisible === 'hidden' && loading.inert, 'Application was exposed before data finished loading');
        assert(loading.stage === 'library', 'Startup did not show the real media-loading stage');
        assert(loading.theme === settings.theme, 'Splash changed the selected theme');
        assert(loading.palette === (settings.palette ?? 'classic'), 'Splash changed the selected palette');
        await win.webContents.executeJavaScript(`(() => {
          for (const selector of ['.splash-title', '.splash-copy', '.splash-mark', '.splash-visual', '.splash-cinema', '.splash-audio', '.splash-reading', '.splash-comic']) {
            const rect = document.querySelector(selector).getBoundingClientRect();
            if (rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight) throw new Error('Splash content is clipped: ' + selector);
          }
          if (document.querySelectorAll('.splash-tile').length !== 4) throw new Error('Missing one of the four product media forms');
          if (document.querySelector('.splash-cinema svg').getBoundingClientRect().width < 100) throw new Error('Cinema illustration is too small');
          const book = document.querySelector('.splash-reading');
          if (getComputedStyle(book).zIndex <= getComputedStyle(document.querySelector('.splash-cinema')).zIndex) throw new Error('Reading pages are hidden behind cinema');
        })()`);
        await screenshot(win, 'splash-' + name);
        await win.webContents.executeJavaScript('window.startupCheck.releaseData()');
      }
      if (!settings.noAnimation) {
        const entering = await wait(win, value => value.phase === 'entering', 'Startup handoff did not begin');
        assert(entering.rootVisible === 'visible' && entering.inert && entering.entering, 'Handoff did not reveal a protected application behind the splash');
        const flyingCount = settings.reduced || settings.fullscreen ? 0 : 1;
        assert(entering.flying === flyingCount, 'Logo flight did not respect the motion setting or hidden titlebar: ' + JSON.stringify(entering));
        assert(entering.effects === (settings.reduced ? 0 : 1), 'Light effects did not respect the motion setting');
        if (settings.reduced) assert(entering.clip === 'none', 'Reduced motion still uses the expanding reveal');
        if (flyingCount) assert(entering.sourceOpacity === 0, 'Original splash logo is still visible underneath the flying logo');
        if (settings.paused) {
          await win.webContents.executeJavaScript('document.getAnimations().forEach(animation => animation.pause())');
        } else if (settings.resize) {
          win.setSize(1120, 720);
        } else if (!settings.reduced) {
          await win.webContents.executeJavaScript('window.startupCheck.revealApplication()');
          const repeated = await state(win);
          assert(repeated.flying === flyingCount && repeated.effects === 1, 'Repeated readiness created duplicate transition effects');
          await pause(450);
          const middle = await state(win);
          assert(middle.splash && middle.opacity > 0 && middle.opacity < 1 && middle.flying === flyingCount, 'Splash was removed before the crossfade finished');
          assert(middle.clip.startsWith('circle('), 'Application did not use the expanding circular reveal');
          await screenshot(win, 'handoff-' + name);
          await pause(270);
          await screenshot(win, 'unfold-' + name);
        }
      }
      const completed = await wait(win, value => value.phase === 'complete', 'Startup did not clean up its transition');
      assert(!completed.splash && !completed.flying && !completed.effects && !completed.inert && !completed.entering && completed.clip === 'none', 'Startup left an overlay, logo, reveal mask or interaction lock behind');
      assert(completed.logoVisible === 'visible', 'Toolbar logo was not restored');
      await pause(80);
      await screenshot(win, 'ready-' + name);
      results.push(`${name}, ${settings.width}px: data readiness, ${settings.reduced ? 'reduced motion' : settings.noAnimation ? 'animation fallback' : settings.paused ? 'paused-animation recovery' : settings.resize ? 'resize recovery' : 'logo flight, circular reveal and staged entrance'}, usable main window and cleanup`);
      win.destroy();
    }
    if (process.env.MEDIANEST_TEST_BUILT_STARTUP === '1') {
      const win = new BrowserWindow({ show: false, frame: false, width: 1280, height: 640,
        webPreferences: { offscreen: true, backgroundThrottling: false } });
      windows.push(win);
      await win.loadFile(path.join(__dirname, '../dist/renderer/index.html'), { query: { theme: 'night' } });
      await wait(win, value => value.phase === 'complete', 'Built application did not finish its startup');
      const built = await state(win);
      assert(!built.splash && !built.inert && !built.flying && !built.effects && built.clip === 'none', 'Built application still has a startup overlay');
      await pause(80);
      await screenshot(win, 'ready-built');
      win.destroy();
      results.push('Production HTML, bundled CSS, logo assets and main application finish startup successfully');
    }
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
    app.exit(0);
  } catch (error) {
    const current = windows.findLast(win => !win.isDestroyed());
    if (current) await screenshot(current, 'startup-error').catch(() => {});
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
    app.exit(1);
  }
});
