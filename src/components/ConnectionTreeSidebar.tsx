import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  CopyPlus,
  Edit3,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Monitor,
  Moon,
  PanelLeftClose,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { ConnectionProfile, ProtocolType } from '../types/connection';
import {
  buildFolderTree,
  canMoveFolderTo,
  getFolderParentPath,
  normalizeFolderPath,
  type FolderTreeNode,
} from '../utils/folderTree';
import { FRemoteLogo } from './FRemoteLogo';

interface ConnectionTreeSidebarProps {
  isUnlocked: boolean;
  hasExistingVault: boolean;
  theme: 'light' | 'dark';
  connections: ConnectionProfile[];
  folders: string[];
  activeTabId: string;
  selectedFolder: string | null;
  onGoHome: () => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenConnection: (profile: ConnectionProfile) => void;
  onOpenSftp?: (profile: ConnectionProfile) => void;
  onOpenFolderAll: (folderPath: string) => void;
  onNewConnection: (defaultGroup?: string, protocol?: ProtocolType) => void;
  onNewFolder: (parentPath?: string) => void;
  onRenameFolder: (folderPath: string) => void;
  onDeleteFolder: (folderPath: string) => void;
  onMoveConnection: (connectionId: string, targetFolder: string) => void;
  onMoveFolder: (sourceFolder: string, targetParent: string | null) => void;
  onDuplicateConnection: (profile: ConnectionProfile) => void;
  onEditConnection: (profile: ConnectionProfile) => void;
  onDeleteConnection: (profile: ConnectionProfile) => void;
  onOpenVaultSettings: () => void;
  onOpenSecuritySettings: () => void;
  onOpenBackupCenter: () => void;
  onOpenArchitecture: () => void;
  onToggleTheme: () => void;
  onLockVault: () => void;
  onCollapseSidebar: () => void;
}

type ContextMenuState =
  | { kind: 'connection'; x: number; y: number; profile: ConnectionProfile }
  | { kind: 'folder'; x: number; y: number; folderPath: string; count: number }
  | { kind: 'empty'; x: number; y: number }
  | null;

type DragItem =
  | { kind: 'folder'; path: string; label: string }
  | { kind: 'connection'; id: string; group: string; label: string };

