import { ClipboardData } from 'ironrdp-wasm';

export const MAX_TRANSFER_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export function formatBytesTr(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} KB`;
  }
  return `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
}

/**
 * Yerel metni IronRDP ClipboardData nesnesine dönüştürür.
 * Çağıran taraf kullanımdan sonra nesneyi onClipboardPaste içine verebilir.
 */
export function buildTextClipboardData(text: string): ClipboardData {
  const data = new ClipboardData();
  data.addText('text/plain', text);
  return data;
}

/**
 * Uzak masaüstünden gelen ClipboardData nesnesinden düz metin içeriğini güvenle okur.
 */
export function extractTextFromClipboardData(data: ClipboardData): string | null {
  try {
    if (data.isEmpty()) return null;
    const items = data.items();
    for (const item of items) {
      const mime = item.mimeType();
      const val = item.value();
      item.free();
      if (mime === 'text/plain' && typeof val === 'string') {
        return val;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Uzak sunucuya yazılacak dosya adını güvenli hale getirir (dizin kaçışı engellenir).
 */
export function sanitizeTransferFileName(name: string): string {
  const base = name.replace(/[/\\]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!base || base === '.' || base === '..') {
    return `dosya_${Date.now()}`;
  }
  return base.slice(0, 180);
}
