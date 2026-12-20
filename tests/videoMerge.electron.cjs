const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.argv[2];
app.setPath('userData', path.join(directory, 'user-data'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1280, height: 780, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true } });
  const diagnostics = [];
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 2) diagnostics.push(message); });
  const pause = (ms = 75) => new Promise(resolve => setTimeout(resolve, ms));
  const capture = async (name) => {
    const destination = process.env.MEDIANEST_MERGE_SCREENSHOTS;
    if (!destination) return;
    fs.mkdirSync(destination, { recursive: true });
    fs.writeFileSync(path.join(destination, name + '.png'), (await window.webContents.capturePage()).toPNG());
  };
  try {
    await window.loadFile(path.join(directory, 'index.html'));
    await pause(120);
    if (process.env.MEDIANEST_MERGE_TASK_TESTS === '1') {
      const results = await window.webContents.executeJavaScript('window.runMergeTaskClearTests()');
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
      app.exit(0);
      return;
    }
    const results = await window.webContents.executeJavaScript('window.runMergeTests()');
    await window.webContents.executeJavaScript('window.resetMergeBoard()');
    await pause(220);
    const layout = await window.webContents.executeJavaScript(`(() => {
      const center = element => { const r = element.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
      const clip = id => document.querySelector('[data-merge-clip="' + id + '"]');
      return { from: center(clip(1).querySelector('.merge-clip-preview')), same: center(clip(3)),
        across: center(clip(4)), outside: { x: 10, y: 10 } };
    })()`);
    const mouse = (type, position) => window.webContents.sendInputEvent({ type, ...position, button: 'left', clickCount: 1 });
    const drag = async (from, to, drop = true) => {
      mouse('mouseMove', from);
      mouse('mouseDown', from);
      await pause();
      mouse('mouseMove', { x: from.x + 3, y: from.y + 12 });
      await pause();
      mouse('mouseMove', to);
      await pause(150);
      if (drop) { mouse('mouseUp', to); await pause(); }
    };
    const laneIds = id => window.webContents.executeJavaScript(`
      [...document.querySelectorAll('[data-merge-lane="codec:${id}"] [data-merge-clip]')].map(element => element.dataset.mergeClip).join(',')
    `);
    await drag(layout.from, layout.from);
    if (await window.webContents.executeJavaScript('window.lastPreviewId()') !== undefined)
      throw new Error('Dragging the thumbnail should not trigger preview on release');
    mouse('mouseDown', layout.from);
    mouse('mouseUp', layout.from);
    await pause();
    if (await window.webContents.executeJavaScript('window.lastPreviewId()') !== 1)
      throw new Error('Clicking the thumbnail should preview the clip');
    await drag(layout.from, layout.same);
    if (await laneIds('H.264') !== '2,3,1') throw new Error('Pointer drag did not reorder clip inside the lane');
    const cardBody = () => window.webContents.executeJavaScript(`(() => {
      const r = document.querySelector('[data-merge-clip="1"] .merge-clip-info').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    await drag(await cardBody(), layout.outside);
    if (await laneIds('H.264') !== '2,3,1') throw new Error('Dropping outside should leave order unchanged');
    await drag(await cardBody(), layout.across, false);
    if (!(await window.webContents.executeJavaScript('!!document.querySelector(".merge-lane.is-drop-target .merge-clip.is-drop-target")')))
      throw new Error('Cross-group drag should highlight the target lane and clip');
    await capture('merge-kanban-drag');
    mouse('mouseUp', layout.across);
    await pause();
    if (await laneIds('HEVC') !== '1,4,5' || await laneIds('H.264') !== '2,3')
      throw new Error('Pointer drag did not move the clip to the other lane');
    results.push('Real pointer drag reorders clips, moves across groups, highlights the destination and cancels outside');
    await capture('merge-kanban-day');
    for (const width of [960, 600, 420, 320]) {
      window.setSize(width, 700);
      await pause();
      const layout = await window.webContents.executeJavaScript(`(() => {
        const view = document.querySelector('.merge-view'), board = document.querySelector('.merge-board');
        return { outer: view.scrollWidth <= view.clientWidth + 1, canScroll: board.scrollWidth > board.clientWidth };
      })()`);
      if (!layout.outer || (width <= 420 && !layout.canScroll)) throw new Error('Unexpected horizontal layout at ' + width);
    }
    window.setSize(960, 740);
    await pause();
    await window.webContents.executeJavaScript('document.documentElement.dataset.theme = "night"');
    await capture('merge-kanban-night');
    results.push('The board scrolls horizontally within locally contained lanes from 320 to 1280px');
    window.setSize(1280, 780);
    await pause();
    results.push(await window.webContents.executeJavaScript('window.runMergeAppTests()'));
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: true, results }));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack + '\n' + diagnostics.join('\n') }));
    app.exit(1);
  }
});