export function ConnectionTreeSidebar({
  isUnlocked,
  hasExistingVault,
  theme,
  connections,
  folders,
  activeTabId,
  selectedFolder,
  onGoHome,
  onSelectFolder,
  onOpenConnection,
  onOpenSftp,
  onOpenFolderAll,
  onNewConnection,
  onNewFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveConnection,
  onMoveFolder,
  onDuplicateConnection,
  onEditConnection,
  onDeleteConnection,
  onOpenVaultSettings,
  onOpenSecuritySettings,
  onOpenBackupCenter,
  onOpenArchitecture,
  onToggleTheme,
  onLockVault,
  onCollapseSidebar,
}: ConnectionTreeSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'all' | ProtocolType>('all');
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(new Set());
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [dragOverRoot, setDragOverRoot] = useState(false);
  const [activeDrag, setActiveDrag] = useState<DragItem | null>(null);
  const [dragPointer, setDragPointer] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);

  const dragPendingRef = useRef<{ item: DragItem; startX: number; startY: number } | null>(null);
  const activeDragRef = useRef<DragItem | null>(null);
  const suppressClickRef = useRef(false);
  const onMoveConnectionRef = useRef(onMoveConnection);
  const onMoveFolderRef = useRef(onMoveFolder);

  useEffect(() => {
    onMoveConnectionRef.current = onMoveConnection;
  }, [onMoveConnection]);

  useEffect(() => {
    onMoveFolderRef.current = onMoveFolder;
  }, [onMoveFolder]);

  const tree = useMemo(
    () => buildFolderTree(folders, connections, searchQuery, protocolFilter),
    [folders, connections, searchQuery, protocolFilter]
  );

  const filteredTotal = useMemo(
    () => tree.reduce((sum, n) => sum + n.totalConnections, 0),
    [tree]
  );

  const allFolderPaths = useMemo(() => {
    const out: string[] = [];
    const walk = (nodes: FolderTreeNode[]) => {
      for (const n of nodes) {
        out.push(n.path);
        walk(n.children);
      }
    };
    walk(tree);
    return out;
  }, [tree]);

  const allCollapsed =
    allFolderPaths.length > 0 && allFolderPaths.every((p) => collapsedPaths.has(p));

  const expandFolder = useCallback((folderPath: string) => {
    setCollapsedPaths((prev) => {
      if (!prev.has(folderPath)) return prev;
      const next = new Set(prev);
      next.delete(folderPath);
      return next;
    });
  }, []);

  const resolveDropTarget = useCallback(
    (clientX: number, clientY: number, item: DragItem): { kind: 'folder'; path: string } | { kind: 'root' } | null => {
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      if (!el) return null;
      const folderEl = el.closest('[data-drop-folder]') as HTMLElement | null;
      if (folderEl) {
        const targetPath = folderEl.dataset.dropFolder || '';
        if (targetPath) {
          if (item.kind === 'connection') {
            if (normalizeFolderPath(item.group) !== normalizeFolderPath(targetPath)) {
              return { kind: 'folder', path: targetPath };
            }
            return null;
          }
          if (canMoveFolderTo(item.path, targetPath)) {
            return { kind: 'folder', path: targetPath };
          }
          return null;
        }
      }
      if (item.kind === 'folder' && el.closest('[data-drop-root]')) {
        if (canMoveFolderTo(item.path, '')) {
          return { kind: 'root' };
        }
      }
      return null;
    },
    []
  );

  const clearDragState = useCallback(() => {
    dragPendingRef.current = null;
    activeDragRef.current = null;
    setActiveDrag(null);
    setDragOverFolder(null);
    setDragOverRoot(false);
  }, []);

  // Windows WebView2 / Tauri 2 ortamında da kesin çalışan Pointer Events sürükle-bırak
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const pending = dragPendingRef.current;
      let current = activeDragRef.current;

      if (!current && pending) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist < 6) return;
        current = pending.item;
        activeDragRef.current = current;
        suppressClickRef.current = true;
        setActiveDrag(current);
      }

      if (!current) return;
      setDragPointer({ x: e.clientX, y: e.clientY });

      const target = resolveDropTarget(e.clientX, e.clientY, current);
      if (target?.kind === 'folder') {
        setDragOverFolder(target.path);
        setDragOverRoot(false);
      } else if (target?.kind === 'root') {
        setDragOverFolder(null);
        setDragOverRoot(true);
      } else {
        setDragOverFolder(null);
        setDragOverRoot(false);
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const current = activeDragRef.current;
      if (current) {
        const target = resolveDropTarget(e.clientX, e.clientY, current);
        if (target?.kind === 'folder') {
          if (current.kind === 'connection') {
            onMoveConnectionRef.current(current.id, target.path);
          } else {
            onMoveFolderRef.current(current.path, target.path);
          }
          expandFolder(target.path);
        } else if (target?.kind === 'root' && current.kind === 'folder') {
          onMoveFolderRef.current(current.path, null);
        }
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      clearDragState();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (activeDragRef.current || dragPendingRef.current)) {
        clearDragState();
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', clearDragState);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', clearDragState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [clearDragState, expandFolder, resolveDropTarget]);

  const startPointerDrag = (e: React.PointerEvent, item: DragItem) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-no-drag="true"]')) return;
    e.stopPropagation();
    suppressClickRef.current = false;
    dragPendingRef.current = { item, startX: e.clientX, startY: e.clientY };
    setDragPointer({ x: e.clientX, y: e.clientY });
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  const openContextMenu = (e: React.MouseEvent, next: Exclude<ContextMenuState, null>) => {
    e.preventDefault();
    e.stopPropagation();
    setMoveMenuOpen(false);
    const menuWidth = 232;
    const menuHeight = 290;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setContextMenu({ ...next, x: Math.max(8, x), y: Math.max(8, y) });
  };

  const toggleFolderCollapse = (path: string) => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedPaths(new Set());
    } else {
      setCollapsedPaths(new Set(allFolderPaths));
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
  };

  const renderNode = (node: FolderTreeNode) => {
    // Yalnızca metin araması varken klasörler otomatik açılsın; RDP / SSH sekmelerinde serbestçe daraltılıp açılabilsin
    const isTextSearching = Boolean(searchQuery.trim());
    const isCollapsed = !isTextSearching && collapsedPaths.has(node.path);
    const isSelectedFolder = activeTabId === 'tab-home' && selectedFolder === node.path;
    const isDragTarget = dragOverFolder === node.path;
    const isDraggingThisFolder =
      activeDrag?.kind === 'folder' && activeDrag.path === node.path;
    const paddingLeft = 6 + node.depth * 14;

    return (
      <div key={node.path}>
        <div
          data-drop-folder={node.path}
          onPointerDown={(e) =>
            startPointerDrag(e, { kind: 'folder', path: node.path, label: node.name })
          }
          style={{ paddingLeft }}
          onContextMenu={(e) =>
            openContextMenu(e, {
              kind: 'folder',
              x: e.clientX,
              y: e.clientY,
              folderPath: node.path,
              count: node.totalConnections,
            })
          }
          className={`group flex items-center gap-1 pr-1.5 py-1 rounded-md text-xs transition-colors cursor-grab active:cursor-grabbing ${
            isDragTarget
              ? 'bg-blue-100 dark:bg-blue-900/50 ring-1 ring-blue-500 text-blue-900 dark:text-blue-100'
              : isSelectedFolder
                ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          } ${isDraggingThisFolder ? 'opacity-45' : ''}`}
        >
          <button
            type="button"
            data-no-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              toggleFolderCollapse(node.path);
            }}
            aria-label={isCollapsed ? `${node.name} genişlet` : `${node.name} daralt`}
            className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 cursor-pointer shrink-0"
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (suppressClickRef.current) return;
              onSelectFolder(node.path);
              onGoHome();
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              toggleFolderCollapse(node.path);
            }}
            className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5 cursor-pointer"
          >
            {isCollapsed ? (
              <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>

          <span className="text-[11px] font-mono tabular-nums text-slate-400 group-hover:hidden px-1">
            {node.totalConnections}
          </span>

          <div data-no-drag="true" className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNewConnection(node.path);
              }}
              title="Bu klasöre bağlantı ekle"
              aria-label={`${node.name} klasörüne bağlantı ekle`}
              className="p-1 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-700 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
            {node.totalConnections > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenFolderAll(node.path);
                }}
                title="Klasördeki tümüne bağlan"
                aria-label={`${node.name} klasöründeki tümüne bağlan`}
                className="p-1 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-700 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
              >
                <Play className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRenameFolder(node.path);
              }}
              title="Yeniden adlandır"
              aria-label={`${node.name} yeniden adlandır`}
              className="p-1 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <Edit3 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div>
            {node.children.map((child) => renderNode(child))}
            {node.connections.map((item) => {
              const isActive = activeTabId === `conn-${item.id}`;
              const isDraggingThisConn =
                activeDrag?.kind === 'connection' && activeDrag.id === item.id;
              const connPadding = 22 + node.depth * 14;
              return (
                <div
                  key={item.id}
                  onPointerDown={(e) =>
                    startPointerDrag(e, {
                      kind: 'connection',
                      id: item.id,
                      group: item.group || node.path,
                      label: item.name,
                    })
                  }
                  onContextMenu={(e) =>
                    openContextMenu(e, {
                      kind: 'connection',
                      x: e.clientX,
                      y: e.clientY,
                      profile: item,
                    })
                  }
                  style={{ paddingLeft: connPadding }}
                  className={`group relative flex items-center gap-2 pr-1.5 py-1.5 rounded-md transition-colors cursor-grab active:cursor-grabbing ${
                    isActive
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  } ${isDraggingThisConn ? 'opacity-45' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (suppressClickRef.current) return;
                      onOpenConnection(item);
                    }}
                    className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                  >
                    {item.protocol === 'ssh' ? (
                      <Terminal className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : item.protocol === 'ftp' ? (
                      <FolderSync className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Monitor className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate leading-tight">{item.name}</div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate leading-tight mt-0.5">
                        {item.host}:{item.port}
                      </div>
                    </div>
                  </button>

                  <div data-no-drag="true" className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditConnection(item);
                      }}
                      title="Düzenle"
                      aria-label={`${item.name} düzenle`}
                      className="p-1 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteConnection(item);
                      }}
                      title="Sil"
                      aria-label={`${item.name} sil`}
                      className="p-1 rounded text-slate-500 hover:bg-white dark:hover:bg-slate-700 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none">
      {/* Marka başlığı */}
      <div className="h-12 px-3.5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectFolder(null);
            onGoHome();
          }}
          className="flex items-center gap-2 text-slate-900 dark:text-slate-100 cursor-pointer"
        >
          <FRemoteLogo size={26} />
          <span className="text-[15px] font-bold tracking-tight whitespace-nowrap">FRemote</span>
        </button>

        <button
          type="button"
          onClick={onCollapseSidebar}
          aria-label="Kenar çubuğunu gizle"
          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* mRemoteNG / MobaXterm Bağlantı Ağacı Araç Çubuğu */}
      {isUnlocked && (
        <div className="p-2.5 space-y-2 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onNewConnection(selectedFolder || undefined)}
              className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Bağlantı</span>
            </button>
            <button
              type="button"
              onClick={() => onNewFolder(selectedFolder || undefined)}
              title="Yeni Klasör / Grup"
              aria-label="Yeni klasör oluştur"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleCollapseAll}
              disabled={allFolderPaths.length === 0}
              title={allCollapsed ? 'Tüm klasörleri genişlet' : 'Tüm klasörleri daralt'}
              aria-label={allCollapsed ? 'Tüm klasörleri genişlet' : 'Tüm klasörleri daralt'}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0 disabled:opacity-40"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Ağaçta ara..."
              className="w-full h-8 pl-8 pr-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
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
                className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
      )}

      {/* Ağaç alanı */}
      <div
        data-drop-root="true"
        className={`flex-1 overflow-y-auto thin-scroll p-2 space-y-1 transition-colors ${
          dragOverRoot ? 'bg-blue-50/50 dark:bg-blue-950/25' : ''
        }`}
        onContextMenu={(e) => {
          if (!isUnlocked) return;
          openContextMenu(e, { kind: 'empty', x: e.clientX, y: e.clientY });
        }}
      >
        {!isUnlocked ? (
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              <span>{hasExistingVault ? 'Password Manager Kilitli' : 'Password Manager Kurulumu'}</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {hasExistingVault
                ? 'Gruplanmış RDP, SSH ve FTP bağlantı ağacınızı görüntülemek için sağdaki alandan ana parolanızı girin.'
                : 'Klasörlenmiş sunucularınızı ve parolalarınızı güvenle saklamak için sağdaki alandan Password Manager kurulumunu tamamlayın.'}
            </p>
            <button
              type="button"
              onClick={onGoHome}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Password Manager ekranına odaklan
            </button>
          </div>
        ) : (
          <>
            {/* Kök düğüm: Tüm Bağlantılar (alt klasörleri ana dizine taşımak için bırakılabilir) */}
            <button
              type="button"
              data-drop-root="true"
              onClick={() => {
                if (suppressClickRef.current) return;
                onSelectFolder(null);
                onGoHome();
              }}
              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                dragOverRoot
                  ? 'bg-blue-100 dark:bg-blue-900/50 ring-1 ring-blue-500 text-blue-900 dark:text-blue-100'
                  : activeTabId === 'tab-home' && selectedFolder === null
                    ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="truncate">Tüm Bağlantılar</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {filteredTotal}
              </span>
            </button>

            {tree.length === 0 ? (
              <div className="py-8 px-3 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {connections.length === 0 && folders.length === 0
                    ? 'Henüz klasör veya bağlantı eklenmedi.'
                    : 'Aramayla eşleşen kayıt bulunamadı.'}
                </p>
                {connections.length === 0 && folders.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNewFolder()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>İlk klasörü oluştur</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-0.5 pt-0.5">{tree.map((node) => renderNode(node))}</div>
            )}

            <p className="px-2 pt-3 text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
              İpucu: Klasör veya bağlantıları taşımak için sürükleyin, menü için sağ tıklayın.
            </p>
          </>
        )}
      </div>

      {/* Alt menü */}
      <div className="p-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5 shrink-0">
        {isUnlocked && (
          <>
            <button
              type="button"
              onClick={onOpenVaultSettings}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTabId === 'tab-vault'
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>Password Manager</span>
            </button>
            <button
              type="button"
              onClick={onOpenSecuritySettings}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTabId === 'tab-security'
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Güvenlik Ayarları</span>
            </button>
            <button
              type="button"
              onClick={onOpenBackupCenter}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTabId === 'tab-backup'
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              <span>Yedekleme Merkezi</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenArchitecture}
          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            activeTabId === 'tab-architecture'
              ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>Mimari & Lisans</span>
        </button>

        <div className="flex items-center gap-1 pt-1 mt-1 border-t border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === 'dark' ? 'Açık Tema' : 'Koyu Tema'}</span>
          </button>
          {isUnlocked && (
            <button
              type="button"
              onClick={onLockVault}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kilitle</span>
            </button>
          )}
        </div>
      </div>

      {/* Sağ Tık Bağlam Menüsü (mRemoteNG / MobaXterm tarzı) */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1 text-xs text-slate-700 dark:text-slate-200"
        >
          {contextMenu.kind === 'connection' && (
            <>
              <button
                type="button"
                onClick={() => {
                  onOpenConnection(contextMenu.profile);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left font-medium cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Bağlan (Sekmede Aç)</span>
              </button>
              {contextMenu.profile.protocol === 'ssh' && onOpenSftp && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenSftp(contextMenu.profile);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                  <span>SFTP Dosya Yöneticisi</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onDuplicateConnection(contextMenu.profile);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5 text-slate-500" />
                <span>Çoğalt</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onEditConnection(contextMenu.profile);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                <span>Düzenle</span>
              </button>
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  copyText(`${contextMenu.profile.host}:${contextMenu.profile.port}`);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                <span>Adresi Kopyala</span>
              </button>
              {contextMenu.profile.password && (
                <button
                  type="button"
                  onClick={() => {
                    copyText(contextMenu.profile.password);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                  <span>Parolayı Kopyala</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => setMoveMenuOpen((prev) => !prev)}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <FolderInput className="w-3.5 h-3.5 text-slate-500" />
                  <span>Klasöre Taşı...</span>
                </span>
                <ChevronRight
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                    moveMenuOpen ? 'rotate-90' : ''
                  }`}
                />
              </button>
              {moveMenuOpen && (
                <div className="max-h-40 overflow-y-auto thin-scroll mx-1 my-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 py-1">
                  {folders
                    .filter(
                      (fp) =>
                        normalizeFolderPath(fp) !==
                        normalizeFolderPath(contextMenu.profile.group || '')
                    )
                    .map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => {
                          onMoveConnection(contextMenu.profile.id, fp);
                          expandFolder(fp);
                          setContextMenu(null);
                        }}
                        className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-left text-[11px] hover:bg-blue-50 dark:hover:bg-blue-950/50 truncate cursor-pointer"
                      >
                        <Folder className="w-3 h-3 shrink-0 text-amber-500" />
                        <span className="truncate">{fp.replace(/\//g, ' / ')}</span>
                      </button>
                    ))}
                </div>
              )}
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  onDeleteConnection(contextMenu.profile);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 text-left cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Sil</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'folder' && (
            <>
              <button
                type="button"
                onClick={() => {
                  onNewConnection(contextMenu.folderPath);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Bu Klasöre Bağlantı Ekle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNewFolder(contextMenu.folderPath);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-500" />
                <span>Alt Klasör Oluştur</span>
              </button>
              {contextMenu.count > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenFolderAll(contextMenu.folderPath);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Tümünü Sekmede Aç ({contextMenu.count})</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => setMoveMenuOpen((prev) => !prev)}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <FolderInput className="w-3.5 h-3.5 text-slate-500" />
                  <span>Buraya Taşı...</span>
                </span>
                <ChevronRight
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                    moveMenuOpen ? 'rotate-90' : ''
                  }`}
                />
              </button>
              {moveMenuOpen && (
                <div className="max-h-40 overflow-y-auto thin-scroll mx-1 my-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 py-1">
                  {getFolderParentPath(contextMenu.folderPath) && (
                    <button
                      type="button"
                      onClick={() => {
                        onMoveFolder(contextMenu.folderPath, null);
                        setContextMenu(null);
                      }}
                      className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-left text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer"
                    >
                      <span>↑ Ana Dizin (Üst Seviye)</span>
                    </button>
                  )}
                  {folders
                    .filter((fp) => canMoveFolderTo(contextMenu.folderPath, fp))
                    .map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => {
                          onMoveFolder(contextMenu.folderPath, fp);
                          expandFolder(fp);
                          setContextMenu(null);
                        }}
                        className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-left text-[11px] hover:bg-blue-50 dark:hover:bg-blue-950/50 truncate cursor-pointer"
                      >
                        <Folder className="w-3 h-3 shrink-0 text-amber-500" />
                        <span className="truncate">{fp.replace(/\//g, ' / ')}</span>
                      </button>
                    ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  onRenameFolder(contextMenu.folderPath);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                <span>Yeniden Adlandır</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteFolder(contextMenu.folderPath);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 text-left cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Klasörü Sil</span>
              </button>
            </>
          )}

          {contextMenu.kind === 'empty' && (
            <>
              <button
                type="button"
                onClick={() => {
                  onNewConnection();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Yeni Bağlantı</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNewFolder();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-500" />
                <span>Yeni Klasör / Grup</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Sürüklenen öğe önizleme kartı */}
      {activeDrag && (
        <div
          style={{ left: dragPointer.x + 12, top: dragPointer.y + 12 }}
          className="fixed z-[70] pointer-events-none inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/95 text-white border border-slate-700 shadow-xl text-xs max-w-[220px]"
        >
          {activeDrag.kind === 'folder' ? (
            <Folder className="w-3.5 h-3.5 shrink-0 text-amber-400" />
          ) : (
            <Monitor className="w-3.5 h-3.5 shrink-0 text-blue-400" />
          )}
          <span className="truncate font-medium">{activeDrag.label}</span>
          {(dragOverFolder || dragOverRoot) && (
            <span className="text-[10px] text-blue-300 whitespace-nowrap shrink-0">
              → {dragOverRoot ? 'Ana Dizin' : dragOverFolder?.split('/').pop()}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
