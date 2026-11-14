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
  const run = source => win.webContents.executeJavaScript(source);
  const capture = async name => {
    if (!process.env.MEDIANEST_APP_SCREENSHOTS) return;
    fs.mkdirSync(process.env.MEDIANEST_APP_SCREENSHOTS, { recursive: true });
    fs.writeFileSync(path.join(process.env.MEDIANEST_APP_SCREENSHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  try {
    if (WINDOW_MIN_WIDTH !== 960 || win.getMinimumSize()[0] !== WINDOW_MIN_WIDTH) throw new Error('Native minimum width was not reduced to 960px');
    await win.loadFile(path.join(directory, 'index.html'));
    await run(fs.readFileSync(path.join(__dirname, 'appLayout.browser.js'), 'utf8'));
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
    }
    await run('window.appLayoutCheck.library()');
    await capture('library-960');
    await run('window.appLayoutCheck.health()');
    await capture('health-960');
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
