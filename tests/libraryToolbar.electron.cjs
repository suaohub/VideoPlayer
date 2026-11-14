const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const directory = process.argv[2];
app.setPath('userData', path.join(directory, 'user-data'));
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1800, height: 800, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  try {
    await win.loadFile(path.join(directory, 'index.html'));
    const results = await win.webContents.executeJavaScript(
      fs.readFileSync(path.join(__dirname, 'libraryToolbar.browser.js'), 'utf8'),
    );
    for (const [viewport, content] of [[1280, 920], [760, 420]]) {
      win.setContentSize(viewport, 800);
      await win.webContents.executeJavaScript(`(async () => {
        window.toolbarFixture.setWidth(${content});
        await new Promise(resolve => setTimeout(resolve, 150));
        window.checkToolbarLayout(${content});
      })()`);
    }
    results.push('Native window resizing also preserves controls at 1280px and 760px');
    win.setContentSize(1800, 800);
    if (process.env.MEDIANEST_TOOLBAR_SCREENSHOTS) {
      fs.mkdirSync(process.env.MEDIANEST_TOOLBAR_SCREENSHOTS, { recursive: true });
      for (const [theme, width] of [['day', 1440], ['day', 920], ['day', 420], ['night', 920]]) {
        const bounds = await win.webContents.executeJavaScript(`(async () => {
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
          window.toolbarFixture.setWidth(${width});
          await new Promise(resolve => setTimeout(resolve, 350));
          const rect = document.querySelector('.library-list-header').getBoundingClientRect();
          return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.ceil(rect.height + 12) };
        })()`);
        const screenshot = await win.webContents.capturePage(bounds);
        fs.writeFileSync(path.join(process.env.MEDIANEST_TOOLBAR_SCREENSHOTS, `${theme}-${width}.png`), screenshot.toPNG());
      }
    }
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
    app.exit(1);
  }
}).catch((error) => {
  fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
  app.exit(1);
});
