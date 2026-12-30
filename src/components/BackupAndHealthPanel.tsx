import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCode2,
  FolderDown,
  HardDrive,
  RefreshCw,
  RotateCcw,
  TerminalSquare,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AutoBackupIntervalMinutes,
  BackupSettings,
  EncryptedVaultEnvelope,
  VaultSettings,
} from '../types/connection';
import {
  deleteLocalSnapshot,
  deleteServerBackupFile,
  fetchServerBackupStatus,
  loadLocalSnapshots,
  readServerBackupEnvelope,
  supportsSaveFilePicker,
  type LocalBackupSnapshot,
  type ServerBackupStatus,
} from '../utils/backupManager';
import { downloadEnvelopeJson } from '../utils/cryptoVault';
import { formatBytesTr } from '../utils/rdpClipboard';

interface BackupAndHealthPanelProps {
  settings: VaultSettings;
  connectionCount: number;
  folderCount: number;
  onUpdateSettings: (next: VaultSettings) => void;
  onBackupToLocation: () => Promise<string>;
  onBackupToServerDisk: () => Promise<string>;
  onRestoreEnvelope: (
    envelope: EncryptedVaultEnvelope,
    mode: 'merge' | 'replace',
    customPassword?: string
  ) => Promise<void>;
  onImportMRemoteXml: () => void;
  onImportMobaXterm: () => void;
}

const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  autoBackupEnabled: true,
  autoBackupIntervalMinutes: 60,
  backupOnEveryChange: true,
  retentionCount: 20,
};

