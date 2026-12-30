import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '..', 'src-tauri', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

// CRC32 tablosu (PNG chunk imzalama)
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0; // filter: None
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseHex(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectSdf(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(dst, idx, rgb, alpha) {
  if (alpha <= 0) return;
  const a = Math.min(1, Math.max(0, alpha));
  const inv = 1 - a;
  const da = dst[idx + 3] / 255;
  const outA = a + da * inv;
  if (outA <= 0) return;
  dst[idx] = Math.round((rgb[0] * a + dst[idx] * da * inv) / outA);
  dst[idx + 1] = Math.round((rgb[1] * a + dst[idx + 1] * da * inv) / outA);
  dst[idx + 2] = Math.round((rgb[2] * a + dst[idx + 2] * da * inv) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

// FRemote RDP logosunu 32x32 vektör koordinatlarıyla rasterize et (anti-aliased)
function renderFRemoteIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 32 / size;
  const aa = scale * 0.85;

  const colBlue = parseHex('#1D4ED8');
  const colScreen = parseHex('#0F172A');
  const colBezel = parseHex('#BFDBFE');
  const colArrowA = parseHex('#60A5FA');
  const colArrowB = parseHex('#E0F2FE');

  const cover = (d) => Math.max(0, Math.min(1, 0.5 - d / aa));
  const strokeCover = (d, halfWidth) => cover(Math.abs(d) - halfWidth);
  const segCover = (x, y, x1, y1, x2, y2, halfW) =>
    cover(distToSegment(x, y, x1, y1, x2, y2) - halfW);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const x = (px + 0.5) * scale;
      const y = (py + 0.5) * scale;
      const idx = (py * size + px) * 4;

      // Dış mavi yuvarlatılmış kare
      blend(rgba, idx, colBlue, cover(roundedRectSdf(x, y, 0, 0, 32, 32, 8)));

      // Monitör ekran dolgusu ve çerçevesi
      const screenD = roundedRectSdf(x, y, 5, 7, 22, 14.5, 2.5);
      blend(rgba, idx, colScreen, cover(screenD));
      blend(rgba, idx, colBezel, strokeCover(screenD, 0.75));

      // Üst ok (sağa, #60A5FA)
      const topA = Math.max(
        segCover(x, y, 11, 12.25, 19.5, 12.25, 0.875),
        segCover(x, y, 19.5, 12.25, 17.25, 10, 0.875),
        segCover(x, y, 19.5, 12.25, 17.25, 14.5, 0.875)
      );
      blend(rgba, idx, colArrowA, topA);

      // Alt ok (sola, #E0F2FE)
      const botA = Math.max(
        segCover(x, y, 21, 16.5, 12.5, 16.5, 0.875),
        segCover(x, y, 12.5, 16.5, 14.75, 14.25, 0.875),
        segCover(x, y, 12.5, 16.5, 14.75, 18.75, 0.875)
      );
      blend(rgba, idx, colArrowB, botA);

      // Monitör ayağı
      const standA = Math.max(
        segCover(x, y, 16, 21.5, 16, 24.5, 0.875),
        segCover(x, y, 11.5, 24.5, 20.5, 24.5, 0.875)
      );
      blend(rgba, idx, colBezel, standA);
    }
  }

  return encodePng(size, size, rgba);
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;
  for (const entry of pngEntries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(entry.buf.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.buf.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.buf)]);
}

const p16 = renderFRemoteIcon(16);
const p32 = renderFRemoteIcon(32);
const p48 = renderFRemoteIcon(48);
const p128 = renderFRemoteIcon(128);
const p256 = renderFRemoteIcon(256);
const p512 = renderFRemoteIcon(512);

fs.writeFileSync(path.join(iconsDir, '32x32.png'), p32);
fs.writeFileSync(path.join(iconsDir, '128x128.png'), p128);
fs.writeFileSync(path.join(iconsDir, '128x128@2x.png'), p256);
fs.writeFileSync(path.join(iconsDir, 'icon.png'), p512);
fs.writeFileSync(
  path.join(iconsDir, 'icon.ico'),
  encodeIco([
    { size: 16, buf: p16 },
    { size: 32, buf: p32 },
    { size: 48, buf: p48 },
    { size: 256, buf: p256 },
  ])
);

console.log('FRemote Tauri ikonları üretildi: src-tauri/icons/');
