import React, { useState } from 'react';
import { Eye, EyeOff, FolderSync, RefreshCw, X, Monitor, Terminal } from 'lucide-react';
import type {
  AuthMethod,
  ConnectionProfile,
  FtpsMode,
  ProtocolType,
  TurkishKeyboardLayout,
} from '../types/connection';
import { generateStrongPassword } from '../utils/cryptoVault';
import { TURKISH_KEYBOARD_LAYOUTS } from '../utils/turkish';

interface ConnectionModalProps {
  initialProfile?: ConnectionProfile | null;
  defaultGroup?: string;
  defaultProtocol?: ProtocolType;
  existingGroups: string[];
  defaultKeyboardLayout: TurkishKeyboardLayout;
  onSave: (profile: ConnectionProfile) => void;
  onClose: () => void;
}

export function ConnectionModal({
  initialProfile,
  defaultGroup,
  defaultProtocol,
  existingGroups,
  defaultKeyboardLayout,
  onSave,
  onClose,
}: ConnectionModalProps) {
  const isEditing = Boolean(initialProfile);

  const [protocol, setProtocol] = useState<ProtocolType>(
    initialProfile?.protocol ?? defaultProtocol ?? 'rdp'
  );
  const [name, setName] = useState(initialProfile?.name ?? '');
  const [group, setGroup] = useState(
    initialProfile?.group ?? defaultGroup ?? (existingGroups[0] || 'Genel')
  );
  const [host, setHost] = useState(initialProfile?.host ?? '');
  const [port, setPort] = useState<string>(() => {
    if (initialProfile?.port) return String(initialProfile.port);
    const p = initialProfile?.protocol ?? defaultProtocol ?? 'rdp';
    return p === 'ssh' ? '22' : p === 'ftp' ? '21' : '3389';
  });
  const [username, setUsername] = useState(initialProfile?.username ?? '');
  const [password, setPassword] = useState(initialProfile?.password ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [description, setDescription] = useState(initialProfile?.description ?? '');
  const [tagsInput, setTagsInput] = useState((initialProfile?.tags ?? []).join(', '));

  // SSH alanları
  const [authMethod, setAuthMethod] = useState<AuthMethod>(
    initialProfile?.ssh?.authMethod ?? 'password'
  );
  const [privateKey, setPrivateKey] = useState(initialProfile?.ssh?.privateKey ?? '');
  const [startupCommand, setStartupCommand] = useState(initialProfile?.ssh?.startupCommand ?? '');
  const [fontSize, setFontSize] = useState(String(initialProfile?.ssh?.fontSize ?? 13));

  // RDP alanları
  const [domain, setDomain] = useState(initialProfile?.rdp?.domain ?? '');
  const [keyboardLayout, setKeyboardLayout] = useState<TurkishKeyboardLayout>(
    initialProfile?.rdp?.keyboardLayout ?? defaultKeyboardLayout
  );
  const [resolution, setResolution] = useState<
    'fullscreen' | '1920x1080' | '1600x900' | '1366x768' | '1280x720'
  >(initialProfile?.rdp?.resolution ?? 'fullscreen');
  const [redirectClipboard, setRedirectClipboard] = useState(
    initialProfile?.rdp?.redirectClipboard !== false
  );
  const [redirectDrives, setRedirectDrives] = useState(Boolean(initialProfile?.rdp?.redirectDrives));
  const [redirectAudio, setRedirectAudio] = useState(Boolean(initialProfile?.rdp?.redirectAudio));
  const [hiDpiScaling, setHiDpiScaling] = useState(initialProfile?.rdp?.hiDpiScaling !== false);
  const [gatewayUrl, setGatewayUrl] = useState(initialProfile?.rdp?.gatewayUrl ?? '');

  // FTP / FTPS alanları
  const [ftpSecure, setFtpSecure] = useState<FtpsMode>(initialProfile?.ftp?.secure ?? 'none');
  const [ftpRejectUnauthorized, setFtpRejectUnauthorized] = useState<boolean>(
    Boolean(initialProfile?.ftp?.rejectUnauthorized)
  );
  const [ftpInitialPath, setFtpInitialPath] = useState<string>(
    initialProfile?.ftp?.initialPath ?? '/'
  );

  const [error, setError] = useState<string | null>(null);

  const handleProtocolSwitch = (next: ProtocolType) => {
    setProtocol(next);
    if (!isEditing) {
      if (next === 'ssh' && (port === '3389' || port === '21' || port === '990')) setPort('22');
      if (next === 'rdp' && (port === '22' || port === '21' || port === '990')) setPort('3389');
      if (next === 'ftp' && (port === '22' || port === '3389')) {
        setPort(ftpSecure === 'implicit' ? '990' : '21');
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedHost = host.trim();
    const parsedPort = Number(port);

    if (!trimmedName) {
      setError('Lütfen bağlantı için açıklayıcı bir ad girin.');
      return;
    }
    if (!trimmedHost) {
      setError('Lütfen sunucu IP adresi veya alan adı girin.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError('Port numarası 1 ile 65535 arasında olmalıdır.');
      return;
    }
    if (!username.trim()) {
      setError('Lütfen kullanıcı adı girin.');
      return;
    }

    const now = new Date().toISOString();
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const profile: ConnectionProfile = {
      id: initialProfile?.id ?? crypto.randomUUID(),
      name: trimmedName,
      protocol,
      group: group.trim() || 'Genel',
      host: trimmedHost,
      port: parsedPort,
      username: username.trim(),
      password,
      description: description.trim(),
      tags,
      createdAt: initialProfile?.createdAt ?? now,
      updatedAt: now,
      lastConnectedAt: initialProfile?.lastConnectedAt,
      ssh:
        protocol === 'ssh'
          ? {
              authMethod,
              privateKey: authMethod === 'privateKey' ? privateKey.trim() : '',
              startupCommand: startupCommand.trim(),
              keepAliveSeconds: 30,
              fontSize: Math.min(Math.max(Number(fontSize) || 13, 11), 22),
              locale: 'tr_TR.UTF-8',
            }
          : initialProfile?.ssh,
      rdp:
        protocol === 'rdp'
          ? {
              domain: domain.trim(),
              keyboardLayout,
              resolution,
              colorDepth: 32,
              redirectClipboard,
              redirectDrives,
              redirectAudio,
              hiDpiScaling,
              gatewayUrl: gatewayUrl.trim(),
            }
          : initialProfile?.rdp,
      ftp:
        protocol === 'ftp'
          ? {
              secure: ftpSecure,
              rejectUnauthorized: ftpRejectUnauthorized,
              initialPath: ftpInitialPath.trim() || '/',
            }
          : initialProfile?.ftp,
    };

    onSave(profile);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Başlık */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {isEditing ? 'Bağlantıyı Düzenle' : 'Yeni Bağlantı Ekle'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Tüm parolalar ve anahtarlar şifreli kasanızda AES-256-GCM ile saklanır.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form gövdesi */}
        <form onSubmit={handleSubmit} className="overflow-y-auto thin-scroll p-6 space-y-5">
          {/* Protokol seçici */}
          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Bağlantı Protokolü
            </span>
            <div className="grid grid-cols-3 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => handleProtocolSwitch('rdp')}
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
                onClick={() => handleProtocolSwitch('ssh')}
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
                onClick={() => handleProtocolSwitch('ftp')}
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
          </div>

          {/* Temel bilgiler */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Bağlantı Adı
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn: İstanbul Uygulama Sunucusu"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Klasör / Grup
              </label>
              <input
                type="text"
                list="group-suggestions"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                placeholder="Örn: Üretim Sunucuları"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <datalist id="group-suggestions">
                {existingGroups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Sunucu Adresi (IP veya Alan Adı)
              </label>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="192.168.1.50 veya sunucu.ornek.com"
                className="w-full h-10 px-3 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Kimlik bilgileri */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Kullanıcı Adı
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  protocol === 'ssh'
                    ? 'root veya yonetici'
                    : protocol === 'ftp'
                      ? 'ftpuser veya anonymous'
                      : 'Administrator'
                }
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {protocol === 'ssh' && authMethod === 'privateKey'
                    ? 'Anahtar Parolası (İsteğe bağlı)'
                    : 'Parola'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPassword(generateStrongPassword(20));
                    setShowPassword(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Güçlü Üret</span>
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Şifreli kasada saklanacak parola"
                  className="w-full h-10 pl-3 pr-9 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* SSH Özel Ayarları */}
          {protocol === 'ssh' && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                SSH Oturum Ayarları
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Kimlik Doğrulama Yöntemi
                  </label>
                  <select
                    value={authMethod}
                    onChange={(e) => setAuthMethod(e.target.value as AuthMethod)}
                    className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="password">Parola ile</option>
                    <option value="privateKey">Özel SSH Anahtarı (PEM / OpenSSH)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Terminal Yazı Boyutu (px)
                  </label>
                  <input
                    type="number"
                    min={11}
                    max={22}
                    value={fontSize}
                    onChange={(e) => setFontSize(e.target.value)}
                    className="w-full h-10 px-3 text-sm tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {authMethod === 'privateKey' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Özel Anahtar İçeriği
                  </label>
                  <textarea
                    rows={4}
                    value={privateKey}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Bağlantı Sonrası Başlangıç Komutu (İsteğe bağlı)
                </label>
                <input
                  type="text"
                  value={startupCommand}
                  onChange={(e) => setStartupCommand(e.target.value)}
                  placeholder="Örn: export LANG=tr_TR.UTF-8 && cd /var/www"
                  className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          )}

          {/* RDP Özel Ayarları */}
          {protocol === 'rdp' && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                RDP Görüntü ve Klavye Ayarları
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Etki Alanı (Domain)
                  </label>
                  <input
                    type="text"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="Örn: SIRKET"
                    className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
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
                    {TURKISH_KEYBOARD_LAYOUTS.map((layout) => (
                      <option key={layout.id} value={layout.id}>
                        {layout.label} ({layout.rdpHex})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Ekran Çözünürlüğü
                  </label>
                  <select
                    value={resolution}
                    onChange={(e) =>
                      setResolution(
                        e.target.value as
                          | 'fullscreen'
                          | '1920x1080'
                          | '1600x900'
                          | '1366x768'
                          | '1280x720'
                      )
                    }
                    className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="fullscreen">Tam Ekran</option>
                    <option value="1920x1080">1920 × 1080</option>
                    <option value="1600x900">1600 × 900</option>
                    <option value="1366x768">1366 × 768</option>
                    <option value="1280x720">1280 × 720</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={redirectClipboard}
                    onChange={(e) => setRedirectClipboard(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Pano Paylaşımı</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hiDpiScaling}
                    onChange={(e) => setHiDpiScaling(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Dinamik Ölçekleme</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={redirectAudio}
                    onChange={(e) => setRedirectAudio(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Ses Aktarımı</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={redirectDrives}
                    onChange={(e) => setRedirectDrives(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Disk Yönlendirme</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Özel Apache Guacamole Ağ Geçidi Adresi (İsteğe bağlı)
                </label>
                <input
                  type="url"
                  value={gatewayUrl}
                  onChange={(e) => setGatewayUrl(e.target.value)}
                  placeholder="https://rdp-gecidi.sirketiniz.com/guacamole/"
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          )}

          {/* FTP / FTPS Özel Ayarları */}
          {protocol === 'ftp' && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                FTP / FTPS Bağlantı Ayarları
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Şifreleme Modu
                  </label>
                  <select
                    value={ftpSecure}
                    onChange={(e) => {
                      const next = e.target.value as FtpsMode;
                      setFtpSecure(next);
                      if (!isEditing) {
                        if (next === 'implicit' && port === '21') setPort('990');
                        if (next !== 'implicit' && port === '990') setPort('21');
                      }
                    }}
                    className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="none">Standart FTP (Port 21)</option>
                    <option value="explicit">Explicit FTPS (TLS - Port 21)</option>
                    <option value="implicit">Implicit FTPS (TLS - Port 990)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Başlangıç Dizini
                  </label>
                  <input
                    type="text"
                    value={ftpInitialPath}
                    onChange={(e) => setFtpInitialPath(e.target.value)}
                    placeholder="/"
                    className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {ftpSecure !== 'none' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ftpRejectUnauthorized}
                    onChange={(e) => setFtpRejectUnauthorized(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>TLS sertifikasını doğrula (özel/self-signed sertifikalarda kapalı bırakın)</span>
                </label>
              )}
            </div>
          )}

          {/* Not ve etiketler */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Açıklama / Not
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Kısa açıklama"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Etiketler (virgülle ayırın)
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="istanbul, linux, üretim"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          {/* Alt aksiyon çubuğu */}
          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
            >
              {isEditing ? 'Değişiklikleri Kaydet' : 'Bağlantıyı Kaydet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
