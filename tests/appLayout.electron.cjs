const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.argv[2];
const { WINDOW_MIN_WIDTH } = require(path.join(directory, 'layout.cjs'));
app.setPath('userData', path.join(directory, 'user-data'));
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, frame: false, width: 1280, height: 800, minWidth: WINDOW_MIN_WIDTH,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  const diagnostics = [];
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) diagnostics.push(message);
  });
  const results = [];
  const run = async source => {
    try {
      return await win.webContents.executeJavaScript(source);
    } catch (error) {
      throw new Error(`Failed step [${source.slice(0, 80)}]: ${error.message || error}`);
    }
  };
  const capture = async name => {
    if (!process.env.MEDIANEST_APP_SCREENSHOTS) return;
    fs.mkdirSync(process.env.MEDIANEST_APP_SCREENSHOTS, { recursive: true });
    fs.writeFileSync(path.join(process.env.MEDIANEST_APP_SCREENSHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  try {
    if (WINDOW_MIN_WIDTH !== 960 || win.getMinimumSize()[0] !== WINDOW_MIN_WIDTH) throw new Error('Native minimum width was not reduced to 960px');
    await win.loadFile(path.join(directory, 'index.html'));
    await run(fs.readFileSync(path.join(__dirname, 'appLayout.browser.js'), 'utf8'));
    if (process.env.MEDIANEST_TEST_THUMBNAIL_NAV === '1') {
      await run(`(async () => {
        const pause = () => new Promise(resolve => setTimeout(resolve, 50));
        const wait = async predicate => { for (let i = 0; i < 100; i++) { if (predicate()) return; await pause(); } throw new Error('Thumbnail navigation wait timed out'); };
        const video = await window.prepareThumbnailFailureTest();
        await wait(() => document.querySelector('.sidebar-footer-health'));
        document.querySelector('.sidebar-footer-health').click();
        await wait(() => document.querySelector('.health-log-toggle'));
        document.querySelector('.health-log-toggle').click();
        await wait(() => document.querySelector('.health-failure-path-btn'));
        document.querySelector('.health-failure-path-btn').click();
        await wait(() => document.querySelector('.video-list-row'));
        const search = document.querySelector('[aria-label="搜索媒体名称或路径"]');
        if (search.value !== video.name) throw new Error('Failure navigation did not search the video name');
        const rows = [...document.querySelectorAll('.video-list-row')];
        if (!rows.length || rows.some(row => !row.textContent.includes(video.name))) throw new Error('List contains unrelated results');
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 600, clientY: 300 }));
        await pause();
        if (search.value !== video.name) throw new Error('Pointer movement changed the name filter');
      })()`);
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results: ['Thumbnail failure navigation opens the list with the video name filter and preserves it after pointer movement'] }));
      app.exit(0);
      return;
    }
    if (process.env.MEDIANEST_TEST_AUDIO_CAPTIONS === '1') {
      const captionResults = await run(fs.readFileSync(path.join(__dirname, 'audioCaptionTasks.browser.js'), 'utf8'));
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results: captionResults }));
      app.exit(0);
      return;
    }
    if (process.env.MEDIANEST_TEST_COMIC_UI === '1') {
      await run('window.appLayoutCheck.comicReader()');
      await run('window.appLayoutCheck.closeComicReader()');
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results: ['Comic chapter navigation, single/double/scroll modes and reading position'] }));
      app.exit(0);
      return;
    }
    if (process.env.MEDIANEST_TEST_MEDIA_UI === '1') {
      for (const width of [1280, 960]) {
        win.setSize(width, 800);
        await run('window.appLayoutCheck.waitForResize()');
        await run('window.appLayoutCheck.musicPlayer()');
        await capture('music-player-' + width);
        await run("document.querySelector('[aria-label=\"播放队列\"]').click()");
        await run('window.appLayoutCheck.waitForResize()');
        await capture('music-stage-' + width);
        await run('window.appLayoutCheck.closeMusicPlayer()');
        await run('window.appLayoutCheck.textReader()');
        await capture('text-reader-' + width);
        await run('window.appLayoutCheck.closeTextReader()');
        await run('window.appLayoutCheck.comicReader()');
        await capture('comic-reader-' + width);
        await run('window.appLayoutCheck.closeComicReader()');
        results.push(`${width}px music, search and chapter reader interactions passed`);
      }
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
      app.exit(0);
      return;
    }
    await run('window.appLayoutCheck.overviewClickStability()');
    results.push('Clicking videos on Overview keeps topbar, hero, continue watching and recent shelves at zero layout shift');
    await run('window.appLayoutCheck.overviewWallpaper()');
    results.push('Overview wallpaper works in both themes, independent from content cards, with persistent on/off control');
    await run('window.appLayoutCheck.themePalettes()');
    results.push('Each palette has working artwork and distinct day/night accents, and custom wallpaper takes priority');
    if (process.env.MEDIANEST_APP_SCREENSHOTS) {
      for (const mode of ['day', 'night']) {
        for (const palette of ['sakura', 'snow', 'maple']) {
          await run(`window.appLayoutCheck.showThemeScene("${mode}", "${palette}")`);
          await capture(`scene-${palette}-${mode}`);
        }
      }
      await run('window.appLayoutCheck.showThemeScene("day", "classic")');
    }
    await run('window.appLayoutCheck.clearPlaybackHistory()');
    results.push('Playback history cleanup confirms, cancels safely, clears all records and preserves library/settings');
    await run('window.appLayoutCheck.completedHealthTasks()');
    results.push('Completed health tasks auto-dismiss; new tasks survive old timers; failures remain and can be dismissed');
    await run('window.appLayoutCheck.musicPlayer()');
    results.push('Music queue, navigation, shuffle and playback options work in the player');
    await capture('music-player');
    await run('window.appLayoutCheck.closeMusicPlayer()');
    await run('window.appLayoutCheck.textReader()');
    results.push('Reader bookmarks, search, progress navigation and chapter view work');
    await capture('text-reader');
    await run('window.appLayoutCheck.closeTextReader()');
    for (const width of [1280, 1080, 1000, 960]) {
      win.setSize(width, 800);
      await run('window.appLayoutCheck.waitForResize()');
      const check = await run('window.appLayoutCheck.allPages()');
      results.push(`${width}px window: ${check}`);
    }
    await run('window.appLayoutCheck.settingsInteractions()');
    results.push('Settings fuzzy category search, source list, hidden-directory picker, themes, sliders, switches and help work within a stable frame');
    if (process.env.MEDIANEST_APP_SCREENSHOTS) {
      for (const width of [1280, 960]) {
        win.setSize(width, 800);
        await run('window.appLayoutCheck.waitForResize()');
        await run('window.appLayoutCheck.settings()');
        for (const [label, name] of [['媒体库', 'library'], ['视频整理', 'organize'], ['隐藏目录', 'hidden'], ['外观', 'appearance']]) {
          await run(`window.appLayoutCheck.selectSettings(${JSON.stringify(label)})`);
          await capture(`settings-${name}-${width}`);
        }
        await run('window.appLayoutCheck.closeSettings()');
      }
      win.setSize(1280, 800);
      await run('window.appLayoutCheck.waitForResize()');
      await run('window.appLayoutCheck.library()');
      await run('window.appLayoutCheck.settings()');
      await run('window.appLayoutCheck.selectSettings("外观")');
      const originalBlur = await run('document.querySelector("#settings-backdrop-blur").value');
      for (const value of [0, 30]) {
        await run(`window.appLayoutCheck.setSettingsBlur(${value})`);
        await capture(`settings-background-blur-${value}`);
      }
      await run(`window.appLayoutCheck.setSettingsBlur(${JSON.stringify(originalBlur)})`);
      await run('window.appLayoutCheck.closeSettings()');
      win.setSize(960, 800);
      await run('window.appLayoutCheck.waitForResize()');
    }
    await run('window.appLayoutCheck.library()');
    await capture('library-960');
    await run('window.appLayoutCheck.health()');
    await capture('health-960');
    await run('window.appLayoutCheck.analysis()');
    // Reopen after its media-navigation assertion to capture the analysis page itself.
    await run("[...document.querySelectorAll('.sidebar-nav-item')].find(button => button.querySelector('span')?.textContent === '文件分析').click()");
    await run('window.appLayoutCheck.waitForResize()');
    await capture('analysis-960');
    await run('window.appLayoutCheck.settings()');
    await capture('settings-960');
    await run('window.appLayoutCheck.closeSettings()');
    await run('window.appLayoutCheck.library()');
    await run('window.appLayoutCheck.collapsedSidebar()');
    results.push('Sidebar collapse/restore and list selection fit the minimum window');
    await run('window.appLayoutCheck.toggleTheme()');
    await run('window.appLayoutCheck.allPages()');
    results.push('Dark theme also fits the minimum window');
    if (process.env.MEDIANEST_APP_SCREENSHOTS) {
      await run('window.appLayoutCheck.settings()');
      for (const [label, name] of [['媒体库', 'library'], ['隐藏目录', 'hidden'], ['外观', 'appearance']]) {
        await run(`window.appLayoutCheck.selectSettings(${JSON.stringify(label)})`);
        await capture(`settings-${name}-night-960`);
      }
      await run('window.appLayoutCheck.closeSettings()');
    }
    await run('window.appLayoutCheck.library()');
    await capture('library-night-960');
    await run('window.appLayoutCheck.analysis()');
    await run("[...document.querySelectorAll('.sidebar-nav-item')].find(button => button.querySelector('span')?.textContent === '文件分析').click()");
    await run('window.appLayoutCheck.waitForResize()');
    await capture('analysis-night-960');
    await run('localStorage.setItem("setting:themePalette", "maple")');
    await win.loadFile(path.join(directory, 'index.html'));
    await run(fs.readFileSync(path.join(__dirname, 'appLayout.browser.js'), 'utf8'));
    if (await run('document.documentElement.dataset.palette') !== 'maple') throw new Error('Saved palette did not restore on reload');
    results.push('Palette selection restores on reload');
    win.setSize(960, 800);
    await run('window.appLayoutCheck.waitForResize()');
    for (const palette of ['sakura', 'snow', 'maple']) {
      await run(`window.appLayoutCheck.showThemeScene("night", "${palette}")`);
      await capture(`scene-${palette}-960`);
    }
    await run('window.appLayoutCheck.library()');
    await run(`document.querySelector('[aria-label="网格视图"]').click()`);
    await run('window.appLayoutCheck.waitForResize()');
    const themedGrid = await run(`(() => {
      const card = document.querySelector('.video-card');
      return card && card.querySelector('.video-card-copy') && getComputedStyle(card).borderTopRightRadius === '16px';
    })()`);
    if (!themedGrid) throw new Error('Theme treatment is missing from real grid cards');
    await capture('grid-lunar-960');
    results.push('Illustrated themes fit the minimum window and style real library grid cards');
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
    app.exit(0);
  } catch (error) {
    await capture('failure').catch(() => {});
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack + '\n' + diagnostics.join('\n') }));
    app.exit(1);
  }
}).catch(error => {
  fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
  app.exit(1);
});
