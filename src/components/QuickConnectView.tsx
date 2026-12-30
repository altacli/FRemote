import React, { useState } from 'react';
import { Eye, EyeOff, FolderSync, Monitor, Terminal, Play, Activity, CheckCircle2, AlertCircle } from 'lucide-react';
import type {
  AuthMethod,
  ConnectionProfile,
  FtpsMode,
  ProtocolType,
  TurkishKeyboardLayout,
} from '../types/connection';
import { TURKISH_KEYBOARD_LAYOUTS } from '../utils/turkish';

interface QuickConnectViewProps {
  onConnect: (profile: ConnectionProfile, saveToVault: boolean) => void;
  recentConnections: ConnectionProfile[];
  onOpenSaved: (profile: ConnectionProfile) => void;
}

export function QuickConnectView({
  onConnect,
  recentConnections,
  onOpenSaved,
}: QuickConnectViewProps) {
  const [protocol, setProtocol] = useState<ProtocolType>('rdp');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('3389');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // RDP özel
  const [domain, setDomain] = useState('');
  const [keyboardLayout, setKeyboardLayout] = useState<TurkishKeyboardLayout>('tr-q');

  // SSH özel
  const [authMethod, setAuthMethod] = useState<AuthMethod>('password');
  const [privateKey, setPrivateKey] = useState('');

  // FTP özel
  const [ftpSecure, setFtpSecure] = useState<FtpsMode>('none');

  const [saveToVault, setSaveToVault] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<{ reachable: boolean; message: string } | null>(null);

  const handleProtocolChange = (next: ProtocolType) => {
    setProtocol(next);
    setCheckResult(null);
    if (next === 'ssh' && (port === '3389' || port === '21' || port === '990')) setPort('22');
    if (next === 'rdp' && (port === '22' || port === '21' || port === '990')) setPort('3389');
    if (next === 'ftp' && (port === '22' || port === '3389')) {
      setPort(ftpSecure === 'implicit' ? '990' : '21');
    }
  };

  const handlePortCheck = async () => {
    const trimmedHost = host.trim();
    const parsedPort = Number(port);
    if (!trimmedHost) {
      setError('Port testi için önce sunucu IP veya alan adı girin.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError('Port numarası 1 ile 65535 arasında olmalıdır.');
      return;
    }
    setError(null);
    setChecking(true);
    setCheckResult(null);
    try {
      const res = await fetch('/api/test-tcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: trimmedHost, port: parsedPort }),
      });
      const data = (await res.json()) as { reachable?: boolean; message?: string };
      setCheckResult({
        reachable: Boolean(data.reachable),
        message: data.message || 'Kontrol tamamlandı.',
      });
    } catch {
      setCheckResult({
        reachable: false,
        message: 'Sunucu port testi servisine ulaşılamadı.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedHost = host.trim();
    const parsedPort = Number(port);
    const trimmedUser = username.trim();

    if (!trimmedHost) {
      setError('Lütfen bağlanılacak sunucunun IP adresini veya alan adını girin.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError('Port numarası 1 ile 65535 arasında olmalıdır.');
      return;
    }
    if (!trimmedUser) {
      setError('Lütfen kullanıcı adını girin.');
      return;
    }

    const now = new Date().toISOString();
    const profile: ConnectionProfile = {
      id: `live-${crypto.randomUUID()}`,
      name: `${trimmedUser}@${trimmedHost}`,
      protocol,
      group: 'Kayıtlı Bağlantılar',
      host: trimmedHost,
      port: parsedPort,
      username: trimmedUser,
      password,
      tags: [],
      createdAt: now,
      updatedAt: now,
      ssh:
        protocol === 'ssh'
          ? {
              authMethod,
              privateKey: authMethod === 'privateKey' ? privateKey.trim() : '',
              startupCommand: '',
              keepAliveSeconds: 30,
              fontSize: 13,
              locale: 'tr_TR.UTF-8',
            }
          : undefined,
      rdp:
        protocol === 'rdp'
          ? {
              domain: domain.trim(),
              keyboardLayout,
              resolution: 'fullscreen',
              colorDepth: 32,
              redirectClipboard: true,
              redirectDrives: false,
              redirectAudio: false,
              hiDpiScaling: true,
            }
          : undefined,
      ftp:
        protocol === 'ftp'
          ? {
              secure: ftpSecure,
              rejectUnauthorized: false,
              initialPath: '/',
            }
          : undefined,
    };

    onConnect(profile, saveToVault);
  };

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6 flex flex-col">
      <div className="max-w-2xl w-full mx-auto my-auto space-y-6 py-4">
        {/* Başlık */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Hızlı Bağlan
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Bilgileri girip <strong>Bağlan</strong>’a tıkladığınızda yeni bir sekmede doğrudan uygulama içinden RDP veya SSH oturumu açılır.
          </p>
        </div>

        {/* Doğrudan Bağlantı Formu */}
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          {/* Protokol Seçici */}
          <div className="grid grid-cols-3 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => handleProtocolChange('rdp')}
              className={`flex items-center justify-center gap-2 py-2.5 px-2.5 rounded-md text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                protocol === 'rdp'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Monitor className="w-4 h-4 shrink-0" />
              <span>RDP</span>
            </button>
            <button
              type="button"
              onClick={() => handleProtocolChange('ssh')}
              className={`flex items-center justify-center gap-2 py-2.5 px-2.5 rounded-md text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                protocol === 'ssh'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Terminal className="w-4 h-4 shrink-0" />
              <span>SSH / SFTP</span>
            </button>
            <button
              type="button"
              onClick={() => handleProtocolChange('ftp')}
              className={`flex items-center justify-center gap-2 py-2.5 px-2.5 rounded-md text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                protocol === 'ftp'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FolderSync className="w-4 h-4 shrink-0" />
              <span>FTP / FTPS</span>
            </button>
          </div>

          {/* Sunucu & Port */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-3">
              <label
                htmlFor="qc-host"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Sunucu IP Adresi veya Alan Adı
              </label>
              <input
                id="qc-host"
                type="text"
                autoFocus
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder={protocol === 'rdp' ? 'Örn: 192.168.1.50' : 'Örn: sunucu.ornek.com'}
                className="w-full h-11 px-3.5 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="qc-port"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Port
              </label>
              <input
                id="qc-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full h-11 px-3.5 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Kullanıcı & Parola */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="qc-user"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Kullanıcı Adı
              </label>
              <input
                id="qc-user"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  protocol === 'rdp'
                    ? 'Administrator'
                    : protocol === 'ftp'
                      ? 'ftpuser'
                      : 'root'
                }
                className="w-full h-11 px-3.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="qc-pass"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {protocol === 'ssh' && authMethod === 'privateKey'
                  ? 'Anahtar Parolası (İsteğe bağlı)'
                  : 'Parola'}
              </label>
              <div className="relative">
                <input
                  id="qc-pass"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-11 pl-3.5 pr-10 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Protokole özel sade ek alanlar */}
          {protocol === 'rdp' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Etki Alanı / Domain (İsteğe bağlı)
                </label>
                <input
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="Örn: SIRKET"
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Klavye Düzeni
                </label>
                <select
                  value={keyboardLayout}
                  onChange={(e) => setKeyboardLayout(e.target.value as TurkishKeyboardLayout)}
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {TURKISH_KEYBOARD_LAYOUTS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label} ({l.rdpHex})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : protocol === 'ftp' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                FTP Şifreleme Modu
              </label>
              <select
                value={ftpSecure}
                onChange={(e) => {
                  const next = e.target.value as FtpsMode;
                  setFtpSecure(next);
                  if (next === 'implicit' && port === '21') setPort('990');
                  if (next !== 'implicit' && port === '990') setPort('21');
                }}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="none">Standart FTP (Port 21)</option>
                <option value="explicit">Explicit FTPS (TLS - Port 21)</option>
                <option value="implicit">Implicit FTPS (TLS - Port 990)</option>
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-4 text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">
                  Kimlik doğrulama:
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={authMethod === 'password'}
                    onChange={() => setAuthMethod('password')}
                    className="accent-blue-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">Parola</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={authMethod === 'privateKey'}
                    onChange={() => setAuthMethod('privateKey')}
                    className="accent-blue-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">SSH Anahtarı (PEM)</span>
                </label>
              </div>

              {authMethod === 'privateKey' && (
                <textarea
                  rows={3}
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              )}
            </div>
          )}

          {/* İsteğe bağlı kaydetme seçeneği */}
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={saveToVault}
              onChange={(e) => setSaveToVault(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span>İsteğe bağlı olarak şifreli kayıtlı bağlantılarıma da ekle</span>
          </label>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {checkResult && (
            <div
              className={`flex items-start gap-2 p-3 rounded-lg border text-xs ${
                checkResult.reachable
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200'
              }`}
            >
              {checkResult.reachable ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{checkResult.message}</span>
            </div>
          )}

          {/* Eylem Düğmeleri */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              className="flex-1 min-w-[160px] h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>
                {protocol === 'rdp'
                  ? 'Uygulama İçinde RDP Bağlan'
                  : protocol === 'ftp'
                    ? 'Uygulama İçinde FTP Bağlan'
                    : 'Uygulama İçinde SSH Bağlan'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handlePortCheck()}
              disabled={checking}
              className="h-11 px-4 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{checking ? 'Test ediliyor...' : 'Port Testi'}</span>
            </button>
          </div>
        </form>

        {/* Kayıtlı bağlantı varsa altta hızlı açma satırı */}
        {recentConnections.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Kayıtlı Bağlantılardan Hızlı Aç
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recentConnections.slice(0, 6).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenSaved(item)}
                  className="flex items-center gap-3 p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 text-left transition-colors cursor-pointer"
                >
                  {item.protocol === 'ssh' ? (
                    <Terminal className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : item.protocol === 'ftp' ? (
                    <FolderSync className="w-4 h-4 text-amber-500 shrink-0" />
                  ) : (
                    <Monitor className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                      {item.protocol.toUpperCase()} · {item.host}:{item.port}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
