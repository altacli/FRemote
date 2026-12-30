import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Lock,
  Monitor,
  Play,
  Plus,
  Search,
  Settings,
  Terminal,
  TerminalSquare,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ConnectionProfile,
  ProtocolType,
  TurkishKeyboardLayout,
} from '../types/connection';
import { compareTurkish, matchesTurkishSearch } from '../utils/turkish';
import {
  DEFAULT_ROOT_GROUP,
  getConnectionsInFolder,
  isInFolderSubtree,
  normalizeFolderPath,
} from '../utils/folderTree';
import { downloadRdpFile } from '../utils/rdpGenerator';

interface ConnectionsHomeViewProps {
  connections: ConnectionProfile[];
  folders: string[];
  selectedFolder: string | null;
  defaultKeyboardLayout: TurkishKeyboardLayout;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenConnection: (profile: ConnectionProfile) => void;
  onOpenSftp?: (profile: ConnectionProfile) => void;
  onOpenFolderAll: (folderPath: string) => void;
  onQuickConnect: (profile: ConnectionProfile, saveToVault: boolean) => void;
  onNewConnection: (defaultGroup?: string, protocol?: ProtocolType) => void;
  onNewFolder: (parentPath?: string) => void;
  onDuplicateConnection: (profile: ConnectionProfile) => void;
  onEditConnection: (profile: ConnectionProfile) => void;
  onDeleteConnection: (profile: ConnectionProfile) => void;
  onImportMRemoteXml: () => void;
  onImportMobaXterm: () => void;
  onOpenVaultSettings: () => void;
  onLockVault: () => void;
}

