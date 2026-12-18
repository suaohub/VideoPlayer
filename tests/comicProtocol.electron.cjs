const { app, BrowserWindow, protocol } = require('electron');
const assert = require('node:assert/strict');
const { createReadStream, mkdirSync, writeFileSync } = require('node:fs');
const { stat } = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { Readable } = require('node:stream');

protocol.registerSchemesAsPrivileged([
  { scheme: 'comic', privileges: { secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

const directory = process.argv[2];
const { comicFilePathFromUrl, comicImageUrl } = require(join(directory, 'media.cjs'));
mkdirSync(join(directory, 'profile'), { recursive: true });
app.setPath('userData', join(directory, 'profile'));
const requests = [];

app.whenReady().then(async () => {
  protocol.handle('comic', async request => {
    const filePath = comicFilePathFromUrl(request.url);
    requests.push({ url: request.url, filePath });
    if (!filePath) return new Response(null, { status: 404 });
    let fileSize;
    try { fileSize = (await stat(filePath)).size; }
    catch { return new Response(null, { status: 404 }); }
    const stream = createReadStream(filePath);
    return new Response(Readable.toWeb(stream), {
      headers: { 'Content-Type': 'image/png', 'Content-Length': String(fileSize) },
    });
  });

  const work = join(directory, '作品 100% #测试', '第 1 章');
  const imagePath = join(work, '页 01 #100%.png');
  mkdirSync(work, { recursive: true });
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=32x32', '-frames:v', '1', '-y', imagePath], { windowsHide: true });
  const url = comicImageUrl(imagePath);
  let window;
  try {
    assert.equal(comicFilePathFromUrl(url), imagePath);
    window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
    const html = `<img id="page" src="${url}"><script>window.imageResult = new Promise(resolve => { const image = document.querySelector('#page'); const report = event => resolve({ event: event?.type ?? 'cached', complete: image.complete, width: image.naturalWidth, height: image.naturalHeight, src: image.currentSrc }); if (image.complete) report(); else { image.onload = report; image.onerror = report; } });</script>`;
    const htmlPath = join(directory, 'index.html');
    writeFileSync(htmlPath, html);
    await window.loadFile(htmlPath);
    const result = await Promise.race([
      window.webContents.executeJavaScript('window.imageResult'),
      new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 5000)),
    ]);
    assert.ok(result.event === 'load' || result.event === 'cached');
    assert.equal(result.width, 32);
    assert.equal(result.height, 32);
    writeFileSync(join(directory, 'result.json'), JSON.stringify({ success: true }));
    app.exit(0);
  } catch (error) {
    writeFileSync(join(directory, 'result.json'), JSON.stringify({ success: false, error: error.stack, requests }));
    console.error(error);
    app.exit(1);
  } finally {
    window?.destroy();
  }
});
