import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bell,
  Camera,
  CheckCircle2,
  Download,
  FolderOpen,
  HelpCircle,
  Info,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { ConnectionProfile, ProtocolType } from '../types/connection';
import { formatBytesTr } from '../utils/rdpClipboard';
import { fetchServerBackupStatus } from '../utils/backupManager';
import { generateStrongPassword, loadEnvelopeFromStorage } from '../utils/cryptoVault';
import { FRemoteLogo } from './FRemoteLogo';

export interface NotificationItem {
  id: string;
  level: 'info' | 'ok' | 'warn' | 'error';
  message: string;
  createdAt: string;
}

export interface ScreenshotItem {
  id: string;
  title: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
}

function ModalShell({
  title,
  subtitle,
  icon,
  maxWidth = 'max-w-xl',
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  maxWidth?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden`}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon}
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-5">{children}</div>
      </div>
    </div>
  );
}

/* ---------------------------------
 * 1. Gerçek TCP Port Tarayıcı Modal
 * --------------------------------- */
const PORT_PRESETS: Array<{ label: string; spec: string }> = [
  { label: 'Yaygın Portlar', spec: '21,22,25,53,80,443,445,990,1433,3306,3389,5432,5900,8080,8443' },
  { label: 'Uzak Erişim', spec: '21,22,23,990,2222,3389,5900' },
  { label: 'Web & API', spec: '80,443,3000,8000,8080,8443,9000' },
  { label: 'Veritabanı', spec: '1433,1521,3306,5432,6379' },
];

function parsePortSpec(raw: string): number[] {
  const result = new Set<number>();
  const tokens = raw.split(/[,\s;]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok.includes('-')) {
      const [startStr, endStr] = tok.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end <= 65535 && start <= end) {
        const cappedEnd = Math.min(end, start + 63);
        for (let p = start; p <= cappedEnd; p += 1) {
          result.add(p);
          if (result.size >= 64) return Array.from(result).sort((a, b) => a - b);
        }
      }
    } else {
      const p = Number(tok);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) {
        result.add(p);
        if (result.size >= 64) return Array.from(result).sort((a, b) => a - b);
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

interface PortScanResult {
  port: number;
  open: boolean;
  latencyMs?: number;
  service: string;
  error?: string;
}

export function PortScanModal({
  connections,
  initialHost,
  onCreateConnectionFromPort,
  onClose,
}: {
  connections: ConnectionProfile[];
  initialHost?: string;
  onCreateConnectionFromPort: (host: string, port: number, protocol: ProtocolType) => void;
  onClose: () => void;
}) {
  const [host, setHost] = useState(initialHost || connections[0]?.host || '');
  const [portsSpec, setPortsSpec] = useState(PORT_PRESETS[0].spec);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PortScanResult[] | null>(null);
  const [scannedHost, setScannedHost] = useState('');

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedHost = host.trim();
    const ports = parsePortSpec(portsSpec);
    if (!trimmedHost) {
      setError('Lütfen taranacak IP adresini veya alan adını girin.');
      return;
    }
    if (ports.length === 0) {
      setError('En az bir geçerli port (1–65535) girin.');
      return;
    }

    setScanning(true);
    setResults(null);
    try {
      const res = await fetch('/api/port-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: trimmedHost, ports }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        results?: PortScanResult[];
      };
      if (!res.ok || !data.ok) {
        setError(data.message || 'Port taraması başarısız oldu.');
      } else {
        setScannedHost(trimmedHost);
        setResults(data.results || []);
      }
    } catch {
      setError('Köprü sunucusuna ulaşılamadı.');
    } finally {
      setScanning(false);
    }
  };

  const openCount = results?.filter((r) => r.open).length ?? 0;

  return (
    <ModalShell
      title="Port Tarayıcı"
      subtitle="Hedef sunucuda tek seferde en fazla 64 TCP portu taranır."
      icon={<ScanSearch className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
      maxWidth="max-w-2xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        <form onSubmit={(e) => void handleScan(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Hedef IP / Alan Adı
              </label>
              <input
                type="text"
                list="portscan-hosts"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="Örn: 192.168.1.50 veya sunucu.ornek.com"
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <datalist id="portscan-hosts">
                {Array.from(new Set(connections.map((c) => c.host))).map((h) => (
                  <option key={h} value={h} />
                ))}
              </datalist>
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={scanning}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {scanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanSearch className="w-3.5 h-3.5" />
                )}
                <span>{scanning ? 'Taranıyor...' : 'Taramayı Başlat'}</span>
              </button>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Port Listesi / Aralık (en fazla 64 port)
              </label>
              <div className="flex flex-wrap gap-1">
                {PORT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setPortsSpec(preset.spec)}
                    className="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="text"
              value={portsSpec}
              onChange={(e) => setPortsSpec(e.target.value)}
              placeholder="21,22,80,443,3389 veya 8000-8020"
              className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {results && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                {scannedHost}
              </span>
              <span className="tabular-nums text-slate-500 dark:text-slate-400">
                {openCount} açık / {results.length} port tarandı
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto thin-scroll">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <tr>
                    <th className="py-2 px-3 font-medium">Port</th>
                    <th className="py-2 px-3 font-medium">Servis</th>
                    <th className="py-2 px-3 font-medium">Durum</th>
                    <th className="py-2 px-3 font-medium text-right">Gecikme</th>
                    <th className="py-2 px-3 font-medium text-right">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {results.map((r) => {
                    const suggestedProto: ProtocolType | null =
                      r.port === 3389
                        ? 'rdp'
                        : r.port === 22 || r.port === 2222
                          ? 'ssh'
                          : r.port === 21 || r.port === 990
                            ? 'ftp'
                            : null;
                    return (
                      <tr key={r.port} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {r.port}
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.service}</td>
                        <td className="py-2 px-3">
                          {r.open ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Açık
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">
                              Kapalı ({r.error === 'TIMEOUT' ? 'zaman aşımı' : 'kapalı'})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {r.open && r.latencyMs !== undefined ? `${r.latencyMs} ms` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {r.open && suggestedProto && (
                            <button
                              type="button"
                              onClick={() => {
                                onCreateConnectionFromPort(scannedHost, r.port, suggestedProto);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 font-medium cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{suggestedProto.toUpperCase()} Ekle</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 2. Bileşen Kontrolü Modal
 * --------------------------------- */
interface ComponentStatus {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export function ComponentsCheckModal({ onClose }: { onClose: () => void }) {
  const [checking, setChecking] = useState(true);
  const [items, setItems] = useState<ComponentStatus[]>([]);

  const runCheck = useCallback(async () => {
    setChecking(true);
    const next: ComponentStatus[] = [];
    const t0 = performance.now();
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const ms = Math.round(performance.now() - t0);
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          mode?: string;
          capabilities?: {
            sshWebSocket?: boolean;
            sftp?: boolean;
            rdpWebSocket?: boolean;
            ftpWebSocket?: boolean;
            portScan?: boolean;
            diskBackup?: boolean;
            vaultStorage?: boolean;
            wasmAsset?: boolean;
            wasmBytes?: number;
          };
        };
        const cap = data.capabilities || {};
        next.push({
          id: 'bridge',
          label: 'FRemote Köprü Sunucusu',
          ok: Boolean(data.ok),
          detail: `Çalışıyor (${data.mode || 'web'} · ${ms} ms)`,
        });
        next.push({
          id: 'rdp',
          label: 'RDP WebSocket (/ws/rdp)',
          ok: Boolean(cap.rdpWebSocket),
          detail: cap.rdpWebSocket ? 'RDCleanPath v1 aktif' : 'Kullanılamıyor',
        });
        next.push({
          id: 'wasm',
          label: 'IronRDP WASM Motoru',
          ok: Boolean(cap.wasmAsset),
          detail: cap.wasmAsset
            ? `Hazır (${formatBytesTr(Number(cap.wasmBytes || 0))})`
            : 'WASM dosyası bulunamadı',
        });
        next.push({
          id: 'ssh',
          label: 'SSH & SFTP Köprüsü (/ws/ssh)',
          ok: Boolean(cap.sshWebSocket && cap.sftp),
          detail: cap.sshWebSocket ? 'Aktif (SFTP gömülü)' : 'Kullanılamıyor',
        });
        next.push({
          id: 'ftp',
          label: 'FTP / FTPS Köprüsü (/ws/ftp)',
          ok: Boolean(cap.ftpWebSocket),
          detail: cap.ftpWebSocket ? 'Aktif (basic-ftp)' : 'Kullanılamıyor',
        });
        next.push({
          id: 'scan',
          label: 'TCP Port Tarayıcı (/api/port-scan)',
          ok: Boolean(cap.portScan),
          detail: cap.portScan ? 'Aktif (maks. 64 port)' : 'Kullanılamıyor',
        });
        next.push({
          id: 'vault',
          label: 'Diskte Şifreli Kasa & Yedek Klasörü',
          ok: Boolean(cap.diskBackup && cap.vaultStorage),
          detail: cap.diskBackup ? 'Yazılabilir ve hazır' : 'Yazma izni yok',
        });
      } else {
        next.push({ id: 'bridge', label: 'FRemote Köprü Sunucusu', ok: false, detail: `HTTP ${res.status}` });
      }
    } catch {
      next.push({ id: 'bridge', label: 'FRemote Köprü Sunucusu', ok: false, detail: 'Bağlantı kurulamadı' });
    }

    const cryptoOk =
      typeof window.crypto?.subtle?.encrypt === 'function' &&
      typeof window.crypto?.subtle?.deriveKey === 'function';
    next.push({
      id: 'crypto',
      label: 'Web Crypto (AES-256-GCM)',
      ok: cryptoOk,
      detail: cryptoOk ? 'Destekleniyor' : 'Desteklenmiyor',
    });

    const localEnv = loadEnvelopeFromStorage();
    next.push({
      id: 'local',
      label: 'Tarayıcı Şifreli Kasa Kaydı',
      ok: Boolean(localEnv),
      detail: localEnv ? `Doğrulandı (${new Date(localEnv.savedAt).toLocaleString('tr-TR')})` : 'Henüz oluşturulmadı',
    });

    setItems(next);
    setChecking(false);
  }, []);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  return (
    <ModalShell
      title="Bileşen Kontrolü"
      subtitle="RDP, SSH/SFTP, FTP/FTPS, şifreleme ve depolama modüllerinin canlı durumu."
      icon={<Activity className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
      maxWidth="max-w-lg"
      onClose={onClose}
    >
      <div className="space-y-3">
        <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {items.map((item) => (
            <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                {item.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                )}
                <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {item.label}
                </span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                {item.detail}
              </span>
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={checking}
            onClick={() => void runCheck()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>Yeniden Kontrol Et</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 3. Bildirimler Modal / Günlük
 * --------------------------------- */
export function NotificationsModal({
  items,
  onClear,
  onClose,
}: {
  items: NotificationItem[];
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <ModalShell
      title="Bildirimler"
      subtitle={`${items.length} kayıt`}
      icon={<Bell className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
      maxWidth="max-w-lg"
      onClose={onClose}
    >
      <div className="space-y-3">
        {items.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Henüz bildirim kaydı yok. Bağlantı, yedekleme ve kayıt işlemleri burada listelenir.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {items.map((item) => (
              <div key={item.id} className="px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
                {item.level === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                ) : item.level === 'warn' ? (
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    {item.message}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    {new Date(item.createdAt).toLocaleString('tr-TR')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {items.length > 0 && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Geçmişi Temizle</span>
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 4. Ekran Görüntüleri Modal
 * --------------------------------- */
export function ScreenshotsModal({
  items,
  canCaptureActive,
  onCaptureActive,
  onDelete,
  onClear,
  onClose,
}: {
  items: ScreenshotItem[];
  canCaptureActive: boolean;
  onCaptureActive: () => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const downloadShot = (shot: ScreenshotItem) => {
    const a = document.createElement('a');
    a.href = shot.dataUrl;
    const safeTitle = shot.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'fremote';
    a.download = `${safeTitle}-${shot.createdAt.replace(/[:T]/g, '-').slice(0, 19)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <ModalShell
      title="Ekran Görüntüleri"
      subtitle="Aktif RDP oturumunun anlık PNG görüntüsünü alıp indirebilirsiniz."
      icon={<Camera className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
      maxWidth="max-w-3xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!canCaptureActive}
            onClick={onCaptureActive}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>
              {canCaptureActive ? 'Aktif RDP Ekranını Yakala' : 'Önce Bir RDP Sekmesi Açın'}
            </span>
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Tümünü Sil</span>
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Henüz ekran görüntüsü alınmadı.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {items.map((shot) => (
              <div
                key={shot.id}
                className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-950"
              >
                <img
                  src={shot.dataUrl}
                  alt={shot.title}
                  className="w-full h-40 object-contain bg-slate-900"
                />
                <div className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {shot.title}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {shot.width}×{shot.height} · {new Date(shot.createdAt).toLocaleTimeString('tr-TR')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => downloadShot(shot)}
                      title="PNG İndir"
                      className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(shot.id)}
                      title="Sil"
                      className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 5. SSH / SFTP Seçici Modal
 * --------------------------------- */
export function SshPickerModal({
  connections,
  onSelect,
  onCreateNewSsh,
  onClose,
}: {
  connections: ConnectionProfile[];
  onSelect: (profile: ConnectionProfile) => void;
  onCreateNewSsh: () => void;
  onClose: () => void;
}) {
  const sshList = connections.filter((c) => c.protocol === 'ssh');

  return (
    <ModalShell
      title="SSH Dosya Aktarımı (SFTP)"
      subtitle="SFTP paneliyle açılacak SSH sunucusunu seçin."
      icon={<FolderOpen className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
      maxWidth="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-3">
        {sshList.length === 0 ? (
          <div className="py-6 text-center space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kayıtlı SSH bağlantısı bulunamadı.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateNewSsh();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Yeni SSH Bağlantısı Ekle</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {sshList.map((conn) => (
              <button
                key={conn.id}
                type="button"
                onClick={() => {
                  onSelect(conn);
                  onClose();
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {conn.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {conn.username}@{conn.host}:{conn.port}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium shrink-0">
                  SFTP Aç
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 6. Yardım, Kısayollar, Sürüm & Hakkında
 * --------------------------------- */
const SHORTCUT_ROWS = [
  { key: 'Ctrl+N', desc: 'Yeni bağlantı oluştur' },
  { key: 'Ctrl+Shift+N', desc: 'Yeni klasör oluştur' },
  { key: 'Ctrl+O', desc: 'Bağlantı dosyası aç (.vault.json / mRemoteNG XML / MobaXterm)' },
  { key: 'Ctrl+S', desc: 'Şifreli bağlantıları kaydet ve yedekle' },
  { key: 'Ctrl+Shift+S', desc: 'Bağlantı dosyasını farklı konuma kaydet' },
  { key: 'Alt+M / Ctrl+K', desc: 'Hızlı bağlantı arama penceresi' },
  { key: 'F11', desc: 'Tam ekran aç / kapat' },
  { key: 'F1', desc: 'Yardım ve kısayollar' },
  { key: 'Esc', desc: 'Açık pencere veya menüyü kapat' },
];

export function HelpAboutModal({
  mode,
  onClose,
}: {
  mode: 'help' | 'about' | 'updates';
  onClose: () => void;
}) {
  if (mode === 'help') {
    return (
      <ModalShell
        title="FRemote Yardım ve Klavye Kısayolları"
        icon={<HelpCircle className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
        maxWidth="max-w-lg"
        onClose={onClose}
      >
        <div className="space-y-4 text-xs">
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {SHORTCUT_ROWS.map((row) => (
              <div key={row.key} className="px-3.5 py-2 flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-300">{row.desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0">
                  {row.key}
                </kbd>
              </div>
            ))}
          </div>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            Klasörleri ve bağlantıları sol ağaçta sürükleyip bırakarak taşıyabilir veya sağ tıklayarak <strong>Taşı...</strong> menüsünü kullanabilirsiniz. Çoklu SSH çubuğu açıkken girdiğiniz komutlar tüm açık SSH sekmelerine aynı anda iletilir.
          </p>
        </div>
      </ModalShell>
    );
  }

  if (mode === 'updates') {
    return (
      <ModalShell
        title="Sürüm & Güncelleme Kontrolü"
        icon={<RefreshCw className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
        maxWidth="max-w-md"
        onClose={onClose}
      >
        <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-center gap-2.5 text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              <strong>FRemote v1.0.0</strong> kurulu ve kullanıma hazır.
            </span>
          </div>
          <p>
            Bu uygulama tamamen yerel ve çevrimdışı çalışacak şekilde derlenmiştir; dış sunuculara otomatik telemetri veya sürüm sorgusu göndermez. Yeni masaüstü paketlerini <code className="font-mono">npm run tauri:portable</code> komutuyla oluşturabilirsiniz.
          </p>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell
      title="FRemote Hakkında"
      icon={<Info className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
      maxWidth="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-4 text-center py-2">
        <div className="flex flex-col items-center gap-2">
          <FRemoteLogo size={48} />
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">FRemote</h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Sürüm 1.0.0 · RDP · SSH / SFTP · FTP / FTPS
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Bu uygulama Fatih Altaçli tarafından açık kaynak bileşenlerle (MIT / Apache 2.0 / W3C) hazırlanmış, Türkçe karakter ve klavye tam destekli, şifreli Password Manager içeren sekmeli uzak bağlantı yöneticisidir.
        </p>
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 7. Yeni Bağlantı Dosyası Onay Modal
 * --------------------------------- */
export function ConfirmNewFileModal({
  connectionCount,
  onConfirm,
  onClose,
}: {
  connectionCount: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ModalShell
      title="Yeni Bağlantı Dosyası"
      icon={<AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />}
      maxWidth="max-w-sm"
      onClose={onClose}
    >
      <div className="space-y-4 text-xs">
        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
          Mevcut listedeki <strong>{connectionCount}</strong> bağlantı ve tüm klasörler temizlenerek boş bir bağlantı dosyası başlatılacak. Devam etmeden önce yedek almanız önerilir.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Vazgeç
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
          >
            Temizle ve Başlat
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 8. Güçlü Parola Üretici Modal
 * --------------------------------- */
export function PasswordGeneratorModal({ onClose }: { onClose: () => void }) {
  const [genLength, setGenLength] = useState(20);
  const [generatedPass, setGeneratedPass] = useState(() => generateStrongPassword(20));
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedPass);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // yok say
    }
  };

  return (
    <ModalShell
      title="Güçlü Parola Üretici"
      subtitle="Rastgele ve yüksek entropili parolaları anında oluşturup kopyalayın."
      icon={<KeyRound className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
      maxWidth="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={generatedPass}
            className="flex-1 h-10 px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-all"
          />
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
          >
            {copied ? 'Kopyalandı' : 'Kopyala'}
          </button>
          <button
            type="button"
            onClick={() => setGeneratedPass(generateStrongPassword(genLength))}
            aria-label="Yeniden üret"
            title="Yeniden üret"
            className="h-10 w-10 inline-flex items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
          <span>Uzunluk:</span>
          <input
            type="range"
            min={12}
            max={40}
            value={genLength}
            onChange={(e) => {
              const len = Number(e.target.value);
              setGenLength(len);
              setGeneratedPass(generateStrongPassword(len));
            }}
            className="flex-1 accent-blue-600"
          />
          <span className="font-mono tabular-nums w-8 text-right">{genLength}</span>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---------------------------------
 * 9. Sistem Sağlık Kontrolü Modal
 * --------------------------------- */
interface SystemHealthItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error' | 'pending';
  detail: string;
}

function formatHealthDateTr(iso?: string | null): string {
  if (!iso) return 'Henüz yok';
  try {
    return new Date(iso).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SystemHealthModal({ onClose }: { onClose: () => void }) {
  const [checkingHealth, setCheckingHealth] = useState(true);
  const [healthItems, setHealthItems] = useState<SystemHealthItem[]>([
    { id: 'bridge', label: 'Yerel Köprü Sunucusu', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'ssh', label: 'SSH WebSocket Köprüsü', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'rdp', label: 'RDP WebSocket Köprüsü', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'ftp', label: 'FTP WebSocket Köprüsü', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'wasm', label: 'RDP WebAssembly Modülü', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'crypto', label: 'Web Crypto (AES-256-GCM)', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'storage', label: 'Yerel Kasa Bütünlüğü', status: 'pending', detail: 'Bekleniyor...' },
    { id: 'disk', label: 'Sunucu Yedek Klasörü', status: 'pending', detail: 'Bekleniyor...' },
  ]);

  const runHealthCheck = useCallback(async () => {
    setCheckingHealth(true);
    const next: SystemHealthItem[] = [];

    let healthOk = false;
    let sshCap = false;
    let rdpCap = false;
    let ftpCap = false;
    let diskCap = false;
    let wasmBytesFromApi = 0;
    const t0 = performance.now();
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const latency = Math.round(performance.now() - t0);
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          capabilities?: {
            sshWebSocket?: boolean;
            rdpWebSocket?: boolean;
            ftpWebSocket?: boolean;
            diskBackup?: boolean;
            wasmBytes?: number;
          };
        };
        healthOk = Boolean(data.ok);
        sshCap = Boolean(data.capabilities?.sshWebSocket);
        rdpCap = Boolean(data.capabilities?.rdpWebSocket);
        ftpCap = Boolean(data.capabilities?.ftpWebSocket);
        diskCap = Boolean(data.capabilities?.diskBackup);
        wasmBytesFromApi = Number(data.capabilities?.wasmBytes || 0);
        next.push({
          id: 'bridge',
          label: 'Yerel Köprü Sunucusu',
          status: healthOk ? 'ok' : 'error',
          detail: healthOk ? `Çalışıyor (${latency} ms)` : 'Geçersiz yanıt',
        });
      } else {
        next.push({
          id: 'bridge',
          label: 'Yerel Köprü Sunucusu',
          status: 'error',
          detail: `HTTP ${res.status}`,
        });
      }
    } catch {
      next.push({
        id: 'bridge',
        label: 'Yerel Köprü Sunucusu',
        status: 'error',
        detail: 'Bağlantı kurulamadı',
      });
    }

    next.push({
      id: 'ssh',
      label: 'SSH WebSocket Köprüsü',
      status: sshCap ? 'ok' : 'error',
      detail: sshCap ? 'Aktif (/ws/ssh · SFTP destekli)' : 'Kullanılamıyor',
    });
    next.push({
      id: 'rdp',
      label: 'RDP WebSocket Köprüsü',
      status: rdpCap ? 'ok' : 'error',
      detail: rdpCap ? 'Aktif (/ws/rdp · RDCleanPath v1)' : 'Kullanılamıyor',
    });
    next.push({
      id: 'ftp',
      label: 'FTP WebSocket Köprüsü',
      status: ftpCap ? 'ok' : 'error',
      detail: ftpCap ? 'Aktif (/ws/ftp · FTP / FTPS destekli)' : 'Kullanılamıyor',
    });

    try {
      const wasmRes = await fetch('/wasm/rdp_client_bg.wasm', {
        method: 'HEAD',
        cache: 'no-store',
      });
      const len = Number(wasmRes.headers.get('content-length') || wasmBytesFromApi || 0);
      next.push({
        id: 'wasm',
        label: 'RDP WebAssembly Modülü',
        status: wasmRes.ok ? 'ok' : 'error',
        detail: wasmRes.ok
          ? `Hazır${len > 0 ? ` (${formatBytesTr(len)})` : ''}`
          : `Eksik (HTTP ${wasmRes.status})`,
      });
    } catch {
      next.push({
        id: 'wasm',
        label: 'RDP WebAssembly Modülü',
        status: 'error',
        detail: 'Erişilemedi',
      });
    }

    const cryptoOk =
      typeof window !== 'undefined' &&
      typeof window.crypto?.subtle?.deriveKey === 'function' &&
      typeof window.crypto?.subtle?.encrypt === 'function';
    next.push({
      id: 'crypto',
      label: 'Web Crypto (AES-256-GCM)',
      status: cryptoOk ? 'ok' : 'error',
      detail: cryptoOk
        ? 'Destekleniyor (PBKDF2-SHA256)'
        : 'HTTPS veya localhost dışında kullanılamaz',
    });

    const env = loadEnvelopeFromStorage();
    next.push({
      id: 'storage',
      label: 'Yerel Kasa Bütünlüğü',
      status: env ? 'ok' : 'warn',
      detail: env
        ? `Şifreli kasa doğrulandı · Son kayıt: ${formatHealthDateTr(env.savedAt)}`
        : 'Henüz kayıtlı yerel kasa bulunamadı',
    });

    const diskStatus = await fetchServerBackupStatus();
    next.push({
      id: 'disk',
      label: 'Sunucu Yedek Klasörü',
      status: diskStatus?.ok && diskCap ? 'ok' : 'warn',
      detail:
        diskStatus?.ok && diskCap
          ? `${diskStatus.count} yedek · ${formatBytesTr(diskStatus.totalBytes)}`
          : 'Sunucu disk yedekleme kullanılamıyor',
    });

    setHealthItems(next);
    setCheckingHealth(false);
  }, []);

  useEffect(() => {
    void runHealthCheck();
  }, [runHealthCheck]);

  return (
    <ModalShell
      title="Sistem Sağlık Kontrolü"
      subtitle="Köprü servisleri, WASM motoru, şifreleme ve yedekleme klasörünün ayrıntılı durumu."
      icon={<ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
      maxWidth="max-w-3xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {healthItems.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {item.label}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                    item.status === 'ok'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : item.status === 'warn'
                        ? 'text-amber-700 dark:text-amber-400'
                        : item.status === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500'
                  }`}
                >
                  {item.status === 'ok' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : item.status === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {item.status === 'ok'
                      ? 'Hazır'
                      : item.status === 'warn'
                        ? 'Uyarı'
                        : item.status === 'error'
                          ? 'Sorun'
                          : 'Kontrol'}
                  </span>
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={checkingHealth}
            onClick={() => void runHealthCheck()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
            <span>{checkingHealth ? 'Kontrol ediliyor...' : 'Yeniden Kontrol Et'}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
