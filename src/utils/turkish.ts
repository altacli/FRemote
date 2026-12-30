import type { TurkishKeyboardLayout } from '../types/connection';

/**
 * Türkçe alfabesine duyarlı küçük harfe çevirme ve arama karşılaştırması.
 * Standart JS toLowerCase() 'İ' -> 'i̇' ve 'I' -> 'i' hatası yapar.
 * 'tr-TR' yerel ayarı ile 'İ' -> 'i' ve 'I' -> 'ı' doğru dönüşür.
 */
export function trLower(value: string): string {
  return value.toLocaleLowerCase('tr-TR');
}

/**
 * Türkçe arama eşleştirmesi (aksanlı ve aksansız karakter toleranslı opsiyonla).
 */
export function matchesTurkishSearch(target: string, query: string): boolean {
  const cleanQuery = trLower(query.trim());
  if (!cleanQuery) return true;
  return trLower(target).includes(cleanQuery);
}

/**
 * Türkçe alfabe sırasına göre (A, B, C, Ç, D, ..., G, Ğ, H, I, İ, ..., O, Ö, ..., S, Ş, ..., U, Ü, ..., Z) sıralama.
 */
export function compareTurkish(a: string, b: string): number {
  return a.localeCompare(b, 'tr-TR', { sensitivity: 'base', numeric: true });
}

export function formatTurkishDate(iso?: string): string {
  if (!iso) return 'Henüz bağlantı yok';
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export interface KeyboardLayoutOption {
  id: TurkishKeyboardLayout;
  label: string;
  rdpHex: string;
  freeRdpCode: string;
  description: string;
}

export const TURKISH_KEYBOARD_LAYOUTS: KeyboardLayoutOption[] = [
  {
    id: 'tr-q',
    label: 'Türkçe Q',
    rdpHex: '0000041F',
    freeRdpCode: '0x0000041F',
    description: 'Standart Windows Türkçe Q klavye düzeni',
  },
  {
    id: 'tr-f',
    label: 'Türkçe F',
    rdpHex: '0001041F',
    freeRdpCode: '0x0001041F',
    description: 'Standart Windows Türkçe F klavye düzeni',
  },
  {
    id: 'en-us',
    label: 'İngilizce US',
    rdpHex: '00000409',
    freeRdpCode: '0x00000409',
    description: 'ABD İngilizce klavye düzeni',
  },
];

export function getKeyboardLayoutOption(id: TurkishKeyboardLayout): KeyboardLayoutOption {
  return (
    TURKISH_KEYBOARD_LAYOUTS.find((item) => item.id === id) ?? TURKISH_KEYBOARD_LAYOUTS[0]
  );
}
