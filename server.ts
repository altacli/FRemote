import express from 'express';
import http from 'http';
import net from 'net';
import tls from 'tls';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { Readable, Writable } from 'stream';
import { Client as FtpClient, FileType as FtpFileType } from 'basic-ftp';
import { Client as SshClient, type ClientChannel, type SFTPWrapper } from 'ssh2';
import {
  decodeRDCleanPathRequest,
  encodeRDCleanPathError,
  encodeRDCleanPathResponse,
  RDCLEANPATH_ERR_GENERAL,
} from './rdcleanpath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const IS_DESKTOP = process.env.FREMOTE_DESKTOP === '1';
const HOST = process.env.HOST || (IS_DESKTOP ? '127.0.0.1' : '0.0.0.0');

// Bulut meta veri servislerine (SSRF) erişimi engelleyen güvenlik filtresi
function isBlockedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) return true;

  const blockedExact = new Set([
    '0.0.0.0',
    '169.254.169.254',
    '169.254.170.2',
    'metadata.google.internal',
    'metadata',
    'metadata.internal',
  ]);
  if (blockedExact.has(host)) return true;

  // Link-local IPv4 (169.254.0.0/16) & IPv6 (fe80::)
  if (host.startsWith('169.254.')) return true;
  if (host.startsWith('fe80:')) return true;

  // Yalnızca geçerli hostname / IPv4 / IPv6 karakterleri
  if (!/^[a-z0-9.:-]+$/i.test(host)) return true;

  return false;
}

function isValidPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

function isAllowedOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const hostHeader = String(req.headers.host || '').trim().toLowerCase();
    return originHost === hostHeader || (forwardedHost !== '' && originHost === forwardedHost);
  } catch {
    return false;
  }
}

interface SshConnectMessage {
  type: 'connect';
  host: string;
  port: number;
  username: string;
  authMethod: 'password' | 'privateKey';
  password?: string;
  privateKey?: string;
  startupCommand?: string;
  locale?: string;
  cols?: number;
  rows?: number;
}

interface SshDataMessage {
  type: 'data';
  data: string;
}

interface SshResizeMessage {
  type: 'resize';
  cols: number;
  rows: number;
}

interface SshDisconnectMessage {
  type: 'disconnect';
}

interface SshUploadFileMessage {
  type: 'upload';
  fileName: string;
  base64: string;
  targetDir?: string;
}

interface SftpListMessage {
  type: 'sftp_list';
  path?: string;
}

interface SftpMkdirMessage {
  type: 'sftp_mkdir';
  parentPath: string;
  name: string;
}

interface SftpRenameMessage {
  type: 'sftp_rename';
  oldPath: string;
  newName: string;
}

interface SftpDeleteMessage {
  type: 'sftp_delete';
  targetPath: string;
  kind: 'file' | 'dir';
}

interface SftpDownloadMessage {
  type: 'sftp_download';
  targetPath: string;
}

type IncomingWsMessage =
  | SshConnectMessage
  | SshDataMessage
  | SshResizeMessage
  | SshDisconnectMessage
  | SshUploadFileMessage
  | SftpListMessage
  | SftpMkdirMessage
  | SftpRenameMessage
  | SftpDeleteMessage
  | SftpDownloadMessage;

const MAX_SFTP_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FTP_FILE_BYTES = 25 * 1024 * 1024;

interface FtpConnectMessage {
  type: 'connect';
  host: string;
  port: number;
  username: string;
  password?: string;
  secure?: 'none' | 'explicit' | 'implicit';
  rejectUnauthorized?: boolean;
  initialPath?: string;
}

interface FtpListMessage {
  type: 'ftp_list';
  path?: string;
}

interface FtpMkdirMessage {
  type: 'ftp_mkdir';
  parentPath: string;
  name: string;
}

interface FtpRenameMessage {
  type: 'ftp_rename';
  oldPath: string;
  newName: string;
}

interface FtpDeleteMessage {
  type: 'ftp_delete';
  targetPath: string;
  kind: 'file' | 'dir';
}

interface FtpDownloadMessage {
  type: 'ftp_download';
  targetPath: string;
}

interface FtpUploadMessage {
  type: 'ftp_upload';
  fileName: string;
  base64: string;
  targetDir?: string;
}

interface FtpDisconnectMessage {
  type: 'disconnect';
}

type IncomingFtpWsMessage =
  | FtpConnectMessage
  | FtpListMessage
  | FtpMkdirMessage
  | FtpRenameMessage
  | FtpDeleteMessage
  | FtpDownloadMessage
  | FtpUploadMessage
  | FtpDisconnectMessage;

function normalizeFtpPath(rawPath: string): string {
  const cleaned = rawPath.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\\/g, '/').trim();
  if (!cleaned || cleaned === '.') return '/';
  const withSlash = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  const normalized = path.posix.normalize(withSlash).slice(0, 1024);
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function formatFtpPermissions(perms?: { user: number; group: number; world: number }, isDir?: boolean, isSymlink?: boolean): string {
  const typeChar = isDir ? 'd' : isSymlink ? 'l' : '-';
  if (!perms) return `${typeChar}---------`;
  const fmt = (n: number) => `${n & 4 ? 'r' : '-'}${n & 2 ? 'w' : '-'}${n & 1 ? 'x' : '-'}`;
  return `${typeChar}${fmt(perms.user)}${fmt(perms.group)}${fmt(perms.world)}`;
}

function normalizeRemotePath(rawPath: string): string {
  const cleaned = rawPath.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\\/g, '/').trim();
  if (!cleaned) return '.';
  if (cleaned === '~') return '.';
  if (cleaned.startsWith('~/')) {
    return path.posix.normalize(cleaned.slice(2)) || '.';
  }
  const normalized = path.posix.normalize(cleaned).slice(0, 1024);
  return normalized || '/';
}

function sanitizeRemoteEntryName(rawName: string): string | null {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  if (cleaned.includes('/') || cleaned.includes('\\')) return null;
  if (cleaned.length > 180) return null;
  return cleaned;
}

