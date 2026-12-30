import type { ConnectionProfile, VaultSettings } from '../types/connection';

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  autoLockMinutes: 15,
  defaultGuacamoleUrl: '',
  defaultKeyboardLayout: 'tr-q',
  theme: 'light',
  backupSettings: {
    autoBackupEnabled: true,
    autoBackupIntervalMinutes: 60,
    backupOnEveryChange: true,
    retentionCount: 20,
  },
};

export const SAMPLE_CONNECTION_IDS = new Set([
  'sample-ssh-ist',
  'sample-ssh-ank',
  'sample-rdp-fin',
  'sample-rdp-izmir',
]);

/**
 * Düzenlenmemiş örnek bağlantı kayıtlarını ayırt etmek için yardımcı.
 * Kullanıcı bir profili düzenlediğinde veya parola girdiğinde silinmez.
 */
export function isUntouchedSampleConnection(conn: ConnectionProfile): boolean {
  return (
    SAMPLE_CONNECTION_IDS.has(conn.id) &&
    !conn.password &&
    conn.createdAt === conn.updatedAt
  );
}

/**
 * Yeni kasalar tamamen temiz (boş) olarak başlar.
 */
export function createInitialConnections(): ConnectionProfile[] {
  return [];
}
