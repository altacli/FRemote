import React, { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Edit3,
  Trash2,
} from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import { compareTurkish } from '../utils/turkish';

interface VaultManagerViewProps {
  connections: ConnectionProfile[];
  onEditConnection: (profile: ConnectionProfile) => void;
  onChangeMasterPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  onClearAllConnections: () => void;
  onLockVault: () => void;
}

export function VaultManagerView({
  connections,
  onEditConnection,
  onChangeMasterPassword,
  onClearAllConnections,
  onLockVault,
}: VaultManagerViewProps) {
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clipboardTimer, setClipboardTimer] = useState(0);

  // Ana parola değiştirme
  const [currentMaster, setCurrentMaster] = useState('');
  const [newMaster, setNewMaster] = useState('');
  const [confirmMaster, setConfirmMaster] = useState('');
  const [masterStatus, setMasterStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [changingMaster, setChangingMaster] = useState(false);

  useEffect(() => {
    if (clipboardTimer <= 0) return;
    const id = window.setInterval(() => {
      setClipboardTimer((prev) => {
        if (prev <= 1) {
          navigator.clipboard?.writeText('').catch(() => {});
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [clipboardTimer]);

  const sortedConnections = [...connections].sort((a, b) => compareTurkish(a.name, b.name));

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopySecret = async (id: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setClipboardTimer(20);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      // yok say
    }
  };

  const handleMasterPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMasterStatus(null);
    if (newMaster.length < 8) {
      setMasterStatus({ kind: 'err', text: 'Yeni ana parola en az 8 karakter olmalıdır.' });
      return;
    }
    if (newMaster !== confirmMaster) {
      setMasterStatus({ kind: 'err', text: 'Yeni parolalar birbiriyle eşleşmiyor.' });
      return;
    }
    setChangingMaster(true);
    try {
      await onChangeMasterPassword(currentMaster, newMaster);
      setCurrentMaster('');
      setNewMaster('');
      setConfirmMaster('');
      setMasterStatus({
        kind: 'ok',
        text: 'Ana parola güncellendi ve Password Manager yeni anahtarla yeniden şifrelendi.',
      });
    } catch (err) {
      setMasterStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ana parola güncellenemedi.',
      });
    } finally {
      setChangingMaster(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Başlık */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Password Manager
            </h1>
            {clipboardTimer > 0 && (
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Pano {clipboardTimer} sn sonra otomatik temizlenecek.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onLockVault}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Password Manager&apos;ı Kilitle</span>
          </button>
        </div>

        {/* Kayıtlı Kimlik Bilgileri Tablosu */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kayıtlı Kimlik Bilgileri ({sortedConnections.length})
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Türkçe alfabetik sıralama
              </span>
            </div>
            {sortedConnections.length > 0 &&
              (confirmClearAll ? (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Tümü silinsin mi?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllConnections();
                      setConfirmClearAll(false);
                    }}
                    className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                  >
                    Evet, Temizle
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Vazgeç
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Tüm Bağlantıları Temizle</span>
                </button>
              ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-6 font-medium">Bağlantı</th>
                  <th className="py-2.5 px-4 font-medium">Protokol & Adres</th>
                  <th className="py-2.5 px-4 font-medium">Kullanıcı</th>
                  <th className="py-2.5 px-4 font-medium">Parola</th>
                  <th className="py-2.5 px-6 font-medium text-right">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedConnections.map((conn) => {
                  const revealed = revealedIds.has(conn.id);
                  const hasPass = Boolean(conn.password);
                  return (
                    <tr
                      key={conn.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {conn.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {conn.group}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {conn.protocol.toUpperCase()} · {conn.host}:{conn.port}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-700 dark:text-slate-200">
                        {conn.rdp?.domain ? `${conn.rdp.domain}\\` : ''}
                        {conn.username}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-200">
                        {hasPass ? (
                          revealed ? (
                            <span className="select-all">{conn.password}</span>
                          ) : (
                            '••••••••••••'
                          )
                        ) : (
                          <span className="text-slate-400 font-sans">Tanımlanmadı</span>
                        )}
                      </td>
                      <td className="py-3 px-6">
                        <div className="flex items-center justify-end gap-1.5">
                          {hasPass && (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleReveal(conn.id)}
                                aria-label={revealed ? 'Parolayı gizle' : 'Parolayı göster'}
                                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                {revealed ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCopySecret(conn.id, conn.password)}
                                aria-label="Parolayı kopyala"
                                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              >
                                {copiedId === conn.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditConnection(conn)}
                            aria-label="Bağlantıyı düzenle"
                            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {sortedConnections.length === 0 && (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                    >
                      Password Manager&apos;da henüz kayıtlı bağlantı bulunmuyor.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Ana Parolayı Değiştir */}
        <form
          onSubmit={handleMasterPasswordSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 max-w-2xl"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ana Parolayı Değiştir
            </h2>
          </div>

          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
              Mevcut Ana Parola
            </label>
            <input
              type="password"
              value={currentMaster}
              onChange={(e) => setCurrentMaster(e.target.value)}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                Yeni Ana Parola
              </label>
              <input
                type="password"
                value={newMaster}
                onChange={(e) => setNewMaster(e.target.value)}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                Yeni Parola (Tekrar)
              </label>
              <input
                type="password"
                value={confirmMaster}
                onChange={(e) => setConfirmMaster(e.target.value)}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {masterStatus && (
            <p
              className={`text-xs px-3 py-2 rounded-lg border ${
                masterStatus.kind === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60'
                  : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60'
              }`}
            >
              {masterStatus.text}
            </p>
          )}

          <button
            type="submit"
            disabled={changingMaster}
            className="w-full sm:w-auto px-6 h-10 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {changingMaster ? 'Yeniden şifreleniyor...' : 'Ana Parolayı Güncelle'}
          </button>
        </form>
      </div>
    </div>
  );
}
