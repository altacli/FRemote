import type { EncryptedVaultEnvelope } from '../types/connection';
import { downloadEnvelopeJson } from './cryptoVault';

export const LOCAL_SNAPSHOTS_KEY = 'uzakbag.backup_snapshots.v1';

export interface LocalBackupSnapshot {
  id: string;
  savedAt: string;
  tag: 'auto' | 'manual' | 'change';
  size: number;
  envelope: EncryptedVaultEnvelope;
}

export interface ServerBackupFile {
  fileName: string;
  size: number;
  modifiedAt: string;
}

export interface ServerBackupStatus {
  ok: boolean;
  directory: string;
  count: number;
  totalBytes: number;
  latestSavedAt: string | null;
  files: ServerBackupFile[];
}

export function formatBackupFileName(tag?: string): string {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const safeTag = tag ? `-${tag.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}` : '';
  return `fremote-kasa-${stamp}${safeTag}.vault.json`;
}

export function supportsSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window;
}

/**
 * Kullanıcının seçtiği herhangi bir disk konumuna (D:\Yedekler, OneDrive vb.)
 * şifreli yedeği doğrudan kaydeder; tarayıcı desteklemezse normal indirmeye düşer.
 */
export async function saveBackupToChosenLocation(
  envelope: EncryptedVaultEnvelope,
  tag?: string
): Promise<{ method: 'picker' | 'download' | 'cancelled'; fileName: string }> {
  const suggestedName = formatBackupFileName(tag);
  const jsonText = JSON.stringify(envelope, null, 2);

  if (supportsSaveFilePicker()) {
    try {
      const picker = (window as unknown as {
        showSaveFilePicker: (opts: unknown) => Promise<{
          name: string;
          createWritable: () => Promise<{
            write: (data: string) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }).showSaveFilePicker;

      const handle = await picker({
        suggestedName,
        types: [
          {
            description: 'FRemote Şifreli Kasa Yedeği',
            accept: { 'application/json': ['.vault.json', '.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      return { method: 'picker', fileName: handle.name || suggestedName };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { method: 'cancelled', fileName: suggestedName };
      }
      // Picker iframe / politika engeli varsa standart indirmeye düş
    }
  }

  downloadEnvelopeJson(envelope, suggestedName);
  return { method: 'download', fileName: suggestedName };
}

export function loadLocalSnapshots(): LocalBackupSnapshot[] {
  try {
    const raw = localStorage.getItem(LOCAL_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LocalBackupSnapshot[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) => item && item.id && item.envelope?.format === 'uzakbag-vault'
    );
  } catch {
    return [];
  }
}

export function saveLocalSnapshot(
  envelope: EncryptedVaultEnvelope,
  tag: 'auto' | 'manual' | 'change',
  retentionCount = 10
): boolean {
  const serializedEnvelope = JSON.stringify(envelope);
  const nextEntry: LocalBackupSnapshot = {
    id: crypto.randomUUID(),
    savedAt: new Date().toISOString(),
    tag,
    size: serializedEnvelope.length,
    envelope,
  };

  const maxKeep = Math.min(Math.max(retentionCount, 3), 15);
  let next = [nextEntry, ...loadLocalSnapshots()].slice(0, maxKeep);

  // Tarayıcı localStorage kotasını aşmamak için gerekirse en eski kayıtları düş
  while (next.length > 0) {
    try {
      localStorage.setItem(LOCAL_SNAPSHOTS_KEY, JSON.stringify(next));
      return true;
    } catch {
      next = next.slice(0, -1);
    }
  }
  return false;
}

export function deleteLocalSnapshot(id: string): void {
  const next = loadLocalSnapshots().filter((s) => s.id !== id);
  try {
    localStorage.setItem(LOCAL_SNAPSHOTS_KEY, JSON.stringify(next));
  } catch {
    // yok say
  }
}

export async function fetchServerBackupStatus(): Promise<ServerBackupStatus | null> {
  try {
    const res = await fetch('/api/backups/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ServerBackupStatus;
  } catch {
    return null;
  }
}

export async function saveBackupToServerDisk(
  envelope: EncryptedVaultEnvelope,
  retentionCount: number,
  tag?: string
): Promise<{ ok: boolean; fileName?: string; size?: number; savedAt?: string; message?: string }> {
  try {
    const res = await fetch('/api/backups/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope, retentionCount, tag }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      fileName?: string;
      size?: number;
      savedAt?: string;
      message?: string;
    };
    return data;
  } catch {
    return { ok: false, message: 'Sunucu disk yedekleme servisine ulaşılamadı.' };
  }
}

export async function readServerBackupEnvelope(
  fileName: string
): Promise<EncryptedVaultEnvelope> {
  const res = await fetch(`/api/backups/read/${encodeURIComponent(fileName)}`, {
    cache: 'no-store',
  });
  const data = (await res.json()) as {
    ok: boolean;
    envelope?: EncryptedVaultEnvelope;
    message?: string;
  };
  if (!res.ok || !data.ok || !data.envelope) {
    throw new Error(data.message || 'Sunucu yedeği okunamadı.');
  }
  return data.envelope;
}

export async function deleteServerBackupFile(fileName: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/backups/${encodeURIComponent(fileName)}`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}
