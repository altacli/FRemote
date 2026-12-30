import { useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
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
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytesTr } from '../utils/rdpClipboard';
import { compareTurkish, matchesTurkishSearch } from '../utils/turkish';

export interface SftpEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file' | 'symlink' | 'other';
  size: number;
  mtime: number;
  mode: number;
  permissions: string;
}

interface SftpFileManagerProps {
  connected: boolean;
  currentPath: string;
  entries: SftpEntry[];
  loading: boolean;
  error: string | null;
  uploadingCount: number;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
  onUploadFiles: (files: FileList | File[], targetDir: string) => void;
  onDownload: (entry: SftpEntry) => void;
  onCreateFolder: (parentPath: string, name: string) => void;
  onRename: (oldPath: string, newName: string) => void;
  onDelete: (entry: SftpEntry) => void;
  onOpenInTerminal: (remoteDir: string) => void;
  onClose: () => void;
}

type SortField = 'name' | 'size' | 'mtime';

function formatMtimeTr(unixSeconds: number): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) return '—';
  try {
    return new Date(unixSeconds * 1000).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function getParentPath(remotePath: string): string {
  const cleaned = remotePath.trim() || '/';
  if (cleaned === '/' || cleaned === '.') return '/';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length <= 1) return '/';
  return `/${parts.slice(0, -1).join('/')}`;
}