function formatDateTr(iso?: string | null): string {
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

export function BackupAndHealthPanel({
  settings,
  connectionCount,
  folderCount,
  onUpdateSettings,
  onBackupToLocation,
  onBackupToServerDisk,
  onRestoreEnvelope,
  onImportMRemoteXml,
  onImportMobaXterm,
}: BackupAndHealthPanelProps) {
  const backupSettings = settings.backupSettings ?? DEFAULT_BACKUP_SETTINGS;
  const restoreFileRef = useRef<HTMLInputElement>(null);

  const [listSource, setListSource] = useState<'server' | 'local'>('server');
  const [serverStatus, setServerStatus] = useState<ServerBackupStatus | null>(null);
  const [localSnapshots, setLocalSnapshots] = useState<LocalBackupSnapshot[]>(() =>
    loadLocalSnapshots()
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Geri yükleme onayı (parola + birleştir/değiştir)
  const [pendingRestore, setPendingRestore] = useState<{
    label: string;
    envelope: EncryptedVaultEnvelope;
    mode: 'merge' | 'replace';
    needsPassword: boolean;
    password: string;
    error: string | null;
  } | null>(null);

  const refreshBackups = useCallback(async () => {
    setLocalSnapshots(loadLocalSnapshots());
    const status = await fetchServerBackupStatus();
    setServerStatus(status);
  }, []);

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

  const updateBackupPref = (patch: Partial<BackupSettings>) => {
    onUpdateSettings({
      ...settings,
      backupSettings: {
        ...backupSettings,
        ...patch,
      },
    });
  };

  const handleManualLocationBackup = async () => {
    setBusyAction('location');
    setFeedback(null);
    try {
      const message = await onBackupToLocation();
      setFeedback({ kind: 'ok', text: message });
      await refreshBackups();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Yedek kaydedilemedi.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualDiskBackup = async () => {
    setBusyAction('disk');
    setFeedback(null);
    try {
      const message = await onBackupToServerDisk();
      setFeedback({ kind: 'ok', text: message });
      await refreshBackups();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Sunucu diskine yedek alınamadı.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedVaultEnvelope;
        if (parsed?.format !== 'uzakbag-vault' || !parsed.ciphertext) {
          setFeedback({
            kind: 'err',
            text: 'Seçilen dosya geçerli bir FRemote yedeği (.vault.json) değil.',
          });
          return;
        }
        setPendingRestore({
          label: file.name,
          envelope: parsed,
          mode: 'merge',
          needsPassword: false,
          password: '',
          error: null,
        });
      } catch {
        setFeedback({ kind: 'err', text: 'Yedek dosyası JSON olarak okunamadı.' });
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleOpenServerRestore = async (fileName: string) => {
    setBusyAction(`restore-${fileName}`);
    setFeedback(null);
    try {
      const envelope = await readServerBackupEnvelope(fileName);
      setPendingRestore({
        label: fileName,
        envelope,
        mode: 'replace',
        needsPassword: false,
        password: '',
        error: null,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Yedek okunamadı.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setBusyAction('confirm-restore');
    try {
      await onRestoreEnvelope(
        pendingRestore.envelope,
        pendingRestore.mode,
        pendingRestore.password || undefined
      );
      setFeedback({
        kind: 'ok',
        text: `${pendingRestore.label} yedeği başarıyla geri yüklendi.`,
      });
      setPendingRestore(null);
      await refreshBackups();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Yedek çözülemedi.';
      setPendingRestore((curr) =>
        curr
          ? {
              ...curr,
              needsPassword: true,
              error: msg.includes('parola')
                ? 'Bu yedek farklı bir ana parola ile şifrelenmiş. Lütfen o yedeğin ana parolasını girin.'
                : msg,
            }
          : null
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteServerBackup = async (fileName: string) => {
    const ok = await deleteServerBackupFile(fileName);
    if (ok) {
      setFeedback({ kind: 'ok', text: `${fileName} silindi.` });
      await refreshBackups();
    } else {
      setFeedback({ kind: 'err', text: 'Yedek dosyası silinemedi.' });
    }
  };

  const handleDeleteLocalSnapshot = (id: string) => {
    deleteLocalSnapshot(id);
    setLocalSnapshots(loadLocalSnapshots());
  };

  return (
    <div className="space-y-6">
      {/* Yedekleme ve Geri Yükleme Merkezi */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Yedekleme ve Geri Yükleme Merkezi
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {connectionCount} bağlantı · {folderCount} klasör · Son yedek:{' '}
              {formatDateTr(backupSettings.lastBackupAt || serverStatus?.latestSavedAt)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleManualLocationBackup()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderDown className="w-3.5 h-3.5" />
              <span>
                {busyAction === 'location'
                  ? 'Kaydediliyor...'
                  : supportsSaveFilePicker()
                    ? 'Konum Seçerek Yedekle'
                    : 'Yedeği İndir'}
              </span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleManualDiskBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>
                {busyAction === 'disk' ? 'Yazılıyor...' : 'Sunucu Diskine Yedekle'}
              </span>
            </button>

            <input
              ref={restoreFileRef}
              type="file"
              accept=".json,.vault.json"
              className="hidden"
              onChange={handleRestoreFileSelected}
            />
            <button
              type="button"
              onClick={() => restoreFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>.vault.json Yükle</span>
            </button>

            <button
              type="button"
              onClick={onImportMRemoteXml}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>mRemote XML</span>
            </button>

            <button
              type="button"
              onClick={onImportMobaXterm}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <TerminalSquare className="w-3.5 h-3.5" />
              <span>MobaXterm</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`flex items-start gap-2 px-3 py-2.5 rounded-lg border text-xs ${
              feedback.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Düzenli Otomatik Yedekleme Ayarları */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div className="space-y-2 md:col-span-2">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={backupSettings.autoBackupEnabled}
                onChange={(e) => updateBackupPref({ autoBackupEnabled: e.target.checked })}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Düzenli otomatik şifreli yedekleme aktif</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={backupSettings.backupOnEveryChange}
                onChange={(e) => updateBackupPref({ backupOnEveryChange: e.target.checked })}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Her bağlantı / klasör değişikliğinde anlık görüntü oluştur</span>
            </label>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
              Yedekleme Aralığı
            </label>
            <select
              disabled={!backupSettings.autoBackupEnabled}
              value={backupSettings.autoBackupIntervalMinutes}
              onChange={(e) =>
                updateBackupPref({
                  autoBackupIntervalMinutes: Number(e.target.value) as AutoBackupIntervalMinutes,
                })
              }
              className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value={15}>Her 15 dakikada</option>
              <option value={60}>Her 1 saatte</option>
              <option value={360}>Her 6 saatte</option>
              <option value={1440}>Günde 1 kez</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
              Saklanacak Yedek Sayısı
            </label>
            <select
              value={backupSettings.retentionCount}
              onChange={(e) =>
                updateBackupPref({ retentionCount: Number(e.target.value) || 20 })
              }
              className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value={10}>Son 10 yedek</option>
              <option value={20}>Son 20 yedek</option>
              <option value={30}>Son 30 yedek</option>
              <option value={50}>Son 50 yedek</option>
            </select>
          </div>
        </div>

        {serverStatus?.directory && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
            Yerel sunucu yedek klasörü: {serverStatus.directory}
          </p>
        )}

        {/* Kayıtlı Yedekler Listesi */}
        <div className="pt-2 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setListSource('server')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  listSource === 'server'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Sunucu Diski ({serverStatus?.count ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setListSource('local')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  listSource === 'local'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Tarayıcı Anlık Görüntüleri ({localSnapshots.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshBackups()}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Listeyi Yenile</span>
            </button>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {listSource === 'server' ? (
              serverStatus && serverStatus.files.length > 0 ? (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto thin-scroll">
                  {serverStatus.files.map((file) => (
                    <div
                      key={file.fileName}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-slate-800 dark:text-slate-200 truncate">
                          {file.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDateTr(file.modifiedAt)} · {formatBytesTr(file.size)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleOpenServerRestore(file.fileName)}
                          disabled={busyAction === `restore-${file.fileName}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Geri Yükle</span>
                        </button>
                        <a
                          href={`/api/backups/download/${encodeURIComponent(file.fileName)}`}
                          download={file.fileName}
                          aria-label={`${file.fileName} indir`}
                          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteServerBackup(file.fileName)}
                          aria-label={`${file.fileName} sil`}
                          className="p-1.5 rounded-md text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-8 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  Sunucu diskinde henüz kayıtlı yedek yok. “Sunucu Diskine Yedekle” ile hemen oluşturabilirsiniz.
                </div>
              )
            ) : localSnapshots.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto thin-scroll">
                {localSnapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {snap.tag === 'manual'
                          ? 'Manuel Anlık Görüntü'
                          : snap.tag === 'auto'
                            ? 'Zamanlanmış Otomatik Yedek'
                            : 'Değişiklik Sonrası Yedek'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDateTr(snap.savedAt)} · {formatBytesTr(snap.size)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPendingRestore({
                            label: `${formatDateTr(snap.savedAt)} anlık görüntüsü`,
                            envelope: snap.envelope,
                            mode: 'replace',
                            needsPassword: false,
                            password: '',
                            error: null,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Geri Yükle</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadEnvelopeJson(snap.envelope)}
                        aria-label="Anlık görüntüyü indir"
                        className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLocalSnapshot(snap.id)}
                        aria-label="Anlık görüntüyü sil"
                        className="p-1.5 rounded-md text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                Henüz tarayıcı anlık görüntüsü oluşmadı. Bağlantı veya klasör eklediğinizde otomatik oluşturulur.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Geri Yükleme Onay Penceresi */}
      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingRestore(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Yedekten Geri Yükle
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 font-mono truncate">
                {pendingRestore.label}
              </p>
            </div>

            <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="vault-restore-mode"
                  checked={pendingRestore.mode === 'replace'}
                  onChange={() =>
                    setPendingRestore((c) => (c ? { ...c, mode: 'replace' } : null))
                  }
                  className="accent-red-600"
                />
                <span>Mevcut kasanın üzerine yaz (Tam geri yükle)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="vault-restore-mode"
                  checked={pendingRestore.mode === 'merge'}
                  onChange={() =>
                    setPendingRestore((c) => (c ? { ...c, mode: 'merge' } : null))
                  }
                  className="accent-blue-600"
                />
                <span>Mevcut bağlantılarla birleştir (Ekle)</span>
              </label>
            </div>

            {pendingRestore.needsPassword && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Yedeğin Ana Parolası
                </label>
                <input
                  type="password"
                  value={pendingRestore.password}
                  onChange={(e) =>
                    setPendingRestore((c) => (c ? { ...c, password: e.target.value } : null))
                  }
                  placeholder="Farklı parola ile şifrelendiyse girin"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            {pendingRestore.error && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 rounded-lg">
                {pendingRestore.error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={busyAction === 'confirm-restore'}
                onClick={() => void handleConfirmRestore()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white cursor-pointer"
              >
                {busyAction === 'confirm-restore' ? 'Geri yükleniyor...' : 'Geri Yükle'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
