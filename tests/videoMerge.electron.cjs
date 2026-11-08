const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.argv[2];
app.setPath('userData', path.join(directory, 'user-data'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { backgroundThrottling: false, contextIsolation: true } });
  try {
    const css = fs.readFileSync(path.join(directory, 'fixture.css'), 'utf8');
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html data-theme="day"><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;overflow:hidden}' + css + '</style></head><body><div id="root"></div></body></html>'));
    await window.webContents.executeJavaScript(fs.readFileSync(path.join(directory, 'fixture.js'), 'utf8'));
    const results = await window.webContents.executeJavaScript('window.runMergeTests()');
    window.setSize(760, 600);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const fits = await window.webContents.executeJavaScript('document.querySelector(".merge-view").scrollWidth <= document.querySelector(".merge-view").clientWidth');
    if (!fits) throw new Error('Merge view overflows horizontally at narrow width');
    results.push('Merge view fits narrow window');
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
    app.exit(1);
  }
});
