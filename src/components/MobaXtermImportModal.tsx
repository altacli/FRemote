import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderSync,
  Info,
  Monitor,
  Terminal,
  TerminalSquare,
  Upload,
  X,
} from 'lucide-react';
import type { ConnectionProfile, TurkishKeyboardLayout } from '../types/connection';
import {
  decodeMobaXtermBytes,
  parseMobaXtermSessions,
  type MobaXtermParseResult,
} from '../utils/mobaxtermImport';

interface MobaXtermImportModalProps {
  defaultKeyboardLayout: TurkishKeyboardLayout;
  existingConnectionCount: number;
  initialFile?: File | null;
  onRestore: (
    payload: {
      connections: ConnectionProfile[];
      folders: string[];
      mode: 'merge' | 'replace';
    }
  ) => void;
  onClose: () => void;
}

export function MobaXtermImportModal({
  defaultKeyboardLayout,
  existingConnectionCount,
  initialFile,
  onRestore,
  onClose,
}: MobaXtermImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [rootFolderPrefix, setRootFolderPrefix] = useState('');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MobaXtermParseResult | null>(null);

  const runParse = useCallback(
    (text: string, prefix: string) => {
      try {
        const parsed = parseMobaXtermSessions(text, {
          rootFolderPrefix: prefix,
          defaultKeyboardLayout,
        });
        setResult(parsed);
        setError(null);
      } catch (err) {
        setResult(null);
        setError(err instanceof Error ? err.message : 'MobaXterm dosyası çözümlenemedi.');
      }
    },
    [defaultKeyboardLayout]
  );

  const handleFileSelected = useCallback(
    (file: File) => {
      setError(null);
      setResult(null);
      setFileName(file.name);
      setLoading(true);

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buffer = reader.result as ArrayBuffer;
          const bytes = new Uint8Array(buffer);
          const decoded = decodeMobaXtermBytes(bytes);
          setRawText(decoded);
          runParse(decoded, rootFolderPrefix);
        } catch (err) {
          setRawText('');
          setResult(null);
          setError(err instanceof Error ? err.message : 'MobaXterm dosyası okunamadı.');
        } finally {
          setLoading(false);
        }
      };
      reader.onerror = () => {
        setLoading(false);
        setError('Seçilen dosya okunamadı.');
      };
      reader.readAsArrayBuffer(file);
    },
    [rootFolderPrefix, runParse]
  );

  // Ctrl+O ile doğrudan .mxtsessions / .ini seçildiğinde dosyayı yeniden isteme
  const consumedInitialRef = useRef<File | null>(null);
  useEffect(() => {
    if (initialFile && consumedInitialRef.current !== initialFile) {
      consumedInitialRef.current = initialFile;
      handleFileSelected(initialFile);
    }
  }, [initialFile, handleFileSelected]);

  const handlePrefixChange = (nextPrefix: string) => {
    setRootFolderPrefix(nextPrefix);
    if (rawText) {
      runParse(rawText, nextPrefix);
    }
  };

  const handleApplyRestore = () => {
    if (!rawText || !result) return;
    try {
      const finalParsed = parseMobaXtermSessions(rawText, {
        rootFolderPrefix,
        defaultKeyboardLayout,
      });
      if (finalParsed.connections.length === 0 && finalParsed.folders.length === 0) {
        setError('İçe aktarılacak desteklenen bir SSH, SFTP, RDP veya FTP bağlantısı bulunamadı.');
        return;
      }
      onRestore({
        connections: finalParsed.connections,
        folders: finalParsed.folders,
        mode: restoreMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Geri yükleme tamamlanamadı.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Başlık */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <TerminalSquare className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                MobaXterm Yedeğinden Geri Yükle
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                .mxtsessions veya MobaXterm.ini dosyası tamamen tarayıcınızda çözümlenir.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Gövde */}
        <div className="flex-1 overflow-y-auto thin-scroll p-6 space-y-5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mxtsessions,.ini,.txt,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFileSelected(file);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) handleFileSelected(file);
            }}
            className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-5 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {fileName || '.mxtsessions veya MobaXterm.ini dosyasını seçin'}
              </div>
              {result ? (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {result.stats.sectionCount} oturum bölümü · {result.stats.folderCount} klasör
                  {result.stats.skippedInvalid > 0
                    ? ` · ${result.stats.skippedInvalid} geçersiz satır atlandı`
                    : ''}
                </p>
              ) : (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  MobaXterm içinde Oturumlar → Tüm oturumları dışa aktar (.mxtsessions) veya MobaXterm.ini kullanabilirsiniz.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{fileName ? 'Farklı Dosya Seç' : 'Dosya Seç'}</span>
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    Yedek doğrulandı — {result.connections.length} bağlantı ve{' '}
                    {result.stats.folderCount} klasör bulundu
                  </div>
                  <div className="tabular-nums text-emerald-700 dark:text-emerald-300">
                    {result.stats.rdpCount} RDP · {result.stats.sshCount} SSH
                    {result.stats.sftpCount > 0 ? ` (${result.stats.sftpCount} SFTP)` : ''} ·{' '}
                    {result.stats.ftpCount} FTP
                    {result.stats.skippedUnsupported > 0
                      ? ` · ${result.stats.skippedUnsupported} desteklenmeyen protokol atlandı (${result.skippedProtocols.join(', ')})`
                      : ''}
                  </div>
                </div>
              </div>

              {result.hasEncryptedPasswords && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Bu dosyada şifreli parola bölümü algılandı. MobaXterm parolaları Windows/DPAPI
                    ile ayrı korunduğu için bağlantılar parola olmadan aktarılır; sonrasında Password
                    Manager üzerinden ekleyebilirsiniz.
                  </span>
                </div>
              )}

              {/* İçe aktarma seçenekleri */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Geri Yükleme Yöntemi
                  </span>
                  <div className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="mobaxterm-restore-mode"
                        checked={restoreMode === 'merge'}
                        onChange={() => setRestoreMode('merge')}
                        className="accent-blue-600"
                      />
                      <span>Mevcut bağlantılarla birleştir (Ekle)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="mobaxterm-restore-mode"
                        checked={restoreMode === 'replace'}
                        onChange={() => setRestoreMode('replace')}
                        className="accent-red-600"
                      />
                      <span>
                        Mevcut kasanın üzerine yaz
                        {existingConnectionCount > 0
                          ? ` (${existingConnectionCount} kayıt silinir)`
                          : ''}
                      </span>
                    </label>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="mobaxterm-prefix"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Üst Klasör (İsteğe bağlı)
                  </label>
                  <input
                    id="mobaxterm-prefix"
                    type="text"
                    value={rootFolderPrefix}
                    onChange={(e) => handlePrefixChange(e.target.value)}
                    placeholder="Boş bırakılırsa özgün klasörler korunur"
                    className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {/* Önizleme listesi */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center justify-between">
                  <span>Bağlantı Önizlemesi</span>
                  <span className="tabular-nums">
                    {result.connections.length > 40
                      ? `İlk 40 / ${result.connections.length}`
                      : `${result.connections.length} kayıt`}
                  </span>
                </div>
                <div className="max-h-52 overflow-y-auto thin-scroll divide-y divide-slate-100 dark:divide-slate-800">
                  {result.connections.slice(0, 40).map((conn) => (
                    <div
                      key={conn.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {conn.protocol === 'ssh' ? (
                          <Terminal className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : conn.protocol === 'ftp' ? (
                          <FolderSync className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Monitor className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {conn.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {conn.group.replace(/\//g, ' / ')}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                        <div>
                          {conn.host}:{conn.port}
                        </div>
                        <div className="font-sans text-[10px]">
                          {conn.rdp?.domain ? `${conn.rdp.domain}\\${conn.username}` : conn.username}
                        </div>
                      </div>
                    </div>
                  ))}
                  {result.connections.length === 0 && (
                    <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Desteklenen RDP, SSH, SFTP veya FTP bağlantısı bulunamadı; yalnızca{' '}
                      {result.folders.length} klasör aktarılacak.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Alt çubuk */}
        <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Vazgeç
          </button>
          <button
            type="button"
            disabled={!result || loading}
            onClick={handleApplyRestore}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap"
          >
            {loading
              ? 'İşleniyor...'
              : result
                ? `Geri Yükle (${result.connections.length} Bağlantı)`
                : 'Geri Yükle'}
          </button>
        </div>
      </div>
    </div>
  );
}
