import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUp,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  File as FileIcon,
  Folder,
  FolderPlus,
  Home,
  Link2,
  PlugZap,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import { formatBytesTr } from '../utils/rdpClipboard';
import { compareTurkish, matchesTurkishSearch } from '../utils/turkish';

export interface FtpEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file' | 'symlink' | 'other';
  size: number;
  mtime: number;
  rawModifiedAt?: string;
  permissions: string;
}

interface FtpSessionViewProps {
  profile: ConnectionProfile;
  isActiveTab: boolean;
  autoConnect?: boolean;
  isSaved?: boolean;
  reconnectSignal?: number;
  onSaveProfile?: (profile: ConnectionProfile) => void;
  onEdit: (profile: ConnectionProfile) => void;
  onMarkConnected: (profileId: string) => void;
}

type ConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';
type SortField = 'name' | 'size' | 'mtime';

function getParentPath(remotePath: string): string {
  const cleaned = remotePath.trim() || '/';
  if (cleaned === '/') return '/';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length <= 1) return '/';
  return `/${parts.slice(0, -1).join('/')}`;
}

function formatMtime(unixSeconds: number, rawModifiedAt?: string): string {
  if (unixSeconds && Number.isFinite(unixSeconds)) {
    try {
      return new Date(unixSeconds * 1000).toLocaleString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return rawModifiedAt || '—';
    }
  }
  return rawModifiedAt || '—';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

function triggerBase64Download(fileName: string, base64: string): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FtpSessionView({
  profile,
  isActiveTab: _isActiveTab,
  autoConnect = true,
  isSaved = true,
  reconnectSignal = 0,
  onSaveProfile,
  onEdit,
  onMarkConnected,
}: FtpSessionViewProps) {
  const wsRef = useRef<WebSocket | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const autoConnectedRef = useRef(false);
  const currentPathRef = useRef<string>(profile.ftp?.initialPath || '/');

  const [state, setState] = useState<ConnectionState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Bağlanmaya hazır.');
  const [currentPath, setCurrentPath] = useState<string>(profile.ftp?.initialPath || '/');
  const [entries, setEntries] = useState<FtpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [testingPort, setTestingPort] = useState(false);

  const [pathDraft, setPathDraft] = useState(profile.ftp?.initialPath || '/');
  const [editingPath, setEditingPath] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const secureMode = profile.ftp?.secure ?? 'none';

  useEffect(() => {
    currentPathRef.current = currentPath || '/';
  }, [currentPath]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const flashFeedback = useCallback((kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 4000);
  }, []);

  const navigate = useCallback(
    (targetPath: string) => {
      setLoading(true);
      setError(null);
      if (!sendWs({ type: 'ftp_list', path: targetPath || '/' })) {
        setLoading(false);
        setError('Aktif FTP bağlantısı bulunmuyor.');
      }
    },
    [sendWs]
  );

  const disconnect = useCallback(() => {
    const ws = wsRef.current;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'disconnect' }));
        }
        ws.close();
      } catch {
        // yok say
      }
      wsRef.current = null;
    }
    setState('disconnected');
    setLoading(false);
    setStatusMessage('FTP bağlantısı kesildi.');
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // yok say
      }
      wsRef.current = null;
    }

    setState('connecting');
    setError(null);
    setFeedback(null);
    setLoading(true);
    setStatusMessage(`${profile.host}:${profile.port} adresine bağlanılıyor...`);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/ftp`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'connect',
          host: profile.host,
          port: profile.port,
          username: profile.username || 'anonymous',
          password: profile.password || '',
          secure: profile.ftp?.secure ?? 'none',
          rejectUnauthorized: Boolean(profile.ftp?.rejectUnauthorized),
          initialPath: profile.ftp?.initialPath || '/',
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          status?: ConnectionState;
          message?: string;
          ok?: boolean;
          path?: string;
          parentPath?: string;
          entries?: FtpEntry[];
          fileName?: string;
          base64?: string;
        };

        if (msg.type === 'status') {
          if (msg.status) setState(msg.status);
          if (msg.message) setStatusMessage(msg.message);
          if (msg.path) {
            setCurrentPath(msg.path);
            setPathDraft(msg.path);
          }
          if (msg.status === 'connected') {
            onMarkConnected(profile.id);
          } else if (msg.status === 'disconnected') {
            setLoading(false);
          }
          return;
        }

        if (msg.type === 'error') {
          setState('error');
          setLoading(false);
          const text = msg.message || 'FTP bağlantısı kurulamadı.';
          setStatusMessage(text);
          setError(text);
          return;
        }

        if (msg.type === 'ftp_list_result') {
          setLoading(false);
          if (msg.ok) {
            const nextPath = msg.path || '/';
            setCurrentPath(nextPath);
            setPathDraft(nextPath);
            setEntries(Array.isArray(msg.entries) ? msg.entries : []);
            setError(null);
          } else {
            setError(msg.message || 'Dizin listelenemedi.');
          }
          return;
        }

        if (msg.type === 'ftp_op_result') {
          if (msg.ok) {
            flashFeedback('ok', msg.message || 'İşlem tamamlandı.');
            navigate(msg.parentPath || currentPathRef.current || '/');
          } else {
            flashFeedback('err', msg.message || 'İşlem başarısız.');
            setError(msg.message || 'İşlem başarısız.');
          }
          return;
        }

        if (msg.type === 'ftp_upload_result') {
          setUploadingCount((c) => Math.max(0, c - 1));
          if (msg.ok) {
            flashFeedback('ok', msg.message || 'Dosya yüklendi.');
            navigate(currentPathRef.current || '/');
          } else {
            flashFeedback('err', msg.message || 'Dosya yüklenemedi.');
          }
          return;
        }

        if (msg.type === 'ftp_download_result') {
          if (msg.ok && msg.fileName && msg.base64) {
            triggerBase64Download(msg.fileName, msg.base64);
            flashFeedback('ok', `${msg.fileName} indirildi.`);
          } else {
            flashFeedback('err', msg.message || 'Dosya indirilemedi.');
          }
        }
      } catch {
        // geçersiz JSON yok say
      }
    };

    ws.onerror = () => {
      setState('error');
      setLoading(false);
      setError('FTP WebSocket köprüsüne bağlanılamadı.');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
        setLoading(false);
        setState((prev) => (prev === 'error' ? prev : 'disconnected'));
      }
    };
  }, [profile, onMarkConnected, flashFeedback, navigate]);

  const lastReconnectSignalRef = useRef(reconnectSignal);
  useEffect(() => {
    if (reconnectSignal !== lastReconnectSignalRef.current) {
      lastReconnectSignalRef.current = reconnectSignal;
      if (reconnectSignal > 0) {
        connect();
      }
    }
  }, [reconnectSignal, connect]);

  useEffect(() => {
    if (autoConnect && !autoConnectedRef.current) {
      autoConnectedRef.current = true;
      connect();
    }
    return () => {
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // yok say
        }
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUploadFiles = async (files: FileList | File[], targetDir: string) => {
    const list = Array.from(files);
    if (list.length === 0 || state !== 'connected') return;
    for (const file of list) {
      if (file.size > 25 * 1024 * 1024) {
        flashFeedback('err', `${file.name} 25 MB sınırını aşıyor.`);
        continue;
      }
      setUploadingCount((c) => c + 1);
      try {
        const base64 = await fileToBase64(file);
        if (
          !sendWs({
            type: 'ftp_upload',
            fileName: file.name,
            base64,
            targetDir: targetDir || '/',
          })
        ) {
          setUploadingCount((c) => Math.max(0, c - 1));
          flashFeedback('err', 'Aktif FTP bağlantısı yok.');
        }
      } catch {
        setUploadingCount((c) => Math.max(0, c - 1));
        flashFeedback('err', `${file.name} okunamadı.`);
      }
    }
  };

  const handlePortTest = async () => {
    setTestingPort(true);
    try {
      const res = await fetch('/api/test-tcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: profile.host, port: profile.port }),
      });
      const data = (await res.json()) as { reachable?: boolean; message?: string };
      flashFeedback(data.reachable ? 'ok' : 'err', data.message || 'Test tamamlandı.');
    } catch {
      flashFeedback('err', 'Port testi servisine ulaşılamadı.');
    } finally {
      setTestingPort(false);
    }
  };

  const visibleEntries = useMemo(() => {
    const filtered = entries.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false;
      if (filterText.trim() && !matchesTurkishSearch(item.name, filterText)) return false;
      return true;
    });

    const dirRank = (kind: FtpEntry['kind']) => (kind === 'dir' ? 0 : 1);

    return filtered.sort((a, b) => {
      const rankDiff = dirRank(a.kind) - dirRank(b.kind);
      if (rankDiff !== 0) return rankDiff;
      let cmp = 0;
      if (sortField === 'name') cmp = compareTurkish(a.name, b.name);
      else if (sortField === 'size') cmp = a.size - b.size;
      else cmp = a.mtime - b.mtime;
      return sortAsc ? cmp : -cmp;
    });
  }, [entries, showHidden, filterText, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'name');
    }
  };

  const handleCopyPath = async (remotePath: string) => {
    try {
      await navigator.clipboard.writeText(remotePath);
      setCopiedPath(remotePath);
      window.setTimeout(() => {
        setCopiedPath((curr) => (curr === remotePath ? null : curr));
      }, 1500);
    } catch {
      // yok say
    }
  };

  const handleSubmitPath = (e: React.FormEvent) => {
    e.preventDefault();
    setEditingPath(false);
    navigate(pathDraft.trim() || '/');
  };

  const handleSubmitNewFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    sendWs({ type: 'ftp_mkdir', parentPath: currentPath || '/', name });
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleSubmitRename = (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const next = renameDraft.trim();
    if (!next) return;
    sendWs({ type: 'ftp_rename', oldPath, newName: next });
    setRenamingPath(null);
    setRenameDraft('');
  };

  const isConnected = state === 'connected';

  return (
    <div
      className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 relative"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        if (isConnected && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files, currentPath || '/');
        }
      }}
    >
      {/* Üst oturum çubuğu */}
      <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Folder className="w-4 h-4 text-amber-500 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile.name}
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
              {secureMode === 'none'
                ? 'FTP'
                : secureMode === 'explicit'
                  ? 'FTPS (Explicit)'
                  : 'FTPS (Implicit)'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate mt-0.5">
            {profile.username || 'anonymous'}@{profile.host}:{profile.port}
            <span className="font-sans"> · {statusMessage}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isConnected ? (
            <button
              type="button"
              onClick={disconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3 h-3" />
              <span>Bağlantıyı Kes</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={connect}
              disabled={state === 'connecting'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>{state === 'connecting' ? 'Bağlanıyor...' : 'Bağlan'}</span>
            </button>
          )}

          {!isSaved && onSaveProfile && (
            <button
              type="button"
              onClick={() => onSaveProfile(profile)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Kaydet</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handlePortTest()}
            disabled={testingPort}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Port Testi</span>
          </button>

          <button
            type="button"
            onClick={() => onEdit(profile)}
            title="Bağlantı ayarlarını düzenle"
            aria-label="Bağlantı ayarlarını düzenle"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Dizin çubuğu ve dosya araçları */}
      <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          {editingPath ? (
            <form onSubmit={handleSubmitPath} className="flex-1 min-w-[220px] flex items-center gap-1.5">
              <input
                type="text"
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                autoFocus
                aria-label="FTP dizin yolu"
                className="flex-1 min-w-0 h-8 px-2.5 text-xs font-mono rounded-lg border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="submit"
                className="h-8 px-3 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
              >
                Git
              </button>
              <button
                type="button"
                onClick={() => setEditingPath(false)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <div className="flex-1 min-w-[220px] flex items-center gap-1.5">
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => navigate('/')}
                title="Kök dizin (/)"
                aria-label="Kök dizine git"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isConnected || currentPath === '/'}
                onClick={() => navigate(getParentPath(currentPath))}
                title="Üst dizin"
                aria-label="Üst dizine çık"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => {
                  setPathDraft(currentPath || '/');
                  setEditingPath(true);
                }}
                className="flex-1 min-w-0 h-8 px-3 text-left text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 truncate cursor-pointer disabled:opacity-40"
              >
                {currentPath || '/'}
              </button>
              <button
                type="button"
                disabled={!isConnected || loading}
                onClick={() => navigate(currentPath || '/')}
                title="Dizini yenile"
                aria-label="Dizini yenile"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!isConnected || uploadingCount > 0}
              onClick={() => fileInputRef.current?.click()}
              className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingCount > 0 ? `Yükleniyor (${uploadingCount})` : 'Yükle'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleUploadFiles(e.target.files, currentPath || '/');
                  e.target.value = '';
                }
              }}
            />

            <button
              type="button"
              disabled={!isConnected}
              onClick={() => {
                setCreatingFolder((v) => !v);
                setNewFolderName('');
              }}
              className="h-8 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Yeni Klasör</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHidden((v) => !v)}
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                showHidden
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>Gizli</span>
            </button>

            <div className="relative w-44">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Dosya filtrele..."
                aria-label="FTP dosya filtrele"
                className="w-full h-8 pl-8 pr-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {creatingFolder && (
          <form onSubmit={handleSubmitNewFolder} className="flex items-center gap-2 pt-0.5 max-w-md">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Yeni klasör adı"
              autoFocus
              className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="h-8 px-3 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
            >
              Oluştur
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              İptal
            </button>
          </form>
        )}
      </div>

      {/* Bildirim / hata */}
      {feedback && (
        <div
          className={`px-4 py-2 text-xs border-b shrink-0 flex items-center gap-2 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-900/60'
              : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <Check className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {error && !feedback && (
        <div className="px-4 py-2 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900/60 shrink-0 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Dosya listesi */}
      <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-4">
        <div className="max-w-6xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {!isConnected ? (
            <div className="py-16 px-6 text-center space-y-3">
              <Folder className="w-9 h-9 mx-auto text-slate-400" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {state === 'connecting' ? 'FTP sunucusuna bağlanılıyor...' : 'FTP oturumu açık değil'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {error || 'Dosyaları listelemek, yüklemek ve indirmek için Bağlan düğmesine tıklayın.'}
              </p>
              {state !== 'connecting' && (
                <button
                  type="button"
                  onClick={connect}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  <span>Yeniden Bağlan</span>
                </button>
              )}
            </div>
          ) : loading && entries.length === 0 ? (
            <div className="p-4 space-y-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
              ))}
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {filterText.trim() ? 'Filtreye uyan dosya bulunamadı.' : 'Bu dizin boş.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Dosya yüklemek için bu alana sürükleyip bırakabilir veya Yükle düğmesini kullanabilirsiniz.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 pl-4 pr-2 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Ad {sortField === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('size')}
                        className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Boyut {sortField === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap hidden md:table-cell">
                      İzin
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap hidden sm:table-cell">
                      <button
                        type="button"
                        onClick={() => toggleSort('mtime')}
                        className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Tarih {sortField === 'mtime' ? (sortAsc ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 pl-2 pr-4 font-medium text-right">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleEntries.map((entry) => {
                    const isRenaming = renamingPath === entry.path;
                    const isDeleting = deletingPath === entry.path;

                    return (
                      <tr
                        key={entry.path}
                        className="group hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2 pl-4 pr-2 max-w-[360px]">
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => handleSubmitRename(e, entry.path)}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                autoFocus
                                className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                              />
                              <button
                                type="submit"
                                aria-label="Kaydet"
                                className="p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label="İptal"
                                onClick={() => setRenamingPath(null)}
                                className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (entry.kind === 'dir') {
                                  navigate(entry.path);
                                } else {
                                  sendWs({ type: 'ftp_download', targetPath: entry.path });
                                }
                              }}
                              className="flex items-center gap-2.5 w-full text-left min-w-0 cursor-pointer"
                            >
                              {entry.kind === 'dir' ? (
                                <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                              ) : entry.kind === 'symlink' ? (
                                <Link2 className="w-4 h-4 text-sky-500 shrink-0" />
                              ) : (
                                <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <span className="truncate font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                                {entry.name}
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {entry.kind === 'dir' ? '—' : formatBytesTr(entry.size)}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap hidden md:table-cell">
                          {entry.permissions}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px] text-slate-400 whitespace-nowrap hidden sm:table-cell">
                          {formatMtime(entry.mtime, entry.rawModifiedAt)}
                        </td>
                        <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                          {isDeleting ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  sendWs({
                                    type: 'ftp_delete',
                                    targetPath: entry.path,
                                    kind: entry.kind === 'dir' ? 'dir' : 'file',
                                  });
                                  setDeletingPath(null);
                                }}
                                className="px-2 py-0.5 text-[11px] font-medium rounded bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                              >
                                Sil
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingPath(null)}
                                className="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                Vazgeç
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-0.5">
                              {entry.kind !== 'dir' && (
                                <button
                                  type="button"
                                  onClick={() => sendWs({ type: 'ftp_download', targetPath: entry.path })}
                                  title="İndir"
                                  aria-label={`${entry.name} indir`}
                                  className="p-1.5 rounded text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopyPath(entry.path)}
                                title="Tam yolu kopyala"
                                aria-label={`${entry.name} yolu kopyala`}
                                className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {copiedPath === entry.path ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingPath(entry.path);
                                  setRenameDraft(entry.name);
                                  setDeletingPath(null);
                                }}
                                title="Yeniden adlandır"
                                aria-label={`${entry.name} yeniden adlandır`}
                                className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeletingPath(entry.path);
                                  setRenamingPath(null);
                                }}
                                title="Sil"
                                aria-label={`${entry.name} sil`}
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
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

      {/* Alt durum çubuğu */}
      <div className="px-4 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 shrink-0">
        <span className="truncate font-mono">{currentPath || '/'}</span>
        <span className="tabular-nums whitespace-nowrap shrink-0">
          {visibleEntries.length} öğe · Maks. 25 MB dosya aktarımı
        </span>
      </div>

      {/* Sürükle bırak katmanı */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-4 rounded-xl border-2 border-dashed border-blue-500 bg-white/90 dark:bg-slate-950/90 flex flex-col items-center justify-center gap-2 text-center px-6 z-20">
          <UploadCloud className="w-10 h-10 text-blue-500" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            FTP sunucusuna yüklemek için bırakın
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {currentPath || '/'}
          </p>
        </div>
      )}
    </div>
  );
}