export function ConnectionsHomeView({
  connections,
  folders,
  selectedFolder,
  defaultKeyboardLayout,
  onSelectFolder,
  onOpenConnection,
  onOpenSftp,
  onOpenFolderAll,
  onQuickConnect,
  onNewConnection,
  onNewFolder,
  onDuplicateConnection,
  onEditConnection,
  onDeleteConnection,
  onImportMRemoteXml,
  onImportMobaXterm,
  onOpenVaultSettings,
  onLockVault,
}: ConnectionsHomeViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'all' | ProtocolType>('all');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clipboardTimer, setClipboardTimer] = useState(0);

  // mRemoteNG / MobaXterm tarzı tek satırlık hızlı bağlantı çubuğu (ikincil araç)
  const [qcOpen, setQcOpen] = useState(false);
  const [qcProtocol, setQcProtocol] = useState<ProtocolType>('rdp');
  const [qcHost, setQcHost] = useState('');
  const [qcPort, setQcPort] = useState('3389');
  const [qcUser, setQcUser] = useState('');
  const [qcPass, setQcPass] = useState('');
  const [qcSave, setQcSave] = useState(false);
  const [qcError, setQcError] = useState<string | null>(null);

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

  const counts = useMemo(() => {
    let rdp = 0;
    let ssh = 0;
    let ftp = 0;
    for (const c of connections) {
      if (c.protocol === 'rdp') rdp += 1;
      else if (c.protocol === 'ftp') ftp += 1;
      else ssh += 1;
    }
    return { total: connections.length, folders: folders.length, rdp, ssh, ftp };
  }, [connections, folders]);

  const directChildFolders = useMemo(() => {
    const base = selectedFolder ? normalizeFolderPath(selectedFolder) : '';
    const prefix = base ? `${base}/` : '';
    return folders
      .filter((f) => {
        if (!base) return !f.includes('/');
        if (!f.startsWith(prefix)) return false;
        const rest = f.slice(prefix.length);
        return Boolean(rest) && !rest.includes('/');
      })
      .sort(compareTurkish);
  }, [folders, selectedFolder]);

  const filteredConnections = useMemo(() => {
    return connections
      .filter((c) => {
        if (selectedFolder && !isInFolderSubtree(c.group || DEFAULT_ROOT_GROUP, selectedFolder)) {
          return false;
        }
        if (protocolFilter !== 'all' && c.protocol !== protocolFilter) return false;
        if (!searchQuery.trim()) return true;
        return (
          matchesTurkishSearch(c.name, searchQuery) ||
          matchesTurkishSearch(c.host, searchQuery) ||
          matchesTurkishSearch(c.group, searchQuery) ||
          matchesTurkishSearch(c.username, searchQuery) ||
          c.tags.some((t) => matchesTurkishSearch(t, searchQuery))
        );
      })
      .sort((a, b) => compareTurkish(a.name, b.name));
  }, [connections, selectedFolder, protocolFilter, searchQuery]);

  const breadcrumbs = useMemo(() => {
    if (!selectedFolder) return [];
    const parts = normalizeFolderPath(selectedFolder).split('/').filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [selectedFolder]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyPassword = async (id: string, value: string) => {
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

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQcError(null);
    const trimmedHost = qcHost.trim();
    const trimmedUser = qcUser.trim();
    const parsedPort = Number(qcPort);

    if (!trimmedHost || !trimmedUser) {
      setQcError('Sunucu adresi ve kullanıcı adı zorunludur.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setQcError('Port 1–65535 arasında olmalıdır.');
      return;
    }

    const now = new Date().toISOString();
    const profile: ConnectionProfile = {
      id: `live-${crypto.randomUUID()}`,
      name: `${trimmedUser}@${trimmedHost}`,
      protocol: qcProtocol,
      group: selectedFolder || DEFAULT_ROOT_GROUP,
      host: trimmedHost,
      port: parsedPort,
      username: trimmedUser,
      password: qcPass,
      tags: [],
      createdAt: now,
      updatedAt: now,
      ssh:
        qcProtocol === 'ssh'
          ? {
              authMethod: 'password',
              keepAliveSeconds: 30,
              fontSize: 13,
              locale: 'tr_TR.UTF-8',
            }
          : undefined,
      rdp:
        qcProtocol === 'rdp'
          ? {
              keyboardLayout: defaultKeyboardLayout,
              resolution: 'fullscreen',
              colorDepth: 32,
              redirectClipboard: true,
              redirectDrives: false,
              redirectAudio: false,
              hiDpiScaling: true,
            }
          : undefined,
      ftp:
        qcProtocol === 'ftp'
          ? {
              secure: 'none',
              rejectUnauthorized: false,
              initialPath: '/',
            }
          : undefined,
    };

    onQuickConnect(profile, qcSave);
    setQcPass('');
  };

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Başlık ve eylemler */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {selectedFolder ? selectedFolder.replace(/\//g, ' / ') : 'Password Manager & Bağlantılar'}
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {counts.total} bağlantı
              <span aria-hidden="true"> · </span>
              {counts.folders} klasör
              <span aria-hidden="true"> · </span>
              {counts.rdp} RDP
              <span aria-hidden="true"> · </span>
              {counts.ssh} SSH
              <span aria-hidden="true"> · </span>
              {counts.ftp} FTP
              {clipboardTimer > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="text-blue-600 dark:text-blue-400">
                    Pano {clipboardTimer} sn sonra temizlenecek
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNewConnection(selectedFolder || undefined)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Yeni Bağlantı</span>
            </button>
            <button
              type="button"
              onClick={() => onNewFolder(selectedFolder || undefined)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Yeni Klasör</span>
            </button>
            <button
              type="button"
              onClick={() => setQcOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                qcOpen
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Hızlı Giriş</span>
            </button>
            <button
              type="button"
              onClick={onImportMRemoteXml}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>mRemote XML</span>
            </button>
            <button
              type="button"
              onClick={onImportMobaXterm}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <TerminalSquare className="w-3.5 h-3.5" />
              <span>MobaXterm</span>
            </button>
            <button
              type="button"
              onClick={onOpenVaultSettings}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Password Manager</span>
            </button>
            <button
              type="button"
              onClick={onLockVault}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kilitle</span>
            </button>
          </div>
        </div>

        {/* mRemoteNG / MobaXterm tek satırlık hızlı bağlan çubuğu (isteğe bağlı açılır) */}
        {qcOpen && (
          <form
            onSubmit={handleQuickSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={qcProtocol}
                onChange={(e) => {
                  const next = e.target.value as ProtocolType;
                  setQcProtocol(next);
                  if (next === 'ssh' && (qcPort === '3389' || qcPort === '21')) setQcPort('22');
                  if (next === 'rdp' && (qcPort === '22' || qcPort === '21')) setQcPort('3389');
                  if (next === 'ftp' && (qcPort === '22' || qcPort === '3389')) setQcPort('21');
                }}
                aria-label="Protokol"
                className="h-9 px-2.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="rdp">RDP</option>
                <option value="ssh">SSH</option>
                <option value="ftp">FTP</option>
              </select>
              <input
                type="text"
                value={qcHost}
                onChange={(e) => setQcHost(e.target.value)}
                placeholder="Sunucu IP / alan adı"
                className="flex-1 min-w-[160px] h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <input
                type="number"
                min={1}
                max={65535}
                value={qcPort}
                onChange={(e) => setQcPort(e.target.value)}
                aria-label="Port"
                className="w-20 h-9 px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <input
                type="text"
                value={qcUser}
                onChange={(e) => setQcUser(e.target.value)}
                placeholder="Kullanıcı adı"
                className="w-36 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <input
                type="password"
                value={qcPass}
                onChange={(e) => setQcPass(e.target.value)}
                placeholder="Parola"
                className="w-36 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Bağlan</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={qcSave}
                  onChange={(e) => setQcSave(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  Bu bağlantıyı Password Manager&apos;a kaydet ({selectedFolder ? selectedFolder.replace(/\//g, ' / ') : DEFAULT_ROOT_GROUP})
                </span>
              </label>
              {qcError && <span className="text-red-600 dark:text-red-400">{qcError}</span>}
            </div>
          </form>
        )}

        {/* Klasör yolu (breadcrumb) */}
        {selectedFolder && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <nav className="flex items-center gap-1 text-slate-600 dark:text-slate-400">
              <button
                type="button"
                onClick={() => onSelectFolder(null)}
                className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                Tüm Klasörler
              </button>
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.path}>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => onSelectFolder(crumb.path)}
                    className={`cursor-pointer ${
                      idx === breadcrumbs.length - 1
                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                        : 'hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              ))}
            </nav>

            {filteredConnections.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenFolderAll(selectedFolder)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>Bu klasördeki tüm bağlantıları aç</span>
              </button>
            )}
          </div>
        )}

        {/* Alt klasör kartları */}
        {directChildFolders.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {directChildFolders.map((folderPath) => {
              const name = folderPath.split('/').pop() || folderPath;
              const items = getConnectionsInFolder(folderPath, connections);
              const rdpCount = items.filter((c) => c.protocol === 'rdp').length;
              const sshCount = items.filter((c) => c.protocol === 'ssh').length;
              const ftpCount = items.filter((c) => c.protocol === 'ftp').length;
              return (
                <div
                  key={folderPath}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-start justify-between gap-2 hover:border-blue-400 dark:hover:border-blue-600 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectFolder(folderPath)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <Folder className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="truncate">{name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {items.length} kayıt
                      {items.length > 0 && (
                        <>
                          <span aria-hidden="true"> · </span>
                          {rdpCount} RDP
                          <span aria-hidden="true"> · </span>
                          {sshCount} SSH
                          {ftpCount > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              {ftpCount} FTP
                            </>
                          )}
                        </>
                      )}
                    </p>
                  </button>
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenFolderAll(folderPath)}
                      title="Klasördeki tümüne bağlan"
                      aria-label={`${name} klasöründeki tüm bağlantıları aç`}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Bağlantı tablosu */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Bağlantı, IP, klasör veya kullanıcı ara..."
                className="w-full h-9 pl-9 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              {[
                { id: 'all', label: 'Tümü' },
                { id: 'rdp', label: 'RDP' },
                { id: 'ssh', label: 'SSH' },
                { id: 'ftp', label: 'FTP' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProtocolFilter(opt.id as 'all' | ProtocolType)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    protocolFilter === opt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredConnections.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center">
                <Folder className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {connections.length === 0
                    ? 'Password Manager hazır'
                    : 'Bu görünümde bağlantı bulunamadı'}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  {connections.length === 0
                    ? 'Sunucularınızı klasörler ve alt gruplar altında düzenleyip tek tıkla RDP, SSH/SFTP ve FTP sekmelerinde açabilirsiniz.'
                    : 'Arama filtresini temizleyebilir veya bu klasöre yeni bir bağlantı ekleyebilirsiniz.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onNewConnection(selectedFolder || undefined, 'rdp')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>RDP Bağlantısı Ekle</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNewConnection(selectedFolder || undefined, 'ssh')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>SSH Bağlantısı Ekle</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNewConnection(selectedFolder || undefined, 'ftp')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <FolderSync className="w-3.5 h-3.5" />
                  <span>FTP Bağlantısı Ekle</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNewFolder(selectedFolder || undefined)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Klasör Oluştur</span>
                </button>
                <button
                  type="button"
                  onClick={onImportMRemoteXml}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>mRemoteNG XML Geri Yükle</span>
                </button>
                <button
                  type="button"
                  onClick={onImportMobaXterm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <TerminalSquare className="w-3.5 h-3.5" />
                  <span>MobaXterm Geri Yükle</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Bağlantı</th>
                    <th className="py-2.5 px-4 font-medium">Klasör</th>
                    <th className="py-2.5 px-4 font-medium">Protokol & Adres</th>
                    <th className="py-2.5 px-4 font-medium">Kullanıcı</th>
                    <th className="py-2.5 px-4 font-medium">Parola</th>
                    <th className="py-2.5 px-4 font-medium text-right">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredConnections.map((conn) => {
                    const revealed = revealedIds.has(conn.id);
                    const hasPass = Boolean(conn.password);
                    return (
                      <tr
                        key={conn.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onOpenConnection(conn)}
                            className="flex items-center gap-2.5 text-left group cursor-pointer"
                          >
                            {conn.protocol === 'ssh' ? (
                              <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : conn.protocol === 'ftp' ? (
                              <FolderSync className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : (
                              <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                            )}
                            <span className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                              {conn.name}
                            </span>
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                          <button
                            type="button"
                            onClick={() => onSelectFolder(normalizeFolderPath(conn.group || DEFAULT_ROOT_GROUP))}
                            className="hover:underline cursor-pointer"
                          >
                            {(conn.group || DEFAULT_ROOT_GROUP).replace(/\//g, ' / ')}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {conn.protocol.toUpperCase()} · {conn.host}:{conn.port}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-200">
                          {conn.rdp?.domain ? `${conn.rdp.domain}\\` : ''}
                          {conn.username}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-200">
                          {hasPass ? (
                            <div className="inline-flex items-center gap-1">
                              <span className={revealed ? 'select-all' : ''}>
                                {revealed ? conn.password : '••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleReveal(conn.id)}
                                aria-label={revealed ? 'Parolayı gizle' : 'Parolayı göster'}
                                className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                {revealed ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCopyPassword(conn.id, conn.password)}
                                aria-label="Parolayı kopyala"
                                className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              >
                                {copiedId === conn.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="font-sans text-slate-400">Yok</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenConnection(conn)}
                              title="Sekmede Bağlan"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap"
                            >
                              <Play className="w-3 h-3" />
                              <span>Bağlan</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateConnection(conn)}
                              title="Bağlantıyı Çoğalt"
                              aria-label={`${conn.name} çoğalt`}
                              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                            >
                              <CopyPlus className="w-3.5 h-3.5" />
                            </button>
                            {conn.protocol === 'ssh' && onOpenSftp && (
                              <button
                                type="button"
                                onClick={() => onOpenSftp(conn)}
                                title="SFTP Dosya Yöneticisi ile Aç"
                                aria-label={`${conn.name} SFTP aç`}
                                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {conn.protocol === 'rdp' && (
                              <button
                                type="button"
                                onClick={() => downloadRdpFile(conn)}
                                title=".rdp dosyası indir"
                                aria-label={`${conn.name} rdp indir`}
                                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEditConnection(conn)}
                              title="Düzenle"
                              aria-label={`${conn.name} düzenle`}
                              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteConnection(conn)}
                              title="Sil"
                              aria-label={`${conn.name} sil`}
                              className="p-1.5 rounded-md text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
