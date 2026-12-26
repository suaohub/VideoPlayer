import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

// 构造合法的 ZIP 归档缓冲区（支持 Stored / Deflate 与 UTF-8 文件名）
function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const dataBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data, 'utf8');
    const method = item.deflate ? 8 : 0;
    const payload = method === 8 ? deflateRawSync(dataBuf) : dataBuf;
    const flags = 0x0800; // UTF-8 filename

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14); // crc32 (unused by reader)
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const dir = await mkdtemp(join(tmpdir(), 'medianest-epub-cbz-test-'));
try {
  const bundlePath = join(dir, 'epub-bundle.mjs');
  const comicBundlePath = join(dir, 'comic-archive-bundle.mjs');
  const mediaBundlePath = join(dir, 'media-bundle.mjs');
  const zipBundlePath = join(dir, 'zip-bundle.mjs');
  await Promise.all([
    build({ entryPoints: ['electron/epub.ts'], bundle: true, platform: 'node', format: 'esm', outfile: bundlePath }),
    build({ entryPoints: ['electron/comicArchive.ts'], bundle: true, platform: 'node', format: 'esm', outfile: comicBundlePath }),
    build({ entryPoints: ['electron/media.ts'], bundle: true, platform: 'node', format: 'esm', outfile: mediaBundlePath }),
    build({ entryPoints: ['electron/zipReader.ts'], bundle: true, platform: 'node', format: 'esm', outfile: zipBundlePath }),
  ]);
  const { readEpubFile, getEpubCoverUrl } = await import(`file:///${bundlePath.replace(/\\/g, '/')}`);
  const { inspectComicArchive, listComicArchiveBook } = await import(`file:///${comicBundlePath.replace(/\\/g, '/')}`);
  const { comicArchiveImageUrl, comicArchiveEntryFromUrl, comicFilePathFromUrl } = await import(`file:///${mediaBundlePath.replace(/\\/g, '/')}`);
  const { readZipEntryByName } = await import(`file:///${zipBundlePath.replace(/\\/g, '/')}`);

  // 1. EPUB 3 (Deflate + nav.xhtml + cover-image + HTML entities + script/style stripping)
  const epubCoverPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xfe, 0xed]);
  const epub3Path = join(dir, 'sample-v3.epub');
  await writeFile(epub3Path, createZipBuffer([
    { name: 'mimetype', data: 'application/epub+zip', deflate: false },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      deflate: true,
    },
    {
      name: 'OEBPS/content.opf',
      data: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>山海行记</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="Images/cover.png" media-type="image/png" properties="cover-image"/><item id="c1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      deflate: true,
    },
    { name: 'OEBPS/Images/cover.png', data: epubCoverPng, deflate: false },
    {
      name: 'OEBPS/nav.xhtml',
      data: `<html><body><nav epub:type="toc"><ol><li><a href="Text/ch1.xhtml">第一章 启程</a></li><li><a href="Text/ch2.xhtml">第二章 海岸线</a></li></ol></nav></body></html>`,
      deflate: true,
    },
    {
      name: 'OEBPS/Text/ch1.xhtml',
      data: `<html><head><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>第一章 启程</h1><p>清晨的海雾&ldquo;温柔&rdquo;而潮湿&hellip;</p><p>第二段 &amp; 数值实体 &#x6D77;&#23736;</p></body></html>`,
      deflate: true,
    },
    {
      name: 'OEBPS/Text/ch2.xhtml',
      data: `<html><body><p>沿着海岸向北出发，风从海上来。</p></body></html>`,
      deflate: true,
    },
  ]));

  const res3 = await readEpubFile(epub3Path);
  assert.equal(res3.title, '山海行记');
  assert.equal(res3.chapters.length, 2);
  assert.equal(res3.chapters[0].title, '第一章 启程');
  assert.equal(res3.chapters[1].title, '第二章 海岸线');
  assert.ok(!res3.content.includes('alert(1)') && !res3.content.includes('color:red'), 'Script/style must be stripped');
  assert.ok(res3.content.includes('“温柔”而潮湿…'), 'Named entities decoded');
  assert.ok(res3.content.includes('第二段 & 数值实体 海岸'), 'Hex/decimal entities decoded');
  assert.equal(res3.content.slice(res3.chapters[0].offset, res3.chapters[0].offset + 6), '第一章 启程');
  assert.equal(res3.content.slice(res3.chapters[1].offset, res3.chapters[1].offset + 7), '第二章 海岸线');
  const epub3CoverUrl = await getEpubCoverUrl(epub3Path);
  assert.ok(epub3CoverUrl, 'EPUB 3 cover-image must resolve');
  const parsedEpub3Cover = comicArchiveEntryFromUrl(epub3CoverUrl);
  assert.ok(parsedEpub3Cover);
  assert.equal(parsedEpub3Cover.entryName, 'OEBPS/Images/cover.png');
  assert.deepEqual(await readZipEntryByName(parsedEpub3Cover.archivePath, parsedEpub3Cover.entryName), epubCoverPng);
  console.log('PASS EPUB 3 parsing, cover-image extraction, chapter offsets, entity decoding, and sanitization');

  // 2. EPUB 2 (NCX TOC + meta[name="cover"] + Stored entries)
  const epub2CoverJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb]);
  const epub2Path = join(dir, 'sample-v2.epub');
  await writeFile(epub2Path, createZipBuffer([
    { name: 'META-INF/container.xml', data: `<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>`, deflate: false },
    {
      name: 'book.opf',
      data: `<package><metadata><meta name="cover" content="img-cover"/></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="img-cover" href="front.jpg" media-type="image/jpeg"/><item id="p1" href="part1.html" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="p1"/></spine></package>`,
      deflate: false,
    },
    { name: 'front.jpg', data: epub2CoverJpg, deflate: false },
    {
      name: 'toc.ncx',
      data: `<ncx><navMap><navPoint id="np1"><navLabel><text>Prologue</text></navLabel><content src="part1.html#top"/></navPoint></navMap></ncx>`,
      deflate: false,
    },
    {
      name: 'part1.html',
      data: `<html><body><p>First paragraph line.</p><p>Second paragraph line.</p></body></html>`,
      deflate: false,
    },
  ]));

  const res2 = await readEpubFile(epub2Path);
  assert.equal(res2.chapters.length, 1);
  assert.equal(res2.chapters[0].title, 'Prologue');
  assert.equal(res2.content.slice(res2.chapters[0].offset, res2.chapters[0].offset + 8), 'Prologue');
  assert.ok(res2.content.includes('First paragraph line.\n\nSecond paragraph line.'));
  const epub2CoverUrl = await getEpubCoverUrl(epub2Path);
  assert.ok(epub2CoverUrl, 'EPUB 2 meta cover must resolve');
  const parsedEpub2Cover = comicArchiveEntryFromUrl(epub2CoverUrl);
  assert.ok(parsedEpub2Cover);
  assert.equal(parsedEpub2Cover.entryName, 'front.jpg');
  assert.deepEqual(await readZipEntryByName(parsedEpub2Cover.archivePath, parsedEpub2Cover.entryName), epub2CoverJpg);
  console.log('PASS EPUB 2 NCX parsing, meta cover extraction, and stored ZIP entries');

  // 3. CBZ multi-chapter listing, natural page order, wrapper stripping, and byte extraction
  const fakeImg1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
  const fakeImg2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x02]);
  const fakeImg10 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x0a]);
  const cbzPath = join(dir, '星际漫游.cbz');
  await writeFile(cbzPath, createZipBuffer([
    { name: '星际漫游/第2话/10.jpg', data: fakeImg10, deflate: false },
    { name: '星际漫游/第1话/2.jpg', data: fakeImg2, deflate: true },
    { name: '星际漫游/第1话/1.png', data: fakeImg1, deflate: false },
    { name: '星际漫游/第2话/1.jpg', data: fakeImg2, deflate: false },
    { name: '__MACOSX/星际漫游/._1.png', data: fakeImg1, deflate: false },
  ]));

  const inspectedCbz = await inspectComicArchive(cbzPath);
  assert.ok(inspectedCbz);
  assert.equal(inspectedCbz.pageCount, 4);
  assert.equal(inspectedCbz.firstEntry, '星际漫游/第1话/1.png');

  const cbzBook = await listComicArchiveBook(cbzPath);
  assert.equal(cbzBook.name, '星际漫游');
  assert.equal(cbzBook.chapters.length, 2);
  assert.equal(cbzBook.chapters[0].name, '第1话');
  assert.equal(cbzBook.chapters[1].name, '第2话');
  assert.equal(cbzBook.chapters[0].pages.length, 2);
  assert.equal(cbzBook.chapters[1].pages.length, 2);

  // Verify URL roundtrip, traversal rejection, and real byte reading
  const firstUrl = cbzBook.chapters[0].pages[0];
  assert.equal(comicFilePathFromUrl(firstUrl), null, 'Archive URL must not be treated as direct file path');
  const parsedUrl = comicArchiveEntryFromUrl(firstUrl);
  assert.ok(parsedUrl);
  assert.equal(parsedUrl.entryName, '星际漫游/第1话/1.png');
  const extracted = await readZipEntryByName(parsedUrl.archivePath, parsedUrl.entryName);
  assert.deepEqual(extracted, fakeImg1);
  assert.equal(comicArchiveEntryFromUrl(comicArchiveImageUrl(cbzPath, '../evil.png')), null, 'Must block path traversal');
  assert.equal(comicArchiveEntryFromUrl(comicArchiveImageUrl(cbzPath, 'secret.txt')), null, 'Must block non-image entry');
  console.log('PASS CBZ chapter grouping, natural sorting, archive URL security and byte extraction');

  // 4. Comic ZIP recognized vs software ZIP rejected
  const comicZipPath = join(dir, 'comic-bundle.zip');
  await writeFile(comicZipPath, createZipBuffer([
    { name: '01.jpg', data: fakeImg2, deflate: false },
    { name: '02.jpg', data: fakeImg10, deflate: false },
  ]));
  assert.ok(await inspectComicArchive(comicZipPath), 'Image-only ZIP must be recognized as comic');

  const softwareZipPath = join(dir, 'tool-release.zip');
  await writeFile(softwareZipPath, createZipBuffer([
    { name: 'icon.png', data: fakeImg1, deflate: false },
    { name: 'app.exe', data: 'MZ...', deflate: false },
  ]));
  assert.equal(await inspectComicArchive(softwareZipPath), null, 'Software ZIP containing .exe must be rejected');
  console.log('PASS comic ZIP detection and software ZIP rejection');
} finally {
  await rm(dir, { recursive: true, force: true });
}
