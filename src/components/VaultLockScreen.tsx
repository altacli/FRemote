import React, { useRef, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Upload, AlertCircle, Sun, Moon } from 'lucide-react';
import type { EncryptedVaultEnvelope } from '../types/connection';
import { FRemoteLogo } from './FRemoteLogo';

interface VaultLockScreenProps {
  hasExistingVault: boolean;
  isCheckingVault?: boolean;
  theme: 'light' | 'dark';
  embedded?: boolean;
  onToggleTheme: () => void;
  onUnlock: (masterPassword: string) => Promise<void>;
  onCreateVault: (masterPassword: string) => Promise<void>;
  onImportVault: (envelope: EncryptedVaultEnvelope, masterPassword: string) => Promise<void>;
  onResetVault: () => void;
}

export function VaultLockScreen({
  hasExistingVault,
  isCheckingVault = false,
  theme,
  embedded = false,
  onToggleTheme,
  onUnlock,
  onCreateVault,
  onImportVault,
  onResetVault,
}: VaultLockScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<EncryptedVaultEnvelope | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (pendingImport) {
      if (!password) {
        setError('İçe aktarılan kasa yedeğinin ana parolasını girin.');
        return;
      }
      setLoading(true);
      try {
        await onImportVault(pendingImport, password);
        setPendingImport(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Kasa içe aktarılamadı.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (hasExistingVault) {
      if (!password) {
        setError('Lütfen ana parolanızı girin.');
        return;
      }
      setLoading(true);
      try {
        await onUnlock(password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ana parola doğrulanamadı.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 8) {
      setError('Ana parola en az 8 karakter olmalıdır.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Girdiğiniz parolalar birbiriyle eşleşmiyor.');
      return;
    }

    setLoading(true);
    try {
      await onCreateVault(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şifreli kasa oluşturulamadı.');
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedVaultEnvelope;
        if (parsed.format !== 'uzakbag-vault' || !parsed.ciphertext) {
          setError('Seçilen dosya geçerli bir FRemote kasa yedeği (.vault.json) değil.');
          return;
        }
        setPendingImport(parsed);
        setPassword('');
      } catch {
        setError('Dosya JSON olarak okunamadı.');
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const isSetupMode = !hasExistingVault && !pendingImport;

  return (
    <div
      className={
        embedded
          ? 'h-full w-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 transition-colors'
          : 'min-h-screen w-full bg-slate-50 dark:bg-slate-950 flex flex-col justify-between p-6 transition-colors'
      }
    >
      {!embedded && (
        <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
          <div className="flex items-center gap-2.5">
            <FRemoteLogo size={32} />
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              FRemote
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === 'dark' ? 'Açık Tema' : 'Koyu Tema'}</span>
          </button>
        </div>
      )}

      {/* Ana kasa kartı */}
      <div className={embedded ? 'w-full max-w-md mx-auto py-4' : 'w-full max-w-md mx-auto my-8'}>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          {embedded && (
            <div className="flex items-center gap-2.5 mb-6 pb-5 border-b border-slate-200 dark:border-slate-800">
              <FRemoteLogo size={30} />
              <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                FRemote
              </span>
            </div>
          )}
          <div className="mb-6">
            <div className="w-11 h-11 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center mb-4">
              {pendingImport ? (
                <Upload className="w-5 h-5" />
              ) : hasExistingVault ? (
                <Lock className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              {isCheckingVault
                ? 'Password Manager Kontrol Ediliyor...'
                : pendingImport
                  ? 'Password Manager Yedeğini Aç'
                  : hasExistingVault
                    ? 'Password Manager Kilitli'
                    : 'Password Manager Kurulumu'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {isCheckingVault
                ? 'Cihazdaki şifreli dosya kontrol ediliyor, lütfen bekleyin.'
                : pendingImport
                  ? 'İçe aktarılan yedek dosyasındaki bağlantıları ve parolaları çözmek için ana parolayı girin.'
                  : hasExistingVault
                    ? 'Devam etmek için ana parolanızı girin.'
                    : 'Bağlantılarınızı ve parolalarınızı güvenle saklamak için bir ana parola belirleyin.'}
            </p>
          </div>

          {isCheckingVault ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Kayıtlı veriler kontrol ediliyor...
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="master-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Ana Parola
              </label>
              <div className="relative">
                <input
                  id="master-password"
                  type={showPassword ? 'text' : 'password'}
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSetupMode ? 'En az 8 karakterli güçlü parola' : 'Ana parolanızı girin'}
                  className="w-full h-11 pl-3.5 pr-10 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetupMode && (
                <div>
                  <label
                    htmlFor="confirm-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Ana Parola (Tekrar)
                  </label>
                  <input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Parolayı tekrar girin"
                    className="w-full h-11 px-3.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                  />
                </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {loading
                ? 'Şifreleme işleniyor...'
                : pendingImport
                  ? 'Yedeği Çöz ve Aç'
                  : hasExistingVault
                    ? 'Kilidi Aç'
                    : 'Password Manager Oluştur'}
            </button>

            {pendingImport && (
              <button
                type="button"
                onClick={() => {
                  setPendingImport(null);
                  setError(null);
                  setPassword('');
                }}
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                İçe Aktarmaktan Vazgeç
              </button>
            )}
          </form>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.vault.json"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Yedekten Yükle (.vault.json)</span>
            </button>

            {hasExistingVault && !pendingImport && (
              confirmReset ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onResetVault();
                      setConfirmReset(false);
                      setPassword('');
                      setError(null);
                    }}
                    className="text-red-600 dark:text-red-400 font-semibold hover:underline cursor-pointer"
                  >
                    Evet, Sıfırla
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    Vazgeç
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                >
                  Password Manager&apos;ı Sıfırla
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {!embedded && (
        <footer className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>FRemote — Açık Kaynak SSH ve RDP Bağlantı Yöneticisi</span>
          <span>MIT / Apache 2.0 Uyumlu · Lisans Ücreti Yok</span>
        </footer>
      )}
    </div>
  );
}