export function SftpFileManager({
  connected,
  currentPath,
  entries,
  loading,
  error,
  uploadingCount,
  onNavigate,
  onRefresh,
  onUploadFiles,
  onDownload,
  onCreateFolder,
  onRename,
  onDelete,
  onOpenInTerminal,
  onClose,
}: SftpFileManagerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [pathDraft, setPathDraft] = useState(currentPath || '.');
  const [editingPath, setEditingPath] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  // Satır içi yeni klasör / yeniden adlandırma / silme onayı (alert/prompt/confirm yok)
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const visibleEntries = useMemo(() => {
    const filtered = entries.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false;
      if (filterText.trim() && !matchesTurkishSearch(item.name, filterText)) return false;
      return true;
    });

    const dirRank = (kind: SftpEntry['kind']) => (kind === 'dir' ? 0 : 1);

    return filtered.sort((a, b) => {
      const rankDiff = dirRank(a.kind) - dirRank(b.kind);
      if (rankDiff !== 0) return rankDiff;
      let cmp = 0;
      if (sortField === 'name') {
        cmp = compareTurkish(a.name, b.name);
      } else if (sortField === 'size') {
        cmp = a.size - b.size;
      } else {
        cmp = a.mtime - b.mtime;
      }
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
    const target = pathDraft.trim() || '.';
    setEditingPath(false);
    onNavigate(target);
  };

  const handleSubmitNewFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    onCreateFolder(currentPath || '.', name);
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleSubmitRename = (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const next = renameDraft.trim();
    if (!next) return;
    onRename(oldPath, next);
    setRenamingPath(null);
    setRenameDraft('');
  };

  return (
    <aside
      aria-label="SFTP Dosya Yöneticisi"
      className="flex flex-col h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 relative min-w-0"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = 0;
        setIsDragging(false);
        if (connected && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onUploadFiles(e.dataTransfer.files, currentPath || '.');
        }
      }}
    >
      {/* Başlık */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 shrink-0">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            SFTP Dosya Yöneticisi
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {connected
              ? `${visibleEntries.length} öğe${uploadingCount > 0 ? ` · ${uploadingCount} yükleniyor` : ''}`
              : 'SSH bağlantısı bekleniyor'}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!connected}
            onClick={() => onOpenInTerminal(currentPath || '.')}
            title="Bu dizine terminalde git (cd)"
            aria-label="Bu dizine terminalde git"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <Terminal className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="SFTP panelini kapat"
            aria-label="SFTP panelini kapat"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Dizin çubuğu ve temel işlemler */}
      <div className="p-2.5 space-y-2 border-b border-slate-200 dark:border-slate-800 shrink-0">
        {editingPath ? (
          <form onSubmit={handleSubmitPath} className="flex items-center gap-1">
            <input
              type="text"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              autoFocus
              aria-label="Uzak dizin yolu"
              className="flex-1 min-w-0 px-2 py-1 text-xs font-mono rounded-md border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="submit"
              className="px-2 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white shrink-0 cursor-pointer"
            >
              Git
            </button>
            <button
              type="button"
              onClick={() => setEditingPath(false)}
              className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Vazgeç"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!connected}
              onClick={() => onNavigate('.')}
              title="Ev dizini (~)"
              aria-label="Ev dizinine git"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!connected || currentPath === '/' || !currentPath}
              onClick={() => onNavigate(getParentPath(currentPath))}
              title="Üst dizin"
              aria-label="Üst dizine çık"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => {
                setPathDraft(currentPath || '/');
                setEditingPath(true);
              }}
              title="Yolu düzenlemek için tıklayın"
              className="flex-1 min-w-0 px-2 py-1.5 text-left text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 truncate cursor-pointer disabled:opacity-40"
            >
              {currentPath || '~'}
            </button>
            <button
              type="button"
              disabled={!connected || loading}
              onClick={onRefresh}
              title="Yenile"
              aria-label="Dizini yenile"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!connected || uploadingCount > 0}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Upload className="w-3 h-3" />
            <span>{uploadingCount > 0 ? `Yükleniyor (${uploadingCount})` : 'Yükle'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files, currentPath || '.');
                e.target.value = '';
              }
            }}
          />

          <button
            type="button"
            disabled={!connected}
            onClick={() => {
              setCreatingFolder((v) => !v);
              setNewFolderName('');
            }}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3 h-3" />
            <span>Yeni Klasör</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            title={showHidden ? 'Gizli dosyaları sakla' : 'Gizli dosyaları göster (.*)'}
            aria-label="Gizli dosya görünümü"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showHidden
                ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            {showHidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>Gizli</span>
          </button>

          <div className="relative flex-1 min-w-[120px]">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Dosya filtrele..."
              aria-label="SFTP dosya filtrele"
              className="w-full pl-6 pr-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {creatingFolder && (
          <form onSubmit={handleSubmitNewFolder} className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Klasör adı"
              autoFocus
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shrink-0"
            >
              Oluştur
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              İptal
            </button>
          </form>
        )}
      </div>

      {/* Hata mesajı */}
      {error && (
        <div className="px-3 py-2 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900/60 shrink-0">
          {error}
        </div>
      )}

      {/* Liste */}
      <div className="flex-1 min-h-0 overflow-y-auto thin-scroll">
        {!connected ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Uzak dosya sistemini görüntülemek için önce SSH oturumunu başlatın.
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="p-3 space-y-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-8 rounded-md bg-slate-100 dark:bg-slate-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {filterText.trim()
                ? 'Filtreye uygun dosya veya klasör bulunamadı.'
                : 'Bu dizin boş.'}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Dosya yüklemek için bu panele sürükleyip bırakabilir veya Yükle düğmesini kullanabilirsiniz.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-1.5 pl-3 pr-2 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    Ad {sortField === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-1.5 px-2 font-medium text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('size')}
                    className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    Boyut {sortField === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-1.5 px-2 font-medium text-right whitespace-nowrap hidden xl:table-cell">
                  <button
                    type="button"
                    onClick={() => toggleSort('mtime')}
                    className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    Tarih {sortField === 'mtime' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-1.5 pl-1 pr-2 font-medium text-right">İşlem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleEntries.map((entry) => {
                const isRenaming = renamingPath === entry.path;
                const isDeleting = deletingPath === entry.path;

                return (
                  <tr
                    key={entry.path}
                    className="group hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-1.5 pl-3 pr-2 max-w-[200px]">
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
                            className="w-full min-w-0 px-1.5 py-0.5 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Kaydet"
                            className="p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="İptal"
                            onClick={() => setRenamingPath(null)}
                            className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (entry.kind === 'dir') {
                              onNavigate(entry.path);
                            } else {
                              onDownload(entry);
                            }
                          }}
                          title={`${entry.path} · ${entry.permissions} · ${formatMtimeTr(entry.mtime)}`}
                          className="flex items-center gap-2 w-full text-left min-w-0 cursor-pointer"
                        >
                          {entry.kind === 'dir' ? (
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          ) : entry.kind === 'symlink' ? (
                            <Link2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                          ) : (
                            <FileIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="truncate text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                            {entry.name}
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {entry.kind === 'dir' ? '—' : formatBytesTr(entry.size)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[11px] text-slate-400 whitespace-nowrap hidden xl:table-cell">
                      {formatMtimeTr(entry.mtime)}
                    </td>
                    <td className="py-1.5 pl-1 pr-2 text-right whitespace-nowrap">
                      {isDeleting ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDelete(entry);
                              setDeletingPath(null);
                            }}
                            className="px-1.5 py-0.5 text-[11px] font-medium rounded bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                          >
                            Sil
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingPath(null)}
                            className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-0.5">
                          {entry.kind !== 'dir' && (
                            <button
                              type="button"
                              onClick={() => onDownload(entry)}
                              title="İndir"
                              aria-label={`${entry.name} indir`}
                              className="p-1 rounded text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyPath(entry.path)}
                            title="Tam yolu kopyala"
                            aria-label={`${entry.name} yolu kopyala`}
                            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {copiedPath === entry.path ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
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
                            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingPath(entry.path);
                              setRenamingPath(null);
                            }}
                            title="Sil"
                            aria-label={`${entry.name} sil`}
                            className="p-1 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Alt özet bilgisi */}
      <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 shrink-0">
        <span className="truncate font-mono">{currentPath || '~'}</span>
        <span className="whitespace-nowrap shrink-0 tabular-nums">Maks. 25 MB</span>
      </div>

      {/* Sürükle bırak katmanı */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-2 rounded-lg border-2 border-dashed border-blue-500 bg-white/90 dark:bg-slate-950/90 flex flex-col items-center justify-center gap-2 text-center px-4 z-20">
          <UploadCloud className="w-8 h-8 text-blue-500" />
          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Buraya bırakarak yükle
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-full">
            {currentPath || '~/'}
          </p>
        </div>
      )}
    </aside>
  );
}