function formatUnixPermissions(mode: number): string {
  const typeChar =
    (mode & 0o170000) === 0o040000
      ? 'd'
      : (mode & 0o170000) === 0o120000
        ? 'l'
        : '-';
  const flags = [
    0o400, 0o200, 0o100,
    0o040, 0o020, 0o010,
    0o004, 0o002, 0o001,
  ];
  const chars = ['r', 'w', 'x', 'r', 'w', 'x', 'r', 'w', 'x'];
  let out = typeChar;
  for (let i = 0; i < flags.length; i += 1) {
    out += (mode & flags[i]) ? chars[i] : '-';
  }
  return out;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  const DIST_DIR = process.env.FREMOTE_DIST_DIR
    ? path.resolve(process.env.FREMOTE_DIST_DIR)
    : path.resolve(__dirname, 'dist');
  const BACKUPS_DIR = process.env.FREMOTE_BACKUPS_DIR
    ? path.resolve(process.env.FREMOTE_BACKUPS_DIR)
    : path.resolve(__dirname, 'backups');
  const VAULT_FILE = path.resolve(BACKUPS_DIR, 'fremote-active-vault.enc.json');

  function ensureBackupsDir(): boolean {
    try {
      if (!fs.existsSync(BACKUPS_DIR)) {
        fs.mkdirSync(BACKUPS_DIR, { recursive: true });
      }
      fs.accessSync(BACKUPS_DIR, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  function isSameOriginHttpRequest(req: express.Request): boolean {
    const originHeader = req.headers.origin;
    if (!originHeader || typeof originHeader !== 'string') {
      return true;
    }
    try {
      const originUrl = new URL(originHeader);
      const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : '';
      const expectedHost = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
      if (!expectedHost) return false;
      return originUrl.host === expectedHost;
    } catch {
      return false;
    }
  }

  function readActiveVaultFile(): Record<string, unknown> | null {
    if (!VAULT_FILE.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(VAULT_FILE)) {
      return null;
    }
    try {
      const content = fs.readFileSync(VAULT_FILE, 'utf8');
      const parsed = JSON.parse(content);
      return isValidEncryptedEnvelope(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function resolveWasmPath(): string | null {
    const distWasm = path.resolve(DIST_DIR, 'wasm', 'rdp_client_bg.wasm');
    const nodeWasm = path.resolve(__dirname, 'node_modules', 'ironrdp-wasm', 'pkg', 'rdp_client_bg.wasm');
    if (IS_PRODUCTION && fs.existsSync(distWasm)) return distWasm;
    if (fs.existsSync(nodeWasm)) return nodeWasm;
    if (fs.existsSync(distWasm)) return distWasm;
    return null;
  }

  function isValidBackupFileName(raw: string): boolean {
    if (!raw || raw.length > 140) return false;
    if (path.basename(raw) !== raw) return false;
    if (raw.includes('..')) return false;
    return /^[a-zA-Z0-9._-]+\.vault\.json$/.test(raw);
  }

  function isValidEncryptedEnvelope(obj: unknown): obj is Record<string, unknown> {
    if (!obj || typeof obj !== 'object') return false;
    const e = obj as Record<string, unknown>;
    return (
      e.format === 'uzakbag-vault' &&
      e.version === 1 &&
      e.kdf === 'PBKDF2-SHA256' &&
      e.cipher === 'AES-256-GCM' &&
      typeof e.salt === 'string' &&
      e.salt.length > 0 &&
      e.salt.length <= 256 &&
      typeof e.iv === 'string' &&
      e.iv.length > 0 &&
      e.iv.length <= 256 &&
      typeof e.ciphertext === 'string' &&
      e.ciphertext.length > 0
    );
  }

  function listDiskBackups(): Array<{ fileName: string; size: number; modifiedAt: string }> {
    if (!ensureBackupsDir()) return [];
    const entries = fs.readdirSync(BACKUPS_DIR);
    const items: Array<{ fileName: string; size: number; modifiedAt: string }> = [];
    for (const entry of entries) {
      if (!isValidBackupFileName(entry)) continue;
      try {
        const full = path.join(BACKUPS_DIR, entry);
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        items.push({
          fileName: entry,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      } catch {
        // atla
      }
    }
    return items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  // Sağlık kontrolü
  app.get('/api/health', (_req, res) => {
    const wasmPath = resolveWasmPath();
    let wasmBytes = 0;
    if (wasmPath) {
      try {
        wasmBytes = fs.statSync(wasmPath).size;
      } catch {
        wasmBytes = 0;
      }
    }
    const backupWritable = ensureBackupsDir();
    res.json({
      ok: true,
      service: 'fremote-bridge',
      mode: IS_DESKTOP ? 'desktop' : 'web',
      capabilities: {
        sshWebSocket: true,
        sftp: true,
        rdpWebSocket: true,
        ftpWebSocket: true,
        tcpPortCheck: true,
        portScan: true,
        diskBackup: backupWritable,
        vaultStorage: backupWritable,
        wasmAsset: Boolean(wasmPath),
        wasmBytes,
      },
    });
  });

  // Aktif şifreli kasa kalıcılık uçları (yalnızca AES-256-GCM şifreli zarf diske yazılır)
  app.get('/api/vault', (_req, res) => {
    const envelope = readActiveVaultFile();
    res.json({ ok: true, exists: Boolean(envelope), envelope });
  });

  app.put('/api/vault', express.json({ limit: '10mb' }), (req, res) => {
    if (!isSameOriginHttpRequest(req)) {
      res.status(403).json({ ok: false, message: 'Bu kaynaktan kasa güncellemesine izin verilmiyor.' });
      return;
    }
    if (!ensureBackupsDir()) {
      res.status(500).json({ ok: false, message: 'Kasa klasörüne yazılamıyor.' });
      return;
    }
    const envelope = req.body?.envelope;
    if (!isValidEncryptedEnvelope(envelope)) {
      res.status(400).json({ ok: false, message: 'Geçersiz şifreli kasa zarfı.' });
      return;
    }
    if (!VAULT_FILE.startsWith(BACKUPS_DIR + path.sep)) {
      res.status(400).json({ ok: false, message: 'Geçersiz kasa yolu.' });
      return;
    }
    const tmpPath = path.resolve(BACKUPS_DIR, `.fremote-active-vault.${process.pid}.${Date.now()}.tmp`);
    if (!tmpPath.startsWith(BACKUPS_DIR + path.sep)) {
      res.status(400).json({ ok: false, message: 'Geçersiz geçici kasa yolu.' });
      return;
    }
    try {
      const serialized = JSON.stringify(envelope, null, 2);
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, VAULT_FILE);
      res.json({ ok: true, savedAt: typeof envelope.savedAt === 'string' ? envelope.savedAt : new Date().toISOString() });
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // yok say
      }
      res.status(500).json({ ok: false, message: 'Şifreli kasa diske kaydedilemedi.' });
    }
  });

  app.delete('/api/vault', (req, res) => {
    if (!isSameOriginHttpRequest(req)) {
      res.status(403).json({ ok: false, message: 'Bu kaynaktan kasa silme işlemine izin verilmiyor.' });
      return;
    }
    try {
      if (VAULT_FILE.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(VAULT_FILE)) {
        fs.unlinkSync(VAULT_FILE);
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, message: 'Şifreli kasa dosyası silinemedi.' });
    }
  });

  // Şifreli disk yedekleme uçları (yalnızca AES-256-GCM şifreli zarflar saklanır)
  app.get('/api/backups/status', (_req, res) => {
    const writable = ensureBackupsDir();
    const files = listDiskBackups();
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    res.json({
      ok: writable,
      directory: BACKUPS_DIR,
      count: files.length,
      totalBytes,
      latestSavedAt: files[0]?.modifiedAt ?? null,
      files,
    });
  });

  app.post('/api/backups/save', express.json({ limit: '10mb' }), (req, res) => {
    if (!ensureBackupsDir()) {
      res.status(500).json({ ok: false, message: 'Sunucu yedek klasörüne yazılamıyor.' });
      return;
    }
    const envelope = req.body?.envelope;
    if (!isValidEncryptedEnvelope(envelope)) {
      res.status(400).json({ ok: false, message: 'Geçersiz şifreli kasa yedek biçimi.' });
      return;
    }
    const retentionRaw = Number(req.body?.retentionCount);
    const retentionCount =
      Number.isInteger(retentionRaw) && retentionRaw >= 3 && retentionRaw <= 100
        ? retentionRaw
        : 30;
    const tagRaw = typeof req.body?.tag === 'string' ? req.body.tag : '';
    const safeTag = tagRaw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);

    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const fileName = safeTag
      ? `fremote-kasa-${stamp}-${safeTag}.vault.json`
      : `fremote-kasa-${stamp}.vault.json`;

    if (!isValidBackupFileName(fileName)) {
      res.status(400).json({ ok: false, message: 'Geçersiz yedek dosya adı.' });
      return;
    }

    const targetPath = path.resolve(BACKUPS_DIR, fileName);
    const tmpPath = path.resolve(BACKUPS_DIR, `.${fileName}.tmp`);
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
      res.status(400).json({ ok: false, message: 'Geçersiz yedek yolu.' });
      return;
    }

    try {
      const serialized = JSON.stringify(envelope, null, 2);
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, targetPath);

      // Saklama sınırını aşan en eski yedekleri temizle
      const allFiles = listDiskBackups();
      if (allFiles.length > retentionCount) {
        const toRemove = allFiles.slice(retentionCount);
        for (const old of toRemove) {
          const oldPath = path.resolve(BACKUPS_DIR, old.fileName);
          if (oldPath.startsWith(BACKUPS_DIR + path.sep)) {
            try {
              fs.unlinkSync(oldPath);
            } catch {
              // yok say
            }
          }
        }
      }

      const finalFiles = listDiskBackups();
      const savedEntry = finalFiles.find((f) => f.fileName === fileName);
      res.json({
        ok: true,
        fileName,
        size: savedEntry?.size ?? Buffer.byteLength(serialized, 'utf8'),
        savedAt: savedEntry?.modifiedAt ?? new Date().toISOString(),
        count: finalFiles.length,
        directory: BACKUPS_DIR,
      });
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // yok say
      }
      res.status(500).json({ ok: false, message: 'Yedek dosyası diske yazılamadı.' });
    }
  });

  app.get('/api/backups/read/:fileName', (req, res) => {
    const fileName = String(req.params.fileName || '');
    if (!isValidBackupFileName(fileName)) {
      res.status(400).json({ ok: false, message: 'Geçersiz yedek dosya adı.' });
      return;
    }
    const targetPath = path.resolve(BACKUPS_DIR, fileName);
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ ok: false, message: 'Yedek dosyası bulunamadı.' });
      return;
    }
    try {
      const content = fs.readFileSync(targetPath, 'utf8');
      const parsed = JSON.parse(content);
      if (!isValidEncryptedEnvelope(parsed)) {
        res.status(422).json({ ok: false, message: 'Yedek dosyası geçersiz veya bozulmuş.' });
        return;
      }
      res.json({ ok: true, fileName, envelope: parsed });
    } catch {
      res.status(500).json({ ok: false, message: 'Yedek dosyası okunamadı.' });
    }
  });

  app.get('/api/backups/download/:fileName', (req, res) => {
    const fileName = String(req.params.fileName || '');
    if (!isValidBackupFileName(fileName)) {
      res.status(400).json({ ok: false, message: 'Geçersiz yedek dosya adı.' });
      return;
    }
    const targetPath = path.resolve(BACKUPS_DIR, fileName);
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ ok: false, message: 'Yedek dosyası bulunamadı.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.sendFile(targetPath);
  });

  app.delete('/api/backups/:fileName', (req, res) => {
    const fileName = String(req.params.fileName || '');
    if (!isValidBackupFileName(fileName)) {
      res.status(400).json({ ok: false, message: 'Geçersiz yedek dosya adı.' });
      return;
    }
    const targetPath = path.resolve(BACKUPS_DIR, fileName);
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ ok: false, message: 'Yedek dosyası bulunamadı.' });
      return;
    }
    try {
      fs.unlinkSync(targetPath);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, message: 'Yedek dosyası silinemedi.' });
    }
  });

  // Uzak RDP panosundan gelen dosya/klasörleri yerel Windows panosuna (CF_HDROP) aktarma (yalnızca masaüstü + loopback)
  const RDP_CLIPBOARD_STAGE_ROOT = path.join(os.tmpdir(), 'fremote-clipboard');
  const MAX_RDP_STAGE_ENTRIES = 500;
  const MAX_RDP_STAGE_TOTAL_BYTES = 30 * 1024 * 1024;
  const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

  function isLoopbackAddress(addr: string | undefined): boolean {
    if (!addr) return false;
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  }

  function sanitizeStageRelativePath(rawPath: unknown): string | null {
    if (typeof rawPath !== 'string') return null;
    const cleaned = rawPath.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\\/g, '/').trim();
    if (!cleaned || cleaned.length > 260) return null;
    if (/^[a-zA-Z]:/.test(cleaned) || cleaned.startsWith('/')) return null;

    const parts = cleaned.split('/').map((seg) => seg.trim().replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/, ''));
    if (parts.length === 0 || parts.length > 16) return null;
    for (const seg of parts) {
      if (!seg || seg === '.' || seg === '..' || seg.length > 160) return null;
      if (WINDOWS_RESERVED_NAMES.test(seg)) return null;
    }
    return parts.join(path.sep);
  }

  function pruneOldRdpStageDirs() {
    try {
      if (!fs.existsSync(RDP_CLIPBOARD_STAGE_ROOT)) return;
      const now = Date.now();
      const maxAgeMs = 2 * 60 * 60 * 1000;
      const dirs = fs
        .readdirSync(RDP_CLIPBOARD_STAGE_ROOT, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const full = path.join(RDP_CLIPBOARD_STAGE_ROOT, d.name);
          try {
            return { full, mtime: fs.statSync(full).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter((item): item is { full: string; mtime: number } => item !== null)
        .sort((a, b) => b.mtime - a.mtime);

      dirs.forEach((item, index) => {
        if (index >= 8 || now - item.mtime > maxAgeMs) {
          try {
            fs.rmSync(item.full, { recursive: true, force: true });
          } catch {
            // yok say (Explorer hâlâ okuyorsa atla)
          }
        }
      });
    } catch {
      // temizlik hatası ana akışı durdurmasın
    }
  }

  function resolveWindowsPowerShellPath(): string {
    const sysRoot = process.env.SystemRoot || process.env.WINDIR;
    if (sysRoot) {
      const full = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      if (fs.existsSync(full)) return full;
    }
    return 'powershell.exe';
  }

  function runPowerShellClipboard(
    psScript: string,
    payloadPath: string,
    payloadContent: string,
    envKey: string
  ): Promise<void> {
    fs.mkdirSync(path.dirname(payloadPath), { recursive: true });
    fs.writeFileSync(payloadPath, payloadContent, 'utf8');
    const psExe = resolveWindowsPowerShellPath();

    const runOnce = () =>
      new Promise<void>((resolve, reject) => {
        execFile(
          psExe,
          ['-NoProfile', '-STA', '-NonInteractive', '-Command', psScript],
          {
            env: { ...process.env, [envKey]: payloadPath },
            windowsHide: true,
            timeout: 12000,
          },
          (err, _stdout, stderr) => {
            if (err) {
              const detail = (stderr || err.message || 'Windows pano işlemi başarısız').trim();
              reject(new Error(detail));
            } else {
              resolve();
            }
          }
        );
      });

    return runOnce()
      .catch(async () => {
        await new Promise((r) => setTimeout(r, 150));
        return runOnce();
      })
      .catch(async (err) => {
        await new Promise((r) => setTimeout(r, 350));
        return runOnce().catch((finalErr) => {
          console.error('[fremote-clipboard]', finalErr?.message || err?.message || finalErr);
          throw finalErr;
        });
      })
      .finally(() => {
        try {
          if (fs.existsSync(payloadPath)) fs.unlinkSync(payloadPath);
        } catch {
          // yok say
        }
      });
  }

  function setWindowsClipboardFileDropList(pathsToCopy: string[], listFilePath: string): Promise<void> {
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Windows.Forms',
      '$raw = [System.IO.File]::ReadAllText($env:FREMOTE_CLIP_LIST, [System.Text.Encoding]::UTF8)',
      '$parsed = ConvertFrom-Json -InputObject $raw',
      '$items = if ($parsed -is [System.Array]) { $parsed } else { @($parsed) }',
      '$sc = New-Object System.Collections.Specialized.StringCollection',
      'foreach ($p in $items) { if ($null -ne $p) { $full = [string]$p; if ($full -and (Test-Path -LiteralPath $full)) { [void]$sc.Add($full) } } }',
      "if ($sc.Count -eq 0) { throw 'No staged files found' }",
      '[System.Windows.Forms.Clipboard]::SetFileDropList($sc)',
    ].join('; ');

    return runPowerShellClipboard(psScript, listFilePath, JSON.stringify(pathsToCopy), 'FREMOTE_CLIP_LIST');
  }

  function setWindowsClipboardText(text: string): Promise<void> {
    const textFilePath = path.resolve(RDP_CLIPBOARD_STAGE_ROOT, `text-${crypto.randomUUID()}.txt`);
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Windows.Forms',
      '$txt = [System.IO.File]::ReadAllText($env:FREMOTE_CLIP_TEXT, [System.Text.Encoding]::UTF8)',
      'if ($txt.Length -eq 0) { [System.Windows.Forms.Clipboard]::Clear() } else { [System.Windows.Forms.Clipboard]::SetText($txt) }',
    ].join('; ');

    return runPowerShellClipboard(psScript, textFilePath, text, 'FREMOTE_CLIP_TEXT');
  }

  app.get('/api/rdp-clipboard/capabilities', (req, res) => {
    const loopback = isLoopbackAddress(req.socket.remoteAddress);
    res.json({
      ok: true,
      canStageLocalClipboard: IS_DESKTOP && process.platform === 'win32' && loopback,
      platform: process.platform,
    });
  });

  app.post('/api/rdp-clipboard/text', express.json({ limit: '10mb' }), async (req, res) => {
    if (!IS_DESKTOP || process.platform !== 'win32') {
      res.status(501).json({
        ok: false,
        fallback: 'browser',
        message: 'Doğrudan işletim sistemi metin panosu yalnızca Windows masaüstü uygulamasında kullanılabilir.',
      });
      return;
    }
    if (!isLoopbackAddress(req.socket.remoteAddress) || !isAllowedOrigin(req as unknown as http.IncomingMessage)) {
      res.status(403).json({ ok: false, message: 'Bu uç yalnızca yerel uygulama penceresinden çağrılabilir.' });
      return;
    }
    const text = req.body?.text;
    if (typeof text !== 'string') {
      res.status(400).json({ ok: false, message: 'Geçersiz pano metni.' });
      return;
    }
    if (Buffer.byteLength(text, 'utf8') > 5 * 1024 * 1024) {
      res.status(413).json({ ok: false, message: 'Pano metni 5 MB sınırını aşıyor.' });
      return;
    }
    try {
      await setWindowsClipboardText(text);
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Metin yerel panoya yazılamadı.';
      res.status(500).json({ ok: false, message });
    }
  });

  app.post('/api/rdp-clipboard/stage', express.json({ limit: '50mb' }), async (req, res) => {
    if (!IS_DESKTOP || process.platform !== 'win32') {
      res.status(501).json({
        ok: false,
        fallback: 'download',
        message: 'Doğrudan işletim sistemi dosya panosu yalnızca Windows masaüstü uygulamasında kullanılabilir.',
      });
      return;
    }
    if (!isLoopbackAddress(req.socket.remoteAddress) || !isAllowedOrigin(req as unknown as http.IncomingMessage)) {
      res.status(403).json({ ok: false, message: 'Bu uç yalnızca yerel uygulama penceresinden çağrılabilir.' });
      return;
    }

    const entries = req.body?.entries;
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_RDP_STAGE_ENTRIES) {
      res.status(400).json({ ok: false, message: 'Geçersiz dosya/klasör listesi.' });
      return;
    }

    pruneOldRdpStageDirs();
    const batchId = crypto.randomUUID();
    const stageDir = path.resolve(RDP_CLIPBOARD_STAGE_ROOT, batchId);
    const listFilePath = path.resolve(RDP_CLIPBOARD_STAGE_ROOT, `${batchId}.json`);
    const topLevelNames = new Set<string>();
    let totalBytes = 0;
    let fileCount = 0;
    let dirCount = 0;

    try {
      fs.mkdirSync(stageDir, { recursive: true });

      for (const rawEntry of entries) {
        const relPath = sanitizeStageRelativePath(rawEntry?.path);
        if (!relPath) {
          throw new Error('Güvenli olmayan dosya veya klasör yolu reddedildi.');
        }
        const resolved = path.resolve(stageDir, relPath);
        if (!resolved.startsWith(stageDir + path.sep)) {
          throw new Error('Hedef yol geçici pano klasörünün dışına çıkıyor.');
        }
        const topName = relPath.split(path.sep)[0];
        if (topName) topLevelNames.add(topName);

        if (rawEntry?.isDirectory) {
          fs.mkdirSync(resolved, { recursive: true });
          dirCount += 1;
          continue;
        }

        const b64 = typeof rawEntry?.base64 === 'string' ? rawEntry.base64 : '';
        const buf = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_RDP_STAGE_TOTAL_BYTES) {
          throw new Error('Uzak pano dosya toplam boyutu 30 MB sınırını aşıyor.');
        }

        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, buf);
        fileCount += 1;
      }

      const rootPaths = Array.from(topLevelNames)
        .map((name) => path.resolve(stageDir, name))
        .filter((full) => full.startsWith(stageDir + path.sep) && fs.existsSync(full));

      if (rootPaths.length === 0) {
        throw new Error('Yerel panoya aktarılacak dosya bulunamadı.');
      }

      await setWindowsClipboardFileDropList(rootPaths, listFilePath);
      res.json({
        ok: true,
        rootCount: rootPaths.length,
        fileCount,
        dirCount,
        totalBytes,
      });
    } catch (err) {
      try {
        if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // yok say
      }
      const message = err instanceof Error ? err.message : 'Dosyalar yerel panoya aktarılamadı.';
      res.status(500).json({ ok: false, message });
    }
  });

  // Yerel Windows panosundaki dosyaları (Explorer Ctrl+C / CF_HDROP) oku — WebView2 clipboardData.files boş döndüğünde kullanılır
  function readWindowsClipboardDropList(): Promise<string[]> {
    const outFilePath = path.resolve(RDP_CLIPBOARD_STAGE_ROOT, `drop-${crypto.randomUUID()}.json`);
    fs.mkdirSync(path.dirname(outFilePath), { recursive: true });
    const psExe = resolveWindowsPowerShellPath();
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Windows.Forms',
      '$list = New-Object System.Collections.Generic.List[string]',
      'if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {',
      '  $drop = [System.Windows.Forms.Clipboard]::GetFileDropList()',
      '  foreach ($p in $drop) { if ($p) { [void]$list.Add([string]$p) } }',
      '}',
      '$json = ConvertTo-Json -InputObject @($list) -Compress',
      '[System.IO.File]::WriteAllText($env:FREMOTE_CLIP_OUT, $json, [System.Text.Encoding]::UTF8)',
    ].join('; ');

    return new Promise<string[]>((resolve, reject) => {
      execFile(
        psExe,
        ['-NoProfile', '-STA', '-NonInteractive', '-Command', psScript],
        {
          env: { ...process.env, FREMOTE_CLIP_OUT: outFilePath },
          windowsHide: true,
          timeout: 8000,
        },
        (err, _stdout, stderr) => {
          try {
            if (err) {
              reject(new Error((stderr || err.message || 'Yerel pano okunamadı').trim()));
              return;
            }
            if (!fs.existsSync(outFilePath)) {
              resolve([]);
              return;
            }
            const raw = fs.readFileSync(outFilePath, 'utf8').replace(/^\uFEFF/, '').trim();
            if (!raw || raw === 'null') {
              resolve([]);
              return;
            }
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
              resolve(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
            } else if (typeof parsed === 'string' && parsed.length > 0) {
              resolve([parsed]);
            } else {
              resolve([]);
            }
          } catch (parseErr) {
            reject(parseErr instanceof Error ? parseErr : new Error('Pano dosya listesi çözülemedi.'));
          } finally {
            try {
              if (fs.existsSync(outFilePath)) fs.unlinkSync(outFilePath);
            } catch {
              // yok say
            }
          }
        }
      );
    });
  }

  app.get('/api/rdp-clipboard/local-files', async (req, res) => {
    if (!IS_DESKTOP || process.platform !== 'win32') {
      res.status(501).json({
        ok: false,
        files: [],
        message: 'Doğrudan yerel pano dosya okuma yalnızca Windows masaüstü uygulamasında kullanılabilir.',
      });
      return;
    }
    if (!isLoopbackAddress(req.socket.remoteAddress) || !isAllowedOrigin(req as unknown as http.IncomingMessage)) {
      res.status(403).json({ ok: false, files: [], message: 'Bu uç yalnızca yerel uygulama penceresinden çağrılabilir.' });
      return;
    }

    try {
      const pathsList = await readWindowsClipboardDropList();
      if (pathsList.length === 0) {
        res.json({ ok: true, files: [], skippedDirectories: 0 });
        return;
      }

      const maxSingleBytes = 25 * 1024 * 1024;
      const filesOut: Array<{ name: string; size: number; lastModified: number; base64: string }> = [];
      const skippedNames: string[] = [];
      let skippedDirectories = 0;
      let totalBytes = 0;

      for (const rawPath of pathsList.slice(0, 50)) {
        let stat: fs.Stats;
        try {
          stat = fs.lstatSync(rawPath);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink()) {
          skippedNames.push(path.basename(rawPath));
          continue;
        }
        if (stat.isDirectory()) {
          skippedDirectories += 1;
          continue;
        }
        if (!stat.isFile()) continue;

        if (stat.size > maxSingleBytes || totalBytes + stat.size > MAX_RDP_STAGE_TOTAL_BYTES) {
          skippedNames.push(path.basename(rawPath));
          continue;
        }

        const buf = fs.readFileSync(rawPath);
        totalBytes += buf.byteLength;
        filesOut.push({
          name: path.basename(rawPath),
          size: buf.byteLength,
          lastModified: Math.trunc(stat.mtimeMs || Date.now()),
          base64: buf.toString('base64'),
        });
      }

      res.json({
        ok: true,
        files: filesOut,
        skippedDirectories,
        skippedNames,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Yerel pano dosyaları okunamadı.';
      console.error('[fremote-clipboard:local-files]', message);
      res.status(500).json({ ok: false, files: [], message });
    }
  });

  // Uzak Windows sunucusunun dosya paylaşımını yerel Windows Gezgini'nde aç (isteğe bağlı Dosya İndir yardımcısı)
  const ALLOWED_EXPLORER_SHARES = new Set(['', 'C$', 'D$', 'Users']);
  const SAFE_SHARE_HOST_RE = /^[a-zA-Z0-9._-]{1,253}$/;

  app.post('/api/rdp-clipboard/open-share', express.json({ limit: '16kb' }), (req, res) => {
    if (!IS_DESKTOP || process.platform !== 'win32') {
      res.status(501).json({
        ok: false,
        message: 'Windows paylaşım penceresi yalnızca Windows masaüstü uygulamasında açılabilir.',
      });
      return;
    }
    if (!isLoopbackAddress(req.socket.remoteAddress) || !isAllowedOrigin(req as unknown as http.IncomingMessage)) {
      res.status(403).json({ ok: false, message: 'Bu uç yalnızca yerel uygulama penceresinden çağrılabilir.' });
      return;
    }

    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const share = typeof req.body?.share === 'string' ? req.body.share.trim() : 'C$';
    if (!host || !SAFE_SHARE_HOST_RE.test(host) || host.startsWith('-') || host.includes('..')) {
      res.status(400).json({ ok: false, message: 'Geçersiz sunucu adresi.' });
      return;
    }
    if (!ALLOWED_EXPLORER_SHARES.has(share)) {
      res.status(400).json({ ok: false, message: 'İzin verilmeyen paylaşım adı.' });
      return;
    }

    const uncPath = share ? `\\\\${host}\\${share}` : `\\\\${host}`;
    try {
      const child = execFile('explorer.exe', [uncPath], { windowsHide: false }, () => {
        // explorer.exe başarılı açılsa bile 1 çıkış kodu döndürebilir; yok say
      });
      child.unref();
      res.json({ ok: true, path: uncPath });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Windows Gezgini başlatılamadı.';
      res.status(500).json({ ok: false, message });
    }
  });

  // IronRDP WebAssembly ikilisini doğru MIME türüyle sun
  app.get('/wasm/rdp_client_bg.wasm', (_req, res) => {
    const targetPath = resolveWasmPath();
    if (!targetPath) {
      res.status(404).end('WASM bulunamadı');
      return;
    }
    res.setHeader('Content-Type', 'application/wasm');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(targetPath);
  });

  // Gerçek TCP port erişilebilirlik testi (SSH 22 / RDP 3389 vb.)
  app.post('/api/test-tcp', (req, res) => {
    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const port = Number(req.body?.port);

    if (isBlockedHost(host)) {
      res.status(400).json({ ok: false, message: 'Geçersiz veya güvenlik nedeniyle engellenen hedef adres.' });
      return;
    }
    if (!isValidPort(port)) {
      res.status(400).json({ ok: false, message: 'Port numarası 1 ile 65535 arasında olmalıdır.' });
      return;
    }

    const startedAt = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finalize = (result: { ok: boolean; reachable: boolean; latencyMs?: number; error?: string; message: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      res.json(result);
    };

    socket.setTimeout(3500);

    socket.on('connect', () => {
      const latencyMs = Date.now() - startedAt;
      finalize({
        ok: true,
        reachable: true,
        latencyMs,
        message: `${host}:${port} adresine TCP bağlantısı başarılı (${latencyMs} ms).`,
      });
    });

    socket.on('timeout', () => {
      finalize({
        ok: true,
        reachable: false,
        error: 'TIMEOUT',
        message: `${host}:${port} adresinden zaman aşımı süresi (3,5 sn) içinde yanıt alınamadı. Yerel ağ IP adresi kullanıyorsanız uygulamayı kendi bilgisayarınızda çalıştırın.`,
      });
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      let message = `${host}:${port} adresine ulaşılamadı.`;
      if (err.code === 'ECONNREFUSED') {
        message = `Bağlantı reddedildi (${host}:${port}). Hedef serviste port dinlemiyor olabilir.`;
      } else if (err.code === 'ENOTFOUND') {
        message = `Alan adı çözümlenemedi: ${host}.`;
      } else if (err.code === 'ENETUNREACH' || err.code === 'EHOSTUNREACH') {
        message = `Hedef ağa ulaşılamıyor (${host}:${port}). Özel yerel ağ adreslerine yalnızca aynı ağda çalışan sunucudan erişilebilir.`;
      }
      finalize({
        ok: true,
        reachable: false,
        error: err.code || 'CONNECT_ERROR',
        message,
      });
    });

    socket.connect(port, host);
  });

  // Gerçek TCP Port Tarayıcı (en fazla 64 port, eşzamanlı 16 deneme)
  const COMMON_PORT_NAMES: Record<number, string> = {
    20: 'FTP-Data',
    21: 'FTP',
    22: 'SSH / SFTP',
    23: 'Telnet',
    25: 'SMTP',
    53: 'DNS',
    80: 'HTTP',
    110: 'POP3',
    143: 'IMAP',
    389: 'LDAP',
    443: 'HTTPS',
    445: 'SMB',
    465: 'SMTPS',
    587: 'SMTP (Submission)',
    636: 'LDAPS',
    990: 'FTPS (Implicit)',
    993: 'IMAPS',
    995: 'POP3S',
    1433: 'MS SQL',
    1521: 'Oracle DB',
    2222: 'SSH (Alt)',
    3000: 'HTTP (Alt)',
    3306: 'MySQL / MariaDB',
    3389: 'RDP',
    5432: 'PostgreSQL',
    5900: 'VNC',
    6379: 'Redis',
    8080: 'HTTP Proxy',
    8443: 'HTTPS (Alt)',
    9000: 'App Server',
  };

  app.post('/api/port-scan', (req, res) => {
    if (!isSameOriginHttpRequest(req)) {
      res.status(403).json({ ok: false, message: 'Bu kaynaktan port taramasına izin verilmiyor.' });
      return;
    }

    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const rawPorts: unknown = req.body?.ports;

    if (isBlockedHost(host)) {
      res.status(400).json({ ok: false, message: 'Geçersiz veya güvenlik nedeniyle engellenen hedef adres.' });
      return;
    }
    if (!Array.isArray(rawPorts) || rawPorts.length === 0) {
      res.status(400).json({ ok: false, message: 'Taranacak en az bir port belirtilmelidir.' });
      return;
    }

    const uniquePorts = Array.from(
      new Set(
        rawPorts
          .map((p) => Number(p))
          .filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535)
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 64);

    if (uniquePorts.length === 0) {
      res.status(400).json({ ok: false, message: 'Geçerli port numarası bulunamadı (1–65535).' });
      return;
    }

    const probePort = (port: number) =>
      new Promise<{ port: number; open: boolean; latencyMs?: number; service: string; error?: string }>((resolve) => {
        const startedAt = Date.now();
        const socket = new net.Socket();
        let settled = false;

        const done = (payload: { open: boolean; latencyMs?: number; error?: string }) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve({
            port,
            service: COMMON_PORT_NAMES[port] || 'Özel / Bilinmeyen',
            ...payload,
          });
        };

        socket.setTimeout(1500);
        socket.on('connect', () => {
          done({ open: true, latencyMs: Date.now() - startedAt });
        });
        socket.on('timeout', () => {
          done({ open: false, error: 'TIMEOUT' });
        });
        socket.on('error', (err: NodeJS.ErrnoException) => {
          done({ open: false, error: err.code || 'CLOSED' });
        });
        socket.connect(port, host);
      });

    void (async () => {
      const results: Array<{ port: number; open: boolean; latencyMs?: number; service: string; error?: string }> = [];
      const batchSize = 16;
      for (let i = 0; i < uniquePorts.length; i += batchSize) {
        const slice = uniquePorts.slice(i, i + batchSize);
        const batchResults = await Promise.all(slice.map((p) => probePort(p)));
        results.push(...batchResults);
      }
      res.json({
        ok: true,
        host,
        scannedAt: new Date().toISOString(),
        results,
      });
    })();
  });

  // HTTP sunucusunu oluştur ve WebSocket SSH + RDP köprülerini bağla
  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 36 * 1024 * 1024, // SFTP dosya aktarımı (25 MB base64) üst sınırı
  });
  const rdpWss = new WebSocketServer({
    noServer: true,
    maxPayload: 2 * 1024 * 1024,
  });
  const ftpWss = new WebSocketServer({
    noServer: true,
    maxPayload: 36 * 1024 * 1024, // FTP dosya aktarımı (25 MB base64) üst sınırı
  });

  const activeSessions = new Set<WebSocket>();
  const activeRdpSessions = new Set<WebSocket>();
  const activeFtpSessions = new Set<WebSocket>();
  const MAX_CONCURRENT_SSH = 20;
  const MAX_CONCURRENT_RDP = 12;
  const MAX_CONCURRENT_FTP = 20;

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (reqUrl.pathname === '/ws/ssh') {
      if (!isAllowedOrigin(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (activeSessions.size >= MAX_CONCURRENT_SSH) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }

    if (reqUrl.pathname === '/ws/rdp') {
      if (!isAllowedOrigin(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (activeRdpSessions.size >= MAX_CONCURRENT_RDP) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }
      rdpWss.handleUpgrade(req, socket, head, (ws) => {
        rdpWss.emit('connection', ws, req);
      });
      return;
    }

    if (reqUrl.pathname === '/ws/ftp') {
      if (!isAllowedOrigin(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (activeFtpSessions.size >= MAX_CONCURRENT_FTP) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }
      ftpWss.handleUpgrade(req, socket, head, (ws) => {
        ftpWss.emit('connection', ws, req);
      });
      return;
    }
  });

  // RDP WebSocket (RDCleanPath v1) -> TLS/TCP Köprüsü
  function parseDestination(dest: string): { host: string; port: number } {
    const trimmed = dest.trim();
    if (trimmed.startsWith('[')) {
      const endBracket = trimmed.indexOf(']');
      if (endBracket === -1) throw new Error('Geçersiz IPv6 hedef adresi.');
      const host = trimmed.slice(1, endBracket);
      const rest = trimmed.slice(endBracket + 1);
      const port = rest.startsWith(':') ? Number(rest.slice(1)) : 3389;
      return { host, port };
    }
    const lastColon = trimmed.lastIndexOf(':');
    if (lastColon === -1) return { host: trimmed, port: 3389 };
    const host = trimmed.slice(0, lastColon);
    const port = Number(trimmed.slice(lastColon + 1));
    return { host, port };
  }

  function extractCertChain(tlsSocket: tls.TLSSocket): Buffer[] {
    const chain: Buffer[] = [];
    const seen = new Set<string>();
    let cert: tls.DetailedPeerCertificate | null = tlsSocket.getPeerCertificate(true);
    while (cert && cert.raw && cert.raw.length > 0) {
      const fp = cert.fingerprint256 || cert.fingerprint || '';
      if (fp && seen.has(fp)) break;
      if (fp) seen.add(fp);
      chain.push(Buffer.from(cert.raw));
      if (!cert.issuerCertificate || cert.issuerCertificate === cert) break;
      cert = cert.issuerCertificate;
    }
    return chain;
  }

  function readTpktFrame(socket: net.Socket, timeoutMs = 10_000): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      let buffer = Buffer.alloc(0);
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('TIMEOUT'));
      }, timeoutMs);

      const onData = (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length < 4) return;
        const expectedLen = buffer.readUInt16BE(2);
        if (buffer[0] !== 0x03 || expectedLen < 4 || expectedLen > 65535) {
          cleanup();
          reject(new Error('INVALID_TPKT'));
          return;
        }
        if (buffer.length >= expectedLen) {
          const frame = buffer.subarray(0, expectedLen);
          const leftover = buffer.subarray(expectedLen);
          cleanup();
          if (leftover.length > 0) {
            socket.unshift(leftover);
          }
          resolve(frame);
        }
      };

      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };

      const onClose = () => {
        cleanup();
        reject(new Error('SOCKET_CLOSED'));
      };

      const cleanup = () => {
        clearTimeout(timer);
        socket.off('data', onData);
        socket.off('error', onError);
        socket.off('close', onClose);
      };

      socket.on('data', onData);
      socket.on('error', onError);
      socket.on('close', onClose);
    });
  }

  rdpWss.on('connection', (ws) => {
    activeRdpSessions.add(ws);
    let tcpSocket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;
    let handshakeDone = false;

    const cleanup = () => {
      try {
        tlsSocket?.destroy();
      } catch {
        // sessizce kapat
      }
      tlsSocket = null;
      try {
        tcpSocket?.destroy();
      } catch {
        // sessizce kapat
      }
      tcpSocket = null;
    };

    const sendRdpError = (wsaCode?: number) => {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(
            encodeRDCleanPathError({
              errorCode: RDCLEANPATH_ERR_GENERAL,
              wsaLastError: wsaCode,
            })
          );
        } catch {
          // yok say
        }
      }
      cleanup();
      try {
        ws.close();
      } catch {
        // yok say
      }
    };

    ws.on('close', () => {
      activeRdpSessions.delete(ws);
      cleanup();
    });

    ws.on('error', () => {
      activeRdpSessions.delete(ws);
      cleanup();
    });

    ws.on('message', async (raw) => {
      const data = Buffer.isBuffer(raw)
        ? raw
        : Array.isArray(raw)
          ? Buffer.concat(raw)
          : Buffer.from(raw);

      if (handshakeDone) {
        if (tlsSocket && !tlsSocket.destroyed) {
          tlsSocket.write(data);
        }
        return;
      }

      try {
        const request = decodeRDCleanPathRequest(data);
        const { host, port } = parseDestination(request.destination);

        if (isBlockedHost(host) || !isValidPort(port)) {
          sendRdpError(10013);
          return;
        }

        // Hedef RDP sunucusuna TCP bağlantısı aç
        const socket = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect({ host, port });
          const timer = setTimeout(() => {
            s.destroy();
            const timeoutErr = new Error('TIMEOUT') as NodeJS.ErrnoException;
            timeoutErr.code = 'ETIMEDOUT';
            reject(timeoutErr);
          }, 10_000);
          s.once('connect', () => {
            clearTimeout(timer);
            resolve(s);
          });
          s.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });

        tcpSocket = socket;

        if (request.preconnectionBlob) {
          socket.write(Buffer.from(request.preconnectionBlob, 'utf8'));
        }
        socket.write(request.x224ConnectionPdu);

        // X.224 Connection Confirm yanıtını oku
        const x224Response = await readTpktFrame(socket, 10_000);

        // TLS bağlantısına yükselt (Windows iç ağ self-signed sertifikaları için
        // doğrulama zinciri IronRDP istemcisine iletilir)
        const secureSocket = await new Promise<tls.TLSSocket>((resolve, reject) => {
          const secure = tls.connect({
            socket,
            rejectUnauthorized: false,
            servername: net.isIP(host) ? undefined : host,
            minVersion: 'TLSv1',
          });
          const timer = setTimeout(() => {
            secure.destroy();
            reject(new Error('TLS_TIMEOUT'));
          }, 10_000);
          secure.once('secureConnect', () => {
            clearTimeout(timer);
            resolve(secure);
          });
          secure.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });

        tlsSocket = secureSocket;
        const certChain = extractCertChain(secureSocket);
        const resolvedAddr = `${socket.remoteAddress || host}:${socket.remotePort || port}`;

        const responsePdu = encodeRDCleanPathResponse({
          x224ConnectionResponse: x224Response,
          serverCertChain: certChain,
          serverAddr: resolvedAddr,
        });

        if (ws.readyState !== ws.OPEN) {
          cleanup();
          return;
        }

        handshakeDone = true;
        ws.send(responsePdu);

        secureSocket.on('data', (chunk: Buffer) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(chunk);
          }
        });

        secureSocket.on('close', () => {
          try {
            ws.close();
          } catch {
            // yok say
          }
          cleanup();
        });

        secureSocket.on('error', () => {
          try {
            ws.close();
          } catch {
            // yok say
          }
          cleanup();
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        let wsa = 10060;
        if (code === 'ECONNREFUSED') wsa = 10061;
        else if (code === 'ENETUNREACH') wsa = 10051;
        else if (code === 'EHOSTUNREACH' || code === 'ENOTFOUND') wsa = 10065;
        sendRdpError(wsa);
      }
    });
  });

  wss.on('connection', (ws) => {
    activeSessions.add(ws);
    let sshClient: SshClient | null = null;
    let shellStream: ClientChannel | null = null;
    let sftpHandle: SFTPWrapper | null = null;
    let sftpPending: Promise<SFTPWrapper> | null = null;

    const closeSftp = () => {
      if (sftpHandle) {
        try {
          sftpHandle.end();
        } catch {
          // sessizce kapat
        }
        sftpHandle = null;
      }
      sftpPending = null;
    };

    const getSftp = (): Promise<SFTPWrapper> => {
      if (!sshClient) {
        return Promise.reject(new Error('Aktif SSH oturumu bulunmuyor.'));
      }
      if (sftpHandle) {
        return Promise.resolve(sftpHandle);
      }
      if (sftpPending) {
        return sftpPending;
      }
      const client = sshClient;
      sftpPending = new Promise<SFTPWrapper>((resolve, reject) => {
        client.sftp((err, sftp) => {
          sftpPending = null;
          if (err) {
            reject(err);
            return;
          }
          if (sshClient !== client) {
            try {
              sftp.end();
            } catch {
              // yok say
            }
            reject(new Error('SSH oturumu kapandı.'));
            return;
          }
          sftpHandle = sftp;
          sftp.on('end', () => {
            if (sftpHandle === sftp) sftpHandle = null;
          });
          sftp.on('close', () => {
            if (sftpHandle === sftp) sftpHandle = null;
          });
          resolve(sftp);
        });
      });
      return sftpPending;
    };

    const cleanup = () => {
      closeSftp();
      try {
        shellStream?.close();
      } catch {
        // sessizce kapat
      }
      shellStream = null;
      try {
        sshClient?.end();
      } catch {
        // sessizce kapat
      }
      sshClient = null;
    };

    ws.on('close', () => {
      activeSessions.delete(ws);
      cleanup();
    });

    ws.on('error', () => {
      activeSessions.delete(ws);
      cleanup();
    });

    ws.on('message', (raw) => {
      let msg: IncomingWsMessage;
      try {
        msg = JSON.parse(raw.toString('utf8')) as IncomingWsMessage;
      } catch {
        sendJson(ws, { type: 'error', message: 'Geçersiz istemci mesaj biçimi.' });
        return;
      }

      if (msg.type === 'disconnect') {
        cleanup();
        sendJson(ws, { type: 'status', status: 'disconnected', message: 'Oturum kullanıcı tarafından kapatıldı.' });
        return;
      }

      if (msg.type === 'data') {
        if (shellStream && typeof msg.data === 'string') {
          shellStream.write(msg.data);
        }
        return;
      }

      if (msg.type === 'resize') {
        if (shellStream && Number.isFinite(msg.cols) && Number.isFinite(msg.rows)) {
          const safeCols = Math.min(Math.max(Math.round(msg.cols), 20), 400);
          const safeRows = Math.min(Math.max(Math.round(msg.rows), 5), 200);
          shellStream.setWindow(safeRows, safeCols, 0, 0);
        }
        return;
      }

      if (msg.type === 'sftp_list') {
        if (!sshClient) {
          sendJson(ws, { type: 'sftp_list_result', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const requestedPath = normalizeRemotePath(typeof msg.path === 'string' ? msg.path : '.');
        void getSftp()
          .then((sftp) => {
            sftp.realpath(requestedPath, (realErr, resolvedPath) => {
              const targetDir = realErr ? requestedPath : resolvedPath;
              sftp.readdir(targetDir, (readErr, list) => {
                if (readErr) {
                  sendJson(ws, {
                    type: 'sftp_list_result',
                    ok: false,
                    path: targetDir,
                    message: `Dizin okunamadı: ${readErr.message}`,
                  });
                  return;
                }
                const entries = list
                  .filter((item) => item.filename !== '.' && item.filename !== '..')
                  .map((item) => {
                    const mode = item.attrs?.mode ?? 0;
                    const fileType = mode & 0o170000;
                    const kind =
                      fileType === 0o040000
                        ? 'dir'
                        : fileType === 0o120000
                          ? 'symlink'
                          : fileType === 0o100000 || fileType === 0
                            ? 'file'
                            : 'other';
                    const fullPath =
                      targetDir === '/'
                        ? `/${item.filename}`
                        : path.posix.join(targetDir, item.filename);
                    return {
                      name: item.filename,
                      path: fullPath,
                      kind,
                      size: Number(item.attrs?.size ?? 0),
                      mtime: Number(item.attrs?.mtime ?? 0),
                      mode,
                      permissions: formatUnixPermissions(mode),
                    };
                  });
                sendJson(ws, {
                  type: 'sftp_list_result',
                  ok: true,
                  path: targetDir,
                  entries,
                });
              });
            });
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'sftp_list_result',
              ok: false,
              path: requestedPath,
              message: `SFTP başlatılamadı: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'sftp_mkdir') {
        if (!sshClient) {
          sendJson(ws, { type: 'sftp_op_result', op: 'mkdir', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const safeName = sanitizeRemoteEntryName(msg.name);
        if (!safeName) {
          sendJson(ws, { type: 'sftp_op_result', op: 'mkdir', ok: false, message: 'Geçersiz klasör adı.' });
          return;
        }
        const parentPath = normalizeRemotePath(typeof msg.parentPath === 'string' ? msg.parentPath : '.');
        const newDirPath = parentPath === '/' ? `/${safeName}` : path.posix.join(parentPath, safeName);
        void getSftp()
          .then((sftp) => {
            sftp.mkdir(newDirPath, (err) => {
              if (err) {
                sendJson(ws, {
                  type: 'sftp_op_result',
                  op: 'mkdir',
                  ok: false,
                  path: newDirPath,
                  message: `Klasör oluşturulamadı: ${err.message}`,
                });
                return;
              }
              sendJson(ws, {
                type: 'sftp_op_result',
                op: 'mkdir',
                ok: true,
                path: newDirPath,
                parentPath,
                message: `Klasör oluşturuldu: ${safeName}`,
              });
            });
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'sftp_op_result',
              op: 'mkdir',
              ok: false,
              message: `SFTP hatası: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'sftp_rename') {
        if (!sshClient) {
          sendJson(ws, { type: 'sftp_op_result', op: 'rename', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const safeName = sanitizeRemoteEntryName(msg.newName);
        if (!safeName) {
          sendJson(ws, { type: 'sftp_op_result', op: 'rename', ok: false, message: 'Geçersiz yeni dosya/klasör adı.' });
          return;
        }
        const oldPath = normalizeRemotePath(typeof msg.oldPath === 'string' ? msg.oldPath : '');
        if (!oldPath || oldPath === '/' || oldPath === '.') {
          sendJson(ws, { type: 'sftp_op_result', op: 'rename', ok: false, message: 'Kök dizin yeniden adlandırılamaz.' });
          return;
        }
        const parentDir = path.posix.dirname(oldPath);
        const newPath = parentDir === '/' ? `/${safeName}` : path.posix.join(parentDir, safeName);
        void getSftp()
          .then((sftp) => {
            sftp.rename(oldPath, newPath, (err) => {
              if (err) {
                sendJson(ws, {
                  type: 'sftp_op_result',
                  op: 'rename',
                  ok: false,
                  path: oldPath,
                  message: `Yeniden adlandırılamadı: ${err.message}`,
                });
                return;
              }
              sendJson(ws, {
                type: 'sftp_op_result',
                op: 'rename',
                ok: true,
                path: newPath,
                parentPath: parentDir,
                message: `Adı değiştirildi: ${safeName}`,
              });
            });
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'sftp_op_result',
              op: 'rename',
              ok: false,
              message: `SFTP hatası: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'sftp_delete') {
        if (!sshClient) {
          sendJson(ws, { type: 'sftp_op_result', op: 'delete', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const targetPath = normalizeRemotePath(typeof msg.targetPath === 'string' ? msg.targetPath : '');
        if (!targetPath || targetPath === '/' || targetPath === '.') {
          sendJson(ws, { type: 'sftp_op_result', op: 'delete', ok: false, message: 'Kök dizin silinemez.' });
          return;
        }
        const parentDir = path.posix.dirname(targetPath);
        const isDir = msg.kind === 'dir';
        void getSftp()
          .then((sftp) => {
            const cb = (err: Error | null | undefined) => {
              if (err) {
                sendJson(ws, {
                  type: 'sftp_op_result',
                  op: 'delete',
                  ok: false,
                  path: targetPath,
                  message: isDir
                    ? `Klasör silinemedi (dolu olabilir): ${err.message}`
                    : `Dosya silinemedi: ${err.message}`,
                });
                return;
              }
              sendJson(ws, {
                type: 'sftp_op_result',
                op: 'delete',
                ok: true,
                path: targetPath,
                parentPath: parentDir,
                message: `Silindi: ${path.posix.basename(targetPath)}`,
              });
            };
            if (isDir) {
              sftp.rmdir(targetPath, cb);
            } else {
              sftp.unlink(targetPath, cb);
            }
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'sftp_op_result',
              op: 'delete',
              ok: false,
              message: `SFTP hatası: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'sftp_download') {
        if (!sshClient) {
          sendJson(ws, { type: 'sftp_download_result', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const targetPath = normalizeRemotePath(typeof msg.targetPath === 'string' ? msg.targetPath : '');
        if (!targetPath || targetPath === '/' || targetPath === '.') {
          sendJson(ws, { type: 'sftp_download_result', ok: false, message: 'Geçersiz dosya yolu.' });
          return;
        }
        const fileName = path.posix.basename(targetPath);
        void getSftp()
          .then((sftp) => {
            sftp.stat(targetPath, (statErr, stats) => {
              if (statErr) {
                sendJson(ws, {
                  type: 'sftp_download_result',
                  ok: false,
                  fileName,
                  targetPath,
                  message: `Dosya bilgisi alınamadı: ${statErr.message}`,
                });
                return;
              }
              if (!stats.isFile()) {
                sendJson(ws, {
                  type: 'sftp_download_result',
                  ok: false,
                  fileName,
                  targetPath,
                  message: 'Yalnızca normal dosyalar indirilebilir (klasör veya özel dosya seçildi).',
                });
                return;
              }
              if (stats.size > MAX_SFTP_FILE_BYTES) {
                sendJson(ws, {
                  type: 'sftp_download_result',
                  ok: false,
                  fileName,
                  targetPath,
                  message: 'Dosya boyutu 25 MB indirme sınırını aşıyor.',
                });
                return;
              }
              sftp.readFile(targetPath, (readErr, buffer) => {
                if (readErr) {
                  sendJson(ws, {
                    type: 'sftp_download_result',
                    ok: false,
                    fileName,
                    targetPath,
                    message: `Dosya okunamadı: ${readErr.message}`,
                  });
                  return;
                }
                sendJson(ws, {
                  type: 'sftp_download_result',
                  ok: true,
                  fileName,
                  targetPath,
                  size: buffer.length,
                  base64: buffer.toString('base64'),
                });
              });
            });
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'sftp_download_result',
              ok: false,
              fileName,
              targetPath,
              message: `SFTP hatası: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'upload') {
        if (!sshClient) {
          sendJson(ws, { type: 'upload_result', ok: false, message: 'Aktif SSH oturumu bulunmuyor.' });
          return;
        }
        const rawName = typeof msg.fileName === 'string' ? msg.fileName : '';
        const safeName = sanitizeRemoteEntryName(path.basename(rawName.replace(/\\/g, '/')));
        if (!safeName) {
          sendJson(ws, { type: 'upload_result', ok: false, message: 'Geçersiz dosya adı.' });
          return;
        }
        if (typeof msg.base64 !== 'string' || msg.base64.length === 0) {
          sendJson(ws, { type: 'upload_result', ok: false, message: 'Dosya içeriği boş.' });
          return;
        }
        const fileBuffer = Buffer.from(msg.base64, 'base64');
        if (fileBuffer.length > MAX_SFTP_FILE_BYTES) {
          sendJson(ws, { type: 'upload_result', ok: false, message: 'Dosya boyutu 25 MB sınırını aşıyor.' });
          return;
        }

        const hasTargetDir = typeof msg.targetDir === 'string' && msg.targetDir.trim().length > 0;
        const normalizedDir = hasTargetDir ? normalizeRemotePath(msg.targetDir!) : '.';
        const remotePath =
          normalizedDir === '.'
            ? `./${safeName}`
            : normalizedDir === '/'
              ? `/${safeName}`
              : path.posix.join(normalizedDir, safeName);
        const displayPath = normalizedDir === '.' ? `~/${safeName}` : remotePath;

        void getSftp()
          .then((sftp) => {
            sftp.writeFile(remotePath, fileBuffer, (writeErr) => {
              if (writeErr) {
                sendJson(ws, {
                  type: 'upload_result',
                  ok: false,
                  fileName: safeName,
                  targetDir: normalizedDir,
                  message: `Dosya yazılamadı: ${writeErr.message}`,
                });
                return;
              }
              sendJson(ws, {
                type: 'upload_result',
                ok: true,
                fileName: safeName,
                targetDir: normalizedDir,
                remotePath: displayPath,
                size: fileBuffer.length,
                message: `${safeName} uzak sunucuya (${displayPath}) yüklendi.`,
              });
            });
          })
          .catch((err: Error) => {
            sendJson(ws, {
              type: 'upload_result',
              ok: false,
              fileName: safeName,
              message: `SFTP başlatılamadı: ${err.message}`,
            });
          });
        return;
      }

      if (msg.type === 'connect') {
        cleanup();

        const host = typeof msg.host === 'string' ? msg.host.trim() : '';
        const port = Number(msg.port);
        const username = typeof msg.username === 'string' ? msg.username.trim() : '';

        if (isBlockedHost(host)) {
          sendJson(ws, {
            type: 'error',
            message: 'Hedef adres geçersiz veya güvenlik politikası tarafından engellendi.',
          });
          return;
        }
        if (!isValidPort(port)) {
          sendJson(ws, {
            type: 'error',
            message: 'Port numarası 1 ile 65535 arasında olmalıdır.',
          });
          return;
        }
        if (!username || username.length > 128) {
          sendJson(ws, {
            type: 'error',
            message: 'Geçerli bir kullanıcı adı girilmelidir.',
          });
          return;
        }

        sendJson(ws, {
          type: 'status',
          status: 'connecting',
          message: `${username}@${host}:${port} adresine SSH bağlantısı kuruluyor...`,
        });

        const client = new SshClient();
        sshClient = client;

        client.on('ready', () => {
          const safeCols = Math.min(Math.max(Math.round(msg.cols || 100), 20), 400);
          const safeRows = Math.min(Math.max(Math.round(msg.rows || 30), 5), 200);

          client.shell(
            {
              term: 'xterm-256color',
              cols: safeCols,
              rows: safeRows,
            },
            (err, stream) => {
              if (err) {
                sendJson(ws, {
                  type: 'error',
                  message: `Terminal kabuğu (PTY) açılamadı: ${err.message}`,
                });
                cleanup();
                return;
              }

              shellStream = stream;
              sendJson(ws, {
                type: 'status',
                status: 'connected',
                message: `SSH oturumu açıldı (${username}@${host}:${port})`,
              });

              // Türkçe karakter desteği (UTF-8) için başlangıç komutu opsiyonel olarak gönderilir
              if (msg.startupCommand && msg.startupCommand.trim()) {
                const cmd = msg.startupCommand.trim();
                if (cmd.length <= 512) {
                  stream.write(`${cmd}\n`);
                }
              }

              stream.on('data', (chunk: Buffer) => {
                sendJson(ws, {
                  type: 'data',
                  data: chunk.toString('utf8'),
                });
              });

              stream.stderr?.on('data', (chunk: Buffer) => {
                sendJson(ws, {
                  type: 'data',
                  data: chunk.toString('utf8'),
                });
              });

              stream.on('close', () => {
                sendJson(ws, {
                  type: 'status',
                  status: 'disconnected',
                  message: 'Uzak sunucu SSH oturumunu sonlandırdı.',
                });
                cleanup();
              });
            }
          );
        });

        client.on('error', (err: Error & { level?: string; code?: string }) => {
          let message = `SSH bağlantı hatası: ${err.message}`;
          if (err.level === 'client-authentication') {
            message = 'Kimlik doğrulama başarısız. Kullanıcı adı, parola veya SSH anahtarınızı kontrol edin.';
          } else if (err.code === 'ECONNREFUSED') {
            message = `Bağlantı reddedildi (${host}:${port}). Hedef sunucuda SSH servisi açık mı?`;
          } else if (err.code === 'ENOTFOUND') {
            message = `Sunucu adı çözümlenemedi: ${host}`;
          } else if (err.code === 'ETIMEDOUT' || err.message.includes('Timed out')) {
            message = `Bağlantı zaman aşımına uğradı (${host}:${port}). Özel yerel ağ IP adreslerine yalnızca aynı ağda çalışan kendi kurulumunuzdan erişebilirsiniz.`;
          } else if (err.code === 'ENETUNREACH' || err.code === 'EHOSTUNREACH') {
            message = `Ağa ulaşılamıyor (${host}:${port}). Sunucunun bu ortamdan erişilebilir olduğundan emin olun.`;
          }
          sendJson(ws, { type: 'error', message });
          cleanup();
        });

        client.on('end', () => {
          sendJson(ws, {
            type: 'status',
            status: 'disconnected',
            message: 'SSH bağlantısı kapandı.',
          });
          cleanup();
        });

        const connectConfig: Parameters<SshClient['connect']>[0] = {
          host,
          port,
          username,
          readyTimeout: 10_000,
          keepaliveInterval: 15_000,
          keepaliveCountMax: 3,
        };

        if (msg.authMethod === 'privateKey' && msg.privateKey) {
          connectConfig.privateKey = msg.privateKey;
          if (msg.password) {
            connectConfig.passphrase = msg.password;
          }
        } else {
          connectConfig.password = msg.password ?? '';
        }

        try {
          client.connect(connectConfig);
        } catch (err) {
          sendJson(ws, {
            type: 'error',
            message: err instanceof Error ? err.message : 'SSH istemcisi başlatılamadı.',
          });
          cleanup();
        }
      }
    });
  });

  // FTP / FTPS WebSocket Köprüsü (basic-ftp)
  ftpWss.on('connection', (ws) => {
    activeFtpSessions.add(ws);
    let ftpClient: FtpClient | null = null;
    let queue: Promise<void> = Promise.resolve();

    const enqueue = (task: () => Promise<void>) => {
      queue = queue.then(task).catch(() => {
        // Her görev kendi hatasını istemciye bildirir
      });
    };

    const cleanup = () => {
      if (ftpClient) {
        try {
          ftpClient.close();
        } catch {
          // sessizce kapat
        }
        ftpClient = null;
      }
    };

    ws.on('close', () => {
      activeFtpSessions.delete(ws);
      cleanup();
    });

    ws.on('error', () => {
      activeFtpSessions.delete(ws);
      cleanup();
    });

    ws.on('message', (raw) => {
      let msg: IncomingFtpWsMessage;
      try {
        msg = JSON.parse(raw.toString('utf8')) as IncomingFtpWsMessage;
      } catch {
        sendJson(ws, { type: 'error', message: 'Geçersiz FTP istemci mesaj biçimi.' });
        return;
      }

      if (msg.type === 'disconnect') {
        cleanup();
        sendJson(ws, { type: 'status', status: 'disconnected', message: 'FTP oturumu kapatıldı.' });
        return;
      }

      if (msg.type === 'connect') {
        enqueue(async () => {
          cleanup();
          const host = typeof msg.host === 'string' ? msg.host.trim() : '';
          const port = Number(msg.port);
          const username = typeof msg.username === 'string' ? msg.username.trim() : 'anonymous';
          const password = typeof msg.password === 'string' ? msg.password : '';
          const secureMode =
            msg.secure === 'explicit' || msg.secure === 'implicit' ? msg.secure : 'none';
          const rejectUnauthorized = Boolean(msg.rejectUnauthorized);
          const initialPath = normalizeFtpPath(
            typeof msg.initialPath === 'string' ? msg.initialPath : '/'
          );

          if (isBlockedHost(host)) {
            sendJson(ws, {
              type: 'error',
              message: 'Hedef adres geçersiz veya güvenlik politikası tarafından engellendi.',
            });
            return;
          }
          if (!isValidPort(port)) {
            sendJson(ws, {
              type: 'error',
              message: 'Port numarası 1 ile 65535 arasında olmalıdır.',
            });
            return;
          }

          sendJson(ws, {
            type: 'status',
            status: 'connecting',
            message: `${username}@${host}:${port} adresine ${secureMode === 'none' ? 'FTP' : 'FTPS'} bağlantısı kuruluyor...`,
          });

          const client = new FtpClient(15_000);
          ftpClient = client;

          try {
            await client.access({
              host,
              port,
              user: username || 'anonymous',
              password,
              secure:
                secureMode === 'explicit'
                  ? true
                  : secureMode === 'implicit'
                    ? 'implicit'
                    : false,
              secureOptions:
                secureMode === 'none'
                  ? undefined
                  : {
                      rejectUnauthorized,
                      servername: net.isIP(host) ? undefined : host,
                    },
            });

            if (ftpClient !== client) {
              client.close();
              return;
            }

            let resolvedDir = '/';
            try {
              if (initialPath && initialPath !== '/') {
                await client.cd(initialPath);
              }
              resolvedDir = normalizeFtpPath(await client.pwd());
            } catch {
              try {
                resolvedDir = normalizeFtpPath(await client.pwd());
              } catch {
                resolvedDir = '/';
              }
            }

            sendJson(ws, {
              type: 'status',
              status: 'connected',
              path: resolvedDir,
              message: `${secureMode === 'none' ? 'FTP' : 'FTPS'} oturumu açıldı (${username}@${host}:${port})`,
            });

            const list = await client.list(resolvedDir);
            const entries = list
              .filter((item) => item.name !== '.' && item.name !== '..')
              .map((item) => {
                const isDir = item.type === FtpFileType.Directory;
                const isSymlink = item.type === FtpFileType.SymbolicLink;
                const kind = isDir ? 'dir' : isSymlink ? 'symlink' : item.type === FtpFileType.File ? 'file' : 'other';
                const fullPath =
                  resolvedDir === '/'
                    ? `/${item.name}`
                    : path.posix.join(resolvedDir, item.name);
                return {
                  name: item.name,
                  path: fullPath,
                  kind,
                  size: Number(item.size ?? 0),
                  mtime: item.modifiedAt ? Math.floor(item.modifiedAt.getTime() / 1000) : 0,
                  rawModifiedAt: item.rawModifiedAt || '',
                  mode: 0,
                  permissions: formatFtpPermissions(item.permissions, isDir, isSymlink),
                };
              });

            sendJson(ws, {
              type: 'ftp_list_result',
              ok: true,
              path: resolvedDir,
              entries,
            });
          } catch (err) {
            const e = err as { code?: string | number; message?: string };
            let message = `FTP bağlantı hatası: ${e?.message || 'Bilinmeyen hata'}`;
            if (Number(e?.code) === 530) {
              message = 'FTP kimlik doğrulama başarısız (530). Kullanıcı adı ve parolayı kontrol edin.';
            } else if (e?.code === 'ECONNREFUSED') {
              message = `Bağlantı reddedildi (${host}:${port}). Hedef sunucuda FTP servisi açık mı?`;
            } else if (e?.code === 'ENOTFOUND') {
              message = `Sunucu adı çözümlenemedi: ${host}`;
            } else if (e?.code === 'ETIMEDOUT') {
              message = `FTP bağlantısı zaman aşımına uğradı (${host}:${port}).`;
            } else if (e?.code === 'ENETUNREACH' || e?.code === 'EHOSTUNREACH') {
              message = `Ağa ulaşılamıyor (${host}:${port}).`;
            }
            sendJson(ws, { type: 'error', message });
            cleanup();
          }
        });
        return;
      }

      if (msg.type === 'ftp_list') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_list_result', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const targetDir = normalizeFtpPath(typeof msg.path === 'string' ? msg.path : '/');
          try {
            await ftpClient.cd(targetDir);
            const resolvedDir = normalizeFtpPath(await ftpClient.pwd());
            const list = await ftpClient.list(resolvedDir);
            const entries = list
              .filter((item) => item.name !== '.' && item.name !== '..')
              .map((item) => {
                const isDir = item.type === FtpFileType.Directory;
                const isSymlink = item.type === FtpFileType.SymbolicLink;
                const kind = isDir ? 'dir' : isSymlink ? 'symlink' : item.type === FtpFileType.File ? 'file' : 'other';
                const fullPath =
                  resolvedDir === '/'
                    ? `/${item.name}`
                    : path.posix.join(resolvedDir, item.name);
                return {
                  name: item.name,
                  path: fullPath,
                  kind,
                  size: Number(item.size ?? 0),
                  mtime: item.modifiedAt ? Math.floor(item.modifiedAt.getTime() / 1000) : 0,
                  rawModifiedAt: item.rawModifiedAt || '',
                  mode: 0,
                  permissions: formatFtpPermissions(item.permissions, isDir, isSymlink),
                };
              });
            sendJson(ws, {
              type: 'ftp_list_result',
              ok: true,
              path: resolvedDir,
              entries,
            });
          } catch (err) {
            sendJson(ws, {
              type: 'ftp_list_result',
              ok: false,
              path: targetDir,
              message: `FTP dizin okunamadı: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
            });
          }
        });
        return;
      }

      if (msg.type === 'ftp_mkdir') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_op_result', op: 'mkdir', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const safeName = sanitizeRemoteEntryName(msg.name);
          if (!safeName) {
            sendJson(ws, { type: 'ftp_op_result', op: 'mkdir', ok: false, message: 'Geçersiz klasör adı.' });
            return;
          }
          const parentPath = normalizeFtpPath(typeof msg.parentPath === 'string' ? msg.parentPath : '/');
          const newDirPath = parentPath === '/' ? `/${safeName}` : path.posix.join(parentPath, safeName);
          try {
            await ftpClient.ensureDir(newDirPath);
            await ftpClient.cd(parentPath);
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'mkdir',
              ok: true,
              path: newDirPath,
              parentPath,
              message: `Klasör oluşturuldu: ${safeName}`,
            });
          } catch (err) {
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'mkdir',
              ok: false,
              path: newDirPath,
              message: `Klasör oluşturulamadı: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
            });
          }
        });
        return;
      }

      if (msg.type === 'ftp_rename') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_op_result', op: 'rename', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const safeName = sanitizeRemoteEntryName(msg.newName);
          if (!safeName) {
            sendJson(ws, { type: 'ftp_op_result', op: 'rename', ok: false, message: 'Geçersiz yeni dosya/klasör adı.' });
            return;
          }
          const oldPath = normalizeFtpPath(typeof msg.oldPath === 'string' ? msg.oldPath : '');
          if (!oldPath || oldPath === '/') {
            sendJson(ws, { type: 'ftp_op_result', op: 'rename', ok: false, message: 'Kök dizin yeniden adlandırılamaz.' });
            return;
          }
          const parentDir = path.posix.dirname(oldPath);
          const newPath = parentDir === '/' ? `/${safeName}` : path.posix.join(parentDir, safeName);
          try {
            await ftpClient.rename(oldPath, newPath);
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'rename',
              ok: true,
              path: newPath,
              parentPath: parentDir,
              message: `Adı değiştirildi: ${safeName}`,
            });
          } catch (err) {
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'rename',
              ok: false,
              path: oldPath,
              message: `Yeniden adlandırılamadı: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
            });
          }
        });
        return;
      }

      if (msg.type === 'ftp_delete') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_op_result', op: 'delete', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const targetPath = normalizeFtpPath(typeof msg.targetPath === 'string' ? msg.targetPath : '');
          if (!targetPath || targetPath === '/') {
            sendJson(ws, { type: 'ftp_op_result', op: 'delete', ok: false, message: 'Kök dizin silinemez.' });
            return;
          }
          const parentDir = path.posix.dirname(targetPath);
          const isDir = msg.kind === 'dir';
          try {
            if (isDir) {
              await ftpClient.removeEmptyDir(targetPath);
            } else {
              await ftpClient.remove(targetPath);
            }
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'delete',
              ok: true,
              path: targetPath,
              parentPath: parentDir,
              message: `Silindi: ${path.posix.basename(targetPath)}`,
            });
          } catch (err) {
            sendJson(ws, {
              type: 'ftp_op_result',
              op: 'delete',
              ok: false,
              path: targetPath,
              message: isDir
                ? `Klasör silinemedi (dolu olabilir): ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`
                : `Dosya silinemedi: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
            });
          }
        });
        return;
      }

      if (msg.type === 'ftp_download') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_download_result', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const targetPath = normalizeFtpPath(typeof msg.targetPath === 'string' ? msg.targetPath : '');
          if (!targetPath || targetPath === '/') {
            sendJson(ws, { type: 'ftp_download_result', ok: false, message: 'Geçersiz dosya yolu.' });
            return;
          }
          const fileName = path.posix.basename(targetPath);
          try {
            let totalBytes = 0;
            const chunks: Buffer[] = [];
            const sink = new Writable({
              write(chunk: Buffer, _encoding, callback) {
                totalBytes += chunk.length;
                if (totalBytes > MAX_FTP_FILE_BYTES) {
                  callback(new Error('MAX_SIZE_EXCEEDED'));
                  return;
                }
                chunks.push(Buffer.from(chunk));
                callback();
              },
            });
            await ftpClient.downloadTo(sink, targetPath);
            const buffer = Buffer.concat(chunks);
            sendJson(ws, {
              type: 'ftp_download_result',
              ok: true,
              fileName,
              targetPath,
              size: buffer.length,
              base64: buffer.toString('base64'),
            });
          } catch (err) {
            const msgText =
              err instanceof Error && err.message === 'MAX_SIZE_EXCEEDED'
                ? 'Dosya boyutu 25 MB indirme sınırını aşıyor.'
                : `Dosya indirilemedi: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`;
            sendJson(ws, {
              type: 'ftp_download_result',
              ok: false,
              fileName,
              targetPath,
              message: msgText,
            });
          }
        });
        return;
      }

      if (msg.type === 'ftp_upload') {
        enqueue(async () => {
          if (!ftpClient || ftpClient.closed) {
            sendJson(ws, { type: 'ftp_upload_result', ok: false, message: 'Aktif FTP oturumu bulunmuyor.' });
            return;
          }
          const rawName = typeof msg.fileName === 'string' ? msg.fileName : '';
          const safeName = sanitizeRemoteEntryName(path.basename(rawName.replace(/\\/g, '/')));
          if (!safeName) {
            sendJson(ws, { type: 'ftp_upload_result', ok: false, message: 'Geçersiz dosya adı.' });
            return;
          }
          if (typeof msg.base64 !== 'string' || msg.base64.length === 0) {
            sendJson(ws, { type: 'ftp_upload_result', ok: false, message: 'Dosya içeriği boş.' });
            return;
          }
          const fileBuffer = Buffer.from(msg.base64, 'base64');
          if (fileBuffer.length > MAX_FTP_FILE_BYTES) {
            sendJson(ws, { type: 'ftp_upload_result', ok: false, message: 'Dosya boyutu 25 MB sınırını aşıyor.' });
            return;
          }
          const targetDir = normalizeFtpPath(typeof msg.targetDir === 'string' ? msg.targetDir : '/');
          const remotePath = targetDir === '/' ? `/${safeName}` : path.posix.join(targetDir, safeName);
          try {
            const source = Readable.from(fileBuffer);
            await ftpClient.uploadFrom(source, remotePath);
            sendJson(ws, {
              type: 'ftp_upload_result',
              ok: true,
              fileName: safeName,
              targetDir,
              remotePath,
              size: fileBuffer.length,
              message: `${safeName} uzak FTP sunucusuna (${remotePath}) yüklendi.`,
            });
          } catch (err) {
            sendJson(ws, {
              type: 'ftp_upload_result',
              ok: false,
              fileName: safeName,
              targetDir,
              message: `FTP yükleme hatası: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
            });
          }
        });
        return;
      }
    });
  });

  // Vite middleware (yalnızca geliştirme) veya statik dosya sunumu (üretim / Tauri masaüstü)
  if (!IS_DESKTOP && (!IS_PRODUCTION || !fs.existsSync(DIST_DIR))) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    const setNoCacheHtmlHeaders = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.use(
      express.static(DIST_DIR, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            setNoCacheHtmlHeaders(res);
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      setNoCacheHtmlHeaders(res);
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    app.get('*', (_req, res) => {
      res
        .status(500)
        .type('text/plain; charset=utf-8')
        .send(`FRemote arayüz dosyaları (dist\\index.html) bulunamadı. Aranan klasör: ${DIST_DIR}`);
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`FRemote sunucusu http://${HOST}:${PORT} adresinde çalışıyor (${IS_DESKTOP ? 'desktop' : 'web'}).`);
  });

  const gracefulShutdown = () => {
    for (const ws of activeSessions) {
      try {
        ws.close();
      } catch {
        // yok say
      }
    }
    for (const ws of activeRdpSessions) {
      try {
        ws.close();
      } catch {
        // yok say
      }
    }
    for (const ws of activeFtpSessions) {
      try {
        ws.close();
      } catch {
        // yok say
      }
    }
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('Sunucu başlatılamadı:', err);
  process.exit(1);
});
