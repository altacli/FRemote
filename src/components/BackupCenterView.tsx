import { Download, FileCode2, TerminalSquare } from 'lucide-react';
import type { EncryptedVaultEnvelope, VaultSettings } from '../types/connection';
import { BackupAndHealthPanel } from './BackupAndHealthPanel';

interface BackupCenterViewProps {
  settings: VaultSettings;
  connectionCount: number;
  folderCount: number;
  onUpdateSettings: (next: VaultSettings) => void;
  onExportEncryptedVault: () => Promise<void>;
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

export function BackupCenterView({
  settings,
  connectionCount,
  folderCount,
  onUpdateSettings,
  onExportEncryptedVault,
  onBackupToLocation,
  onBackupToServerDisk,
  onRestoreEnvelope,
  onImportMRemoteXml,
  onImportMobaXterm,
}: BackupCenterViewProps) {
  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Yedekleme ve Geri Yükleme Merkezi
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Şifreli bağlantı yedeklerinizi diske kaydedin, otomatik yedekleme planlayın veya yedekten geri yükleyin.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onImportMRemoteXml}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>mRemote XML Geri Yükle</span>
            </button>
            <button
              type="button"
              onClick={onImportMobaXterm}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <TerminalSquare className="w-3.5 h-3.5" />
              <span>MobaXterm Geri Yükle</span>
            </button>
            <button
              type="button"
              onClick={() => void onExportEncryptedVault()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Şifreli Yedeği İndir</span>
            </button>
          </div>
        </div>

        <BackupAndHealthPanel
          settings={settings}
          connectionCount={connectionCount}
          folderCount={folderCount}
          onUpdateSettings={onUpdateSettings}
          onBackupToLocation={onBackupToLocation}
          onBackupToServerDisk={onBackupToServerDisk}
          onRestoreEnvelope={onRestoreEnvelope}
          onImportMRemoteXml={onImportMRemoteXml}
          onImportMobaXterm={onImportMobaXterm}
        />
      </div>
    </div>
  );
}
