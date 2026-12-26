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
  await build({
    entryPoints: ['electron/epub.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundlePath,
  });
  const { readEpubFile } = await import(`file:///${bundlePath.replace(/\\/g, '/')}`);

  // 1. EPUB 3 (Deflate + nav.xhtml + HTML entities + script/style stripping)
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
      data: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>山海行记</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      deflate: true,
    },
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
  console.log('PASS EPUB 3 parsing, chapter offsets, entity decoding, and script/style sanitization');

  // 2. EPUB 2 (NCX TOC + Stored entries)
  const epub2Path = join(dir, 'sample-v2.epub');
  await writeFile(epub2Path, createZipBuffer([
    { name: 'META-INF/container.xml', data: `<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>`, deflate: false },
    {
      name: 'book.opf',
      data: `<package><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="p1" href="part1.html" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="p1"/></spine></package>`,
      deflate: false,
    },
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
  console.log('PASS EPUB 2 NCX parsing and stored ZIP entries');
} finally {
  await rm(dir, { recursive: true, force: true });
}
