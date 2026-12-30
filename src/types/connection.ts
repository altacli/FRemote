export type ProtocolType = 'ssh' | 'rdp' | 'ftp';

export type FtpsMode = 'none' | 'explicit' | 'implicit';

export type AuthMethod = 'password' | 'privateKey';

export type TurkishKeyboardLayout = 'tr-q' | 'tr-f' | 'en-us';

export interface SshSettings {
  authMethod: AuthMethod;
  privateKey?: string;
  startupCommand?: string;
  keepAliveSeconds: number;
  fontSize: number;
  locale: string;
}

export interface RdpSettings {
  domain?: string;
  keyboardLayout: TurkishKeyboardLayout;
  resolution: 'fullscreen' | '1920x1080' | '1600x900' | '1366x768' | '1280x720';
  colorDepth: 32 | 24 | 16;
  redirectClipboard: boolean;
  redirectDrives: boolean;
  redirectAudio: boolean;
  hiDpiScaling: boolean;
  gatewayUrl?: string;
}

export interface FtpSettings {
  secure: FtpsMode;
  rejectUnauthorized?: boolean;
  initialPath?: string;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  protocol: ProtocolType;
  group: string;
  host: string;
  port: number;
  username: string;
  password: string;
  description?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string;
  ssh?: SshSettings;
  rdp?: RdpSettings;
  ftp?: FtpSettings;
}

export type AutoBackupIntervalMinutes = 0 | 15 | 60 | 360 | 1440;

export interface BackupSettings {
  autoBackupEnabled: boolean;
  autoBackupIntervalMinutes: AutoBackupIntervalMinutes;
  backupOnEveryChange: boolean;
  retentionCount: number;
  lastBackupAt?: string;
}

export interface VaultSettings {
  autoLockMinutes: number;
  defaultGuacamoleUrl: string;
  defaultKeyboardLayout: TurkishKeyboardLayout;
  theme: 'light' | 'dark';
  backupSettings?: BackupSettings;
}

export interface VaultPayload {
  version: 1;
  updatedAt: string;
  connections: ConnectionProfile[];
  folders?: string[];
  settings: VaultSettings;
}

export interface EncryptedVaultEnvelope {
  format: 'uzakbag-vault';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string; // Base64
  iv: string; // Base64
  ciphertext: string; // Base64
  savedAt: string;
}

export type WorkspaceTabKind =
  | 'overview'
  | 'quickconnect'
  | 'ssh'
  | 'rdp'
  | 'ftp'
  | 'vault'
  | 'security'
  | 'backup'
  | 'architecture';

export interface WorkspaceTab {
  id: string;
  kind: WorkspaceTabKind;
  title: string;
  connectionId?: string;
  closable: boolean;
  openSftp?: boolean;
}
