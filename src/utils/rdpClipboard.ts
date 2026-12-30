import { ClipboardData } from 'ironrdp-wasm';

export const MAX_TRANSFER_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_REMOTE_STAGE_TOTAL_BYTES = 30 * 1024 * 1024; // 30 MB
export const REMOTE_CLIPBOARD_CHUNK_BYTES = 512 * 1024; // 512 KB

// MS-RDPECLIP 2.2.5.3 FileContentsRequest dwFlags
export const FILECONTENTS_SIZE = 0x00000001;
export const FILECONTENTS_RANGE = 0x00000002;

export function encodeFileSizeUint64LE(size: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  const safeSize = Math.max(0, Math.trunc(Number.isFinite(size) ? size : 0));
  view.setBigUint64(0, BigInt(safeSize), true);
  return new Uint8Array(buf);
}

/**
 * MS-RDPECLIP 2.2.5.4 FileContentsResponse (SIZE) 8 baytlık little-endian uint64 değerini çözer.
 */
export function decodeFileSizeUint64LE(data: Uint8Array): number | null {
  if (data.byteLength < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sizeBig = view.getBigUint64(0, true);
  if (sizeBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(sizeBig);
}

/**
 * WASM callback içinden gelen ikili veriyi güvenle Uint8Array'e dönüştürür.
 */
export function normalizeToUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value, (n) => Number(n) & 0xff);
  }
  return new Uint8Array(0);
}

/**
 * ClipboardEvent veya DragEvent DataTransfer nesnesinden dosya listesini çıkarır.
 * Bazı WebView2 / Chromium sürümlerinde files boşken items içinde dosya yer alabilir.
 */
export function extractFilesFromDataTransfer(
  data: DataTransfer | null | undefined
): File[] {
  if (!data) return [];
  if (data.files && data.files.length > 0) {
    return Array.from(data.files);
  }
  const fromItems: File[] = [];
  if (data.items) {
    for (let i = 0; i < data.items.length; i += 1) {
      const item = data.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) fromItems.push(file);
      }
    }
  }
  return fromItems;
}

export function formatBytesTr(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) {
    return `${(safe / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} KB`;
  }
  return `${(safe / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
}

/**
 * Yerel düz metni IronRDP ClipboardData nesnesine dönüştürür.
 */
export function buildTextClipboardData(text: string): ClipboardData {
  const data = new ClipboardData();
  data.addText('text/plain', text);
  return data;
}

/**
 * Uzak masaüstünden gelen ClipboardData nesnesinden yalnızca düz metin (text/plain) içeriğini okur.
 * HTML içeriğini düz metin gibi döndürerek panoyu bozmamak için text/html okunmaz.
 */
export function extractTextFromClipboardData(data: ClipboardData): string | null {
  try {
    if (data.isEmpty()) return null;
    const items = data.items();
    let plainText: string | null = null;
    for (const item of items) {
      try {
        const mime = String(item.mimeType() || '').toLowerCase();
        if (plainText === null && (mime === 'text/plain' || mime.startsWith('text/plain;'))) {
          const val = item.value();
          if (typeof val === 'string') {
            plainText = val;
          } else if (val instanceof Uint8Array || val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
            plainText = new TextDecoder('utf-8').decode(normalizeToUint8Array(val));
          }
        }
      } finally {
        item.free();
      }
    }
    return plainText;
  } catch {
    return null;
  }
}

/**
 * navigator.clipboard.writeText başarısız olduğunda (ör. odak dışı WebView2 olayı)
 * gizli textarea + execCommand('copy') ile yedek kopyalama dener.
 */
export function copyTextWithExecCommandFallback(text: string): boolean {
  try {
    const activeEl = document.activeElement as HTMLElement | null;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (activeEl && typeof activeEl.focus === 'function') {
      try {
        activeEl.focus({ preventScroll: true });
      } catch {
        // yok say
      }
    }
    return ok;
  } catch {
    return false;
  }
}

/**
 * Dosya adını tek segmentli ve güvenli hale getirir (dizin kaçışı engellenir).
 */
export function sanitizeTransferFileName(name: string): string {
  const base = name
    .replace(/[/\\]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!base || base === '.' || base === '..') {
    return `dosya_${Date.now()}`;
  }
  return base.slice(0, 180);
}

/**
 * Uzak Windows'tan kopyalanan göreli dosya/klasör yolunu güvenli '/' ayırıcılı hale getirir.
 */
export function sanitizeRelativeTransferPath(rawPath: string, fallbackName: string): string {
  const candidate = (rawPath || fallbackName || '').replace(/[\u0000-\u001f\u007f]/g, '');
  const withoutDrive = candidate.replace(/^[a-zA-Z]:/, '').replace(/\\/g, '/');
  const segments = withoutDrive
    .split('/')
    .map((seg) => seg.trim().replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/, ''))
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => seg.slice(0, 160));
  if (segments.length === 0) {
    return sanitizeTransferFileName(fallbackName);
  }
  return segments.join('/').slice(0, 240);
}

/**
 * Uzak CLIPRDR callback parametresinden geçerli uint32 clipDataId değerini çıkarır.
 */
export function parseClipDataId(raw: unknown): number | null {
  let num = NaN;
  if (typeof raw === 'number') {
    num = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as { clipDataId?: unknown; clip_data_id?: unknown; dataId?: unknown };
    num = Number(obj.clipDataId ?? obj.clip_data_id ?? obj.dataId);
  }
  if (!Number.isFinite(num) || num < 0 || num > 0xffffffff) {
    return null;
  }
  return Math.trunc(num);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface ZipEntryInput {
  path: string;
  isDirectory: boolean;
  bytes?: Uint8Array;
  lastModified?: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(ms?: number): { dosTime: number; dosDate: number } {
  const d = new Date(ms && Number.isFinite(ms) ? ms : Date.now());
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosTime =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    (Math.floor(d.getSeconds() / 2) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Bağımlılıksız UTF-8 destekli STORE (sıkıştırmasız) ZIP arşivi üretir.
 * Windows Gezgini Türkçe dosya/klasör adlarını sorunsuz açar.
 */
export function buildStoredZip(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!cleanPath) continue;
    const entryName = entry.isDirectory
      ? cleanPath.endsWith('/')
        ? cleanPath
        : `${cleanPath}/`
      : cleanPath;
    const nameBytes = encoder.encode(entryName);
    const data = entry.isDirectory ? new Uint8Array(0) : (entry.bytes ?? new Uint8Array(0));
    const crc = computeCrc32(data);
    const { dosTime, dosDate } = toDosDateTime(entry.lastModified);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader);
    if (data.length > 0) localParts.push(data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); // UTF-8
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, entry.isDirectory ? 0x10 : 0x20, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endHeader = new Uint8Array(22);
  const ev = new DataView(endHeader.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralParts.length, true);
  ev.setUint16(10, centralParts.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + centralSize + endHeader.length);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(endHeader, cursor);
  return out;
}

export function triggerBrowserDownload(
  bytes: Uint8Array,
  fileName: string,
  mimeType = 'application/octet-stream'
): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
