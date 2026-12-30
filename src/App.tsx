import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderSync,
  HardDrive,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  Menu,
  Monitor,
  Play,
  Search,
  Send,
  ShieldCheck,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type {
  ConnectionProfile,
  EncryptedVaultEnvelope,
  ProtocolType,
  VaultPayload,
  VaultSettings,
  WorkspaceTab,
} from './types/connection';
import {
  clearVaultFromServer,
  clearVaultFromStorage,
  decryptVault,
  downloadEnvelopeJson,
  encryptVault,
  loadEnvelopeFromServer,
  loadEnvelopeFromStorage,
  saveEnvelopeToServer,
  saveEnvelopeToStorage,
} from './utils/cryptoVault';
import {
  saveBackupToChosenLocation,
  saveBackupToServerDisk,
  saveLocalSnapshot,
} from './utils/backupManager';
import {
  DEFAULT_ROOT_GROUP,
  collectAllFolderPaths,
  expandFolderAncestors,
  getConnectionsInFolder,
  isInFolderSubtree,
  moveFolderPath,
  normalizeFolderPath,
  renameFolderPath,
} from './utils/folderTree';
import {
  DEFAULT_VAULT_SETTINGS,
  isUntouchedSampleConnection,
} from './data/seedConnections';
import { ConnectionTreeSidebar } from './components/ConnectionTreeSidebar';
import { ConnectionsHomeView } from './components/ConnectionsHomeView';
import { VaultLockScreen } from './components/VaultLockScreen';
import { ConnectionModal } from './components/ConnectionModal';
import { FolderModal } from './components/FolderModal';
import { MRemoteImportModal } from './components/MRemoteImportModal';
import { MobaXtermImportModal } from './components/MobaXtermImportModal';
import { QuickLauncherModal } from './components/QuickLauncherModal';
import { SshTerminalView } from './components/SshTerminalView';
import { RdpSessionView } from './components/RdpSessionView';
import { FtpSessionView } from './components/FtpSessionView';
import { VaultManagerView } from './components/VaultManagerView';
import { SecuritySettingsView } from './components/SecuritySettingsView';
import { BackupCenterView } from './components/BackupCenterView';
import { ArchitectureView } from './components/ArchitectureView';
import { QuickConnectView } from './components/QuickConnectView';
import { AppMenuBar } from './components/AppMenuBar';
import {
  ComponentsCheckModal,
  ConfirmNewFileModal,
  HelpAboutModal,
  NotificationsModal,
  PasswordGeneratorModal,
  PortScanModal,
  ScreenshotsModal,
  SshPickerModal,
  SystemHealthModal,
  type NotificationItem,
  type ScreenshotItem,
} from './components/ToolModals';

const THEME_PREF_KEY = 'uzakbag.theme';
const UI_LAYOUT_KEY = 'uzakbag.ui_layout.v1';

interface UiLayoutPrefs {
  sidebarOpen: boolean;
  showQuickConnectBar: boolean;
  showMultiSshBar: boolean;
  toolbarsLocked: boolean;
}

const DEFAULT_UI_LAYOUT: UiLayoutPrefs = {
  sidebarOpen: true,
  showQuickConnectBar: true,
  showMultiSshBar: false,
  toolbarsLocked: false,
};

function loadUiLayout(): UiLayoutPrefs {
  try {
    const raw = localStorage.getItem(UI_LAYOUT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiLayoutPrefs>;
      return {
        sidebarOpen: parsed.sidebarOpen !== false,
        showQuickConnectBar: parsed.showQuickConnectBar !== false,
        showMultiSshBar: Boolean(parsed.showMultiSshBar),
        toolbarsLocked: Boolean(parsed.toolbarsLocked),
      };
    }
  } catch {
    // yok say
  }
  return DEFAULT_UI_LAYOUT;
}

type ActiveToolModal =
  | 'portscan'
  | 'password-gen'
  | 'system-health'
  | 'components'
  | 'notifications'
  | 'screenshots'
  | 'ssh-picker'
  | 'help'
  | 'about'
  | 'updates'
  | 'confirm-new-file'
  | null;

type PendingVaultImportState = {
  fileName: string;
  envelope: EncryptedVaultEnvelope;
} | null;

const HOME_TAB: WorkspaceTab = {
  id: 'tab-home',
  kind: 'overview',
  title: 'Password Manager & Bağlantılar',
  closable: false,
};

type ConnectionModalState = {
  profile: ConnectionProfile | null;
  defaultGroup?: string;
  defaultProtocol?: ProtocolType;
} | null;

type FolderModalState = {
  mode: 'create' | 'rename';
  initialParent?: string;
  initialPath?: string;
} | null;

type TabContextMenuState = {
  x: number;
  y: number;
  tab: WorkspaceTab;
} | null;

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_PREF_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // yok say
    }
    return 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_PREF_KEY, theme);
    } catch {
      // yok say
    }
  }, [theme]);

  // Şifreli kasa durumu (açılışta doğrudan Kasa & Bağlantılar alanında açılır)
  const [hasExistingVault, setHasExistingVault] = useState<boolean>(() =>
    Boolean(loadEnvelopeFromStorage())
  );
  const [isCheckingVault, setIsCheckingVault] = useState<boolean>(
    () => !loadEnvelopeFromStorage()
  );
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [masterPassword, setMasterPassword] = useState<string>('');
  const [savedConnections, setSavedConnections] = useState<ConnectionProfile[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [settings, setSettings] = useState<VaultSettings>(DEFAULT_VAULT_SETTINGS);

  // Geçici canlı oturumlar (hızlı giriş veya çoğaltılmış sekmeler)
  const [liveSessions, setLiveSessions] = useState<Record<string, ConnectionProfile>>({});

  // Çalışma alanı arayüz durumu (masaüstü menü çubuğu ve araç çubuğu tercihleri dahil)
  const initialLayout = useMemo(() => loadUiLayout(), []);
  const [sidebarOpen, setSidebarOpen] = useState(initialLayout.sidebarOpen);
  const [showQuickConnectBar, setShowQuickConnectBar] = useState(
    initialLayout.showQuickConnectBar
  );
  const [showMultiSshBar, setShowMultiSshBar] = useState(initialLayout.showMultiSshBar);
  const [toolbarsLocked, setToolbarsLocked] = useState(initialLayout.toolbarsLocked);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);

  useEffect(() => {
    try {
      const prefs: UiLayoutPrefs = {
        sidebarOpen,
        showQuickConnectBar,
        showMultiSshBar,
        toolbarsLocked,
      };
      localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify(prefs));
    } catch {
      // yok say
    }
  }, [sidebarOpen, showQuickConnectBar, showMultiSshBar, toolbarsLocked]);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFs);
    return () => document.removeEventListener('fullscreenchange', syncFs);
  }, []);

  // Sekmeler
  const [tabs, setTabs] = useState<WorkspaceTab[]>([HOME_TAB]);
  const [activeTabId, setActiveTabId] = useState<string>(HOME_TAB.id);
  const [tabContextMenu, setTabContextMenu] = useState<TabContextMenuState>(null);

  // Hızlı Bağlan Çubuğu & Çoklu SSH Çubuğu durumları
  const [qbProtocol, setQbProtocol] = useState<ProtocolType>('rdp');
  const [qbHost, setQbHost] = useState('');
  const [qbPort, setQbPort] = useState('3389');
  const [qbUser, setQbUser] = useState('');
  const [qbPass, setQbPass] = useState('');
  const [multiSshInput, setMultiSshInput] = useState('');
  const multiSshCounterRef = useRef(0);
  const [multiSshCommand, setMultiSshCommand] = useState<{ id: number; text: string } | null>(null);
  const [reconnectSignal, setReconnectSignal] = useState(0);
  const [openSftpSignal, setOpenSftpSignal] = useState(0);

  // Modallar
  const [connectionModal, setConnectionModal] = useState<ConnectionModalState>(null);
  const [folderModal, setFolderModal] = useState<FolderModalState>(null);
  const [mremoteModalOpen, setMremoteModalOpen] = useState(false);
  const [mobaxtermModalOpen, setMobaxtermModalOpen] = useState(false);
  const [mobaxtermInitialFile, setMobaxtermInitialFile] = useState<File | null>(null);
  const [quickLauncherOpen, setQuickLauncherOpen] = useState(false);
  const [activeToolModal, setActiveToolModal] = useState<ActiveToolModal>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<ConnectionProfile | null>(null);
  const [deleteFolderCandidate, setDeleteFolderCandidate] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Bildirim geçmişi & Ekran görüntüleri
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [screenshots, setScreenshots] = useState<ScreenshotItem[]>([]);

  // Dosya aç / .vault.json içe aktarma
  const fileOpenInputRef = useRef<HTMLInputElement>(null);
  const [pendingVaultImport, setPendingVaultImport] = useState<PendingVaultImportState>(null);
  const [importPassDraft, setImportPassDraft] = useState('');
  const [importModeDraft, setImportModeDraft] = useState<'merge' | 'replace'>('merge');
  const [importError, setImportError] = useState<string | null>(null);
  const [importingFile, setImportingFile] = useState(false);

  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((text: string, level: NotificationItem['level'] = 'ok') => {
    setNotice(text);
    const entry: NotificationItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      level,
      message: text,
      createdAt: new Date().toISOString(),
    };
    setNotifications((prev) => [entry, ...prev].slice(0, 100));
    setUnreadNotifications((c) => c + 1);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((curr) => (curr === text ? null : curr));
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const lastActivityRef = useRef<number>(Date.now());

  // Açılışta diskteki şifreli kasa dosyası ile localStorage arasında eşitleme yap
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const localEnv = loadEnvelopeFromStorage();
      const serverEnv = await loadEnvelopeFromServer();
      if (cancelled) return;

      if (serverEnv) {
        const localTime = localEnv?.savedAt ? Date.parse(localEnv.savedAt) : 0;
        const serverTime = serverEnv.savedAt ? Date.parse(serverEnv.savedAt) : 0;
        if (!localEnv || (Number.isFinite(serverTime) && serverTime >= (Number.isFinite(localTime) ? localTime : 0))) {
          saveEnvelopeToStorage(serverEnv);
        }
        setHasExistingVault(true);
      } else if (localEnv) {
        // Eski sürümde yalnızca localStorage içinde kalan kasayı diske de yedekle
        void saveEnvelopeToServer(localEnv);
        setHasExistingVault(true);
      }
      setIsCheckingVault(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistVault = useCallback(
    async (
      nextConnections: ConnectionProfile[],
      nextFolders: string[],
      nextSettings: VaultSettings,
      passwordToUse: string
    ) => {
      const mergedFolders = collectAllFolderPaths(nextFolders, nextConnections);
      const payload: VaultPayload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        connections: nextConnections,
        folders: mergedFolders,
        settings: nextSettings,
      };
      const envelope = await encryptVault(payload, passwordToUse);
      saveEnvelopeToStorage(envelope);
      await saveEnvelopeToServer(envelope);
      setHasExistingVault(true);
      return envelope;
    },
    []
  );

  const handleLockVault = useCallback(() => {
    setIsUnlocked(false);
    setMasterPassword('');
    setSavedConnections([]);
    setFolders([]);
    setSelectedFolder(null);
    setConnectionModal(null);
    setFolderModal(null);
    setDeleteCandidate(null);
    setDeleteFolderCandidate(null);
    setTabs([HOME_TAB]);
    setActiveTabId(HOME_TAB.id);
    setLiveSessions({});
  }, []);

  // Otomatik kasa kilitleme
  useEffect(() => {
    if (!isUnlocked || settings.autoLockMinutes <= 0) return;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });

    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs > settings.autoLockMinutes * 60_000) {
        handleLockVault();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.clearInterval(interval);
    };
  }, [isUnlocked, settings.autoLockMinutes, handleLockVault]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen().catch(() => {
        showNotice('Tam ekran modu bu pencere tarafından desteklenmiyor.', 'warn');
      });
    }
  }, [showNotice]);

  // Menü kısayolları (Alt+M / Ctrl+K, F1, F11, Ctrl+N/Shift+N/O/S/Shift+S)
  const shortcutHandlersRef = useRef<{
    save: () => void;
    saveAs: () => void;
    openFile: () => void;
    newConn: () => void;
    newFolder: () => void;
  }>({
    save: () => {},
    saveAs: () => {},
    openFile: () => {},
    newConn: () => {},
    newFolder: () => {},
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const insideTerminal = Boolean(target?.closest('.xterm'));

      if (
        (e.altKey && e.key.toLocaleLowerCase('tr-TR') === 'm') ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault();
        setQuickLauncherOpen((prev) => !prev);
        return;
      }

      if (e.key === 'F1') {
        e.preventDefault();
        setActiveToolModal('help');
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (insideTerminal) return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'n' && e.shiftKey && isUnlocked) {
          e.preventDefault();
          shortcutHandlersRef.current.newFolder();
        } else if (key === 'n' && !e.shiftKey && isUnlocked) {
          e.preventDefault();
          shortcutHandlersRef.current.newConn();
        } else if (key === 'o' && !e.shiftKey) {
          e.preventDefault();
          shortcutHandlersRef.current.openFile();
        } else if (key === 's' && e.shiftKey && isUnlocked) {
          e.preventDefault();
          shortcutHandlersRef.current.saveAs();
        } else if (key === 's' && !e.shiftKey && isUnlocked) {
          e.preventDefault();
          shortcutHandlersRef.current.save();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isUnlocked, toggleFullscreen]);

  // Sekme sağ-tık menüsünü kapat
  useEffect(() => {
    if (!tabContextMenu) return;
    const close = () => setTabContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [tabContextMenu]);

  // Kasa açma / oluşturma / içe aktarma
  const finalizeUnlock = useCallback(
    async (
      nextConnections: ConnectionProfile[],
      nextFolders: string[],
      nextSettings: VaultSettings,
      password: string
    ) => {
      const mergedFolders = collectAllFolderPaths(nextFolders, nextConnections);
      setMasterPassword(password);
      setSavedConnections(nextConnections);
      setFolders(mergedFolders);
      setSettings(nextSettings);
      if (nextSettings.theme) {
        setTheme(nextSettings.theme);
      }
      setIsUnlocked(true);
      setActiveTabId(HOME_TAB.id);
      lastActivityRef.current = Date.now();
    },
    []
  );

  const handleCreateVault = async (password: string) => {
    const nextSettings: VaultSettings = { ...DEFAULT_VAULT_SETTINGS, theme };
    await persistVault([], [], nextSettings, password);
    await finalizeUnlock([], [], nextSettings, password);
  };

  const handleUnlockVault = async (password: string) => {
    let envelope = loadEnvelopeFromStorage();
    if (!envelope) {
      envelope = await loadEnvelopeFromServer();
      if (envelope) {
        saveEnvelopeToStorage(envelope);
        setHasExistingVault(true);
      }
    }
    if (!envelope) throw new Error('Cihazda kayıtlı şifreli kasa bulunamadı.');
    const payload = await decryptVault(envelope, password);
    const loadedConnections = payload.connections || [];
    const cleaned = loadedConnections.filter((c) => !isUntouchedSampleConnection(c));
    const loadedFolders = payload.folders || [];
    const nextSettings = payload.settings || DEFAULT_VAULT_SETTINGS;
    if (cleaned.length !== loadedConnections.length) {
      await persistVault(cleaned, loadedFolders, nextSettings, password);
    }
    await finalizeUnlock(cleaned, loadedFolders, nextSettings, password);
  };

  const handleImportVault = async (envelope: EncryptedVaultEnvelope, password: string) => {
    const payload = await decryptVault(envelope, password);
    saveEnvelopeToStorage(envelope);
    await saveEnvelopeToServer(envelope);
    setHasExistingVault(true);
    await finalizeUnlock(
      payload.connections || [],
      payload.folders || [],
      payload.settings || DEFAULT_VAULT_SETTINGS,
      password
    );
  };

  const handleResetVault = () => {
    clearVaultFromStorage();
    void clearVaultFromServer();
    setHasExistingVault(false);
    handleLockVault();
  };

  const commitVaultState = useCallback(
    (nextConnections: ConnectionProfile[], nextFolders: string[]) => {
      const mergedFolders = collectAllFolderPaths(nextFolders, nextConnections);
      setSavedConnections(nextConnections);
      setFolders(mergedFolders);
      if (masterPassword) {
        void persistVault(nextConnections, mergedFolders, settings, masterPassword).then(
          (envelope) => {
            const bSettings = settings.backupSettings;
            if (bSettings?.backupOnEveryChange !== false) {
              saveLocalSnapshot(envelope, 'change', bSettings?.retentionCount ?? 20);
            }
          }
        );
      }
    },
    [masterPassword, settings, persistVault]
  );

  // Zamanlanmış otomatik yedekleme (sunucu diski + tarayıcı anlık görüntü)
  useEffect(() => {
    const bSettings = settings.backupSettings;
    if (
      !isUnlocked ||
      !masterPassword ||
      !bSettings?.autoBackupEnabled ||
      !bSettings.autoBackupIntervalMinutes ||
      bSettings.autoBackupIntervalMinutes <= 0
    ) {
      return;
    }

    const intervalMs = bSettings.autoBackupIntervalMinutes * 60_000;
    const timerId = window.setInterval(async () => {
      try {
        const envelope = await persistVault(
          savedConnections,
          folders,
          settings,
          masterPassword
        );
        saveLocalSnapshot(envelope, 'auto', bSettings.retentionCount ?? 20);
        const diskRes = await saveBackupToServerDisk(
          envelope,
          bSettings.retentionCount ?? 20,
          'auto'
        );
        if (diskRes.ok) {
          const updatedSettings: VaultSettings = {
            ...settings,
            backupSettings: {
              ...bSettings,
              lastBackupAt: diskRes.savedAt || new Date().toISOString(),
            },
          };
          setSettings(updatedSettings);
        }
      } catch {
        // otomatik yedekleme arka planda sessizce başarısız olursa bir sonraki turda tekrar dener
      }
    }, intervalMs);

    return () => window.clearInterval(timerId);
  }, [isUnlocked, masterPassword, savedConnections, folders, settings, persistVault]);

  const commitSettings = useCallback(
    (nextSettings: VaultSettings) => {
      setSettings(nextSettings);
      if (masterPassword) {
        void persistVault(savedConnections, folders, nextSettings, masterPassword);
      }
    },
    [masterPassword, savedConnections, folders, persistVault]
  );

  // Bağlantı CRUD
  const handleSaveConnection = (profile: ConnectionProfile) => {
    const normalizedGroup = normalizeFolderPath(profile.group || DEFAULT_ROOT_GROUP) || DEFAULT_ROOT_GROUP;
    const finalProfile: ConnectionProfile = {
      ...profile,
      group: normalizedGroup,
      id: profile.id.startsWith('live-') ? crypto.randomUUID() : profile.id,
      updatedAt: new Date().toISOString(),
    };
    const exists = savedConnections.some((c) => c.id === finalProfile.id);
    const nextConnections = exists
      ? savedConnections.map((c) => (c.id === finalProfile.id ? finalProfile : c))
      : [...savedConnections, finalProfile];
    const nextFolders = [...folders, ...expandFolderAncestors(normalizedGroup)];
    commitVaultState(nextConnections, nextFolders);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.connectionId === finalProfile.id
          ? { ...tab, title: finalProfile.name, kind: finalProfile.protocol }
          : tab
      )
    );
    setConnectionModal(null);
  };

  const handleDuplicateConnection = (profile: ConnectionProfile) => {
    const now = new Date().toISOString();
    const clone: ConnectionProfile = {
      ...profile,
      id: crypto.randomUUID(),
      name: `${profile.name} (Kopya)`,
      createdAt: now,
      updatedAt: now,
      lastConnectedAt: undefined,
    };
    commitVaultState([...savedConnections, clone], folders);
  };

  const handleMoveConnection = (connectionId: string, targetFolderRaw: string) => {
    const targetFolder = normalizeFolderPath(targetFolderRaw) || DEFAULT_ROOT_GROUP;
    const current = savedConnections.find((c) => c.id === connectionId);
    if (!current || normalizeFolderPath(current.group || DEFAULT_ROOT_GROUP) === targetFolder) {
      return;
    }
    const nextConnections = savedConnections.map((c) =>
      c.id === connectionId
        ? { ...c, group: targetFolder, updatedAt: new Date().toISOString() }
        : c
    );
    commitVaultState(nextConnections, [...folders, targetFolder]);
  };

  const handleMoveFolder = (sourceFolderRaw: string, targetParentRaw: string | null) => {
    const sourceNorm = normalizeFolderPath(sourceFolderRaw);
    const result = moveFolderPath(sourceNorm, targetParentRaw, folders, savedConnections);
    if (!result.moved) return;
    commitVaultState(result.connections, result.folders);
    if (selectedFolder && isInFolderSubtree(selectedFolder, sourceNorm)) {
      const suffix = selectedFolder.slice(sourceNorm.length);
      setSelectedFolder(`${result.nextPath}${suffix}`);
    }
  };

  const handleConfirmDeleteConnection = () => {
    if (!deleteCandidate) return;
    const id = deleteCandidate.id;
    commitVaultState(
      savedConnections.filter((c) => c.id !== id),
      folders
    );
    setTabs((prev) => {
      const remaining = prev.filter((t) => t.connectionId !== id);
      if (activeTabId === `conn-${id}`) {
        setActiveTabId(remaining[remaining.length - 1]?.id ?? HOME_TAB.id);
      }
      return remaining.length > 0 ? remaining : [HOME_TAB];
    });
    setDeleteCandidate(null);
  };

  // Klasör / Grup CRUD
  const handleFolderModalSubmit = (nextPathRaw: string, oldPathRaw?: string) => {
    const nextPath = normalizeFolderPath(nextPathRaw);
    if (!nextPath) return;

    if (oldPathRaw) {
      const renamed = renameFolderPath(oldPathRaw, nextPath, folders, savedConnections);
      commitVaultState(renamed.connections, renamed.folders);
      if (selectedFolder && isInFolderSubtree(selectedFolder, oldPathRaw)) {
        const suffix = selectedFolder.slice(normalizeFolderPath(oldPathRaw).length);
        setSelectedFolder(`${renamed.nextPath}${suffix}`);
      }
    } else {
      const nextFolders = collectAllFolderPaths([...folders, nextPath], savedConnections);
      commitVaultState(savedConnections, nextFolders);
      setSelectedFolder(nextPath);
    }
    setFolderModal(null);
  };

  const handleConfirmDeleteFolder = () => {
    if (!deleteFolderCandidate) return;
    const target = deleteFolderCandidate;
    const removedConnIds = new Set(
      savedConnections
        .filter((c) => isInFolderSubtree(c.group || DEFAULT_ROOT_GROUP, target))
        .map((c) => c.id)
    );
    const nextConnections = savedConnections.filter((c) => !removedConnIds.has(c.id));
    const nextFolders = folders.filter((f) => !isInFolderSubtree(f, target));
    commitVaultState(nextConnections, nextFolders);
    if (selectedFolder && isInFolderSubtree(selectedFolder, target)) {
      setSelectedFolder(null);
    }
    if (removedConnIds.size > 0) {
      setTabs((prev) => {
        const remaining = prev.filter(
          (t) => !t.connectionId || !removedConnIds.has(t.connectionId)
        );
        if (remaining.every((t) => t.id !== activeTabId)) {
          setActiveTabId(remaining[remaining.length - 1]?.id ?? HOME_TAB.id);
        }
        return remaining.length > 0 ? remaining : [HOME_TAB];
      });
    }
    setDeleteFolderCandidate(null);
  };

  const handleClearAllConnections = useCallback(() => {
    commitVaultState([], []);
    setSelectedFolder(null);
  }, [commitVaultState]);

  const handleMRemoteRestore = useCallback(
    (payload: {
      connections: ConnectionProfile[];
      folders: string[];
      mode: 'merge' | 'replace';
    }) => {
      const nextConnections =
        payload.mode === 'replace'
          ? payload.connections
          : [...savedConnections, ...payload.connections];
      const nextFolders =
        payload.mode === 'replace'
          ? collectAllFolderPaths(payload.folders, payload.connections)
          : collectAllFolderPaths([...folders, ...payload.folders], nextConnections);
      commitVaultState(nextConnections, nextFolders);
      if (payload.mode === 'replace') {
        setSelectedFolder(null);
        setTabs((prev) =>
          prev.filter(
            (t) =>
              !t.closable ||
              t.kind === 'vault' ||
              t.kind === 'security' ||
              t.kind === 'backup' ||
              t.kind === 'architecture'
          )
        );
        setActiveTabId(HOME_TAB.id);
      } else {
        setActiveTabId(HOME_TAB.id);
      }
      setMremoteModalOpen(false);
      showNotice(
        `mRemoteNG yedeği geri yüklendi: ${payload.connections.length} bağlantı ve ${payload.folders.length} klasör aktarıldı.`
      );
    },
    [savedConnections, folders, commitVaultState, showNotice]
  );

  const handleMobaXtermRestore = useCallback(
    (payload: {
      connections: ConnectionProfile[];
      folders: string[];
      mode: 'merge' | 'replace';
    }) => {
      const nextConnections =
        payload.mode === 'replace'
          ? payload.connections
          : [...savedConnections, ...payload.connections];
      const nextFolders =
        payload.mode === 'replace'
          ? collectAllFolderPaths(payload.folders, payload.connections)
          : collectAllFolderPaths([...folders, ...payload.folders], nextConnections);
      commitVaultState(nextConnections, nextFolders);
      if (payload.mode === 'replace') {
        setSelectedFolder(null);
        setTabs((prev) =>
          prev.filter(
            (t) =>
              !t.closable ||
              t.kind === 'vault' ||
              t.kind === 'security' ||
              t.kind === 'backup' ||
              t.kind === 'architecture'
          )
        );
      }
      setActiveTabId(HOME_TAB.id);
      setMobaxtermModalOpen(false);
      setMobaxtermInitialFile(null);
      showNotice(
        `MobaXterm yedeği geri yüklendi: ${payload.connections.length} bağlantı ve ${payload.folders.length} klasör aktarıldı.`
      );
    },
    [savedConnections, folders, commitVaultState, showNotice]
  );

  const handleMarkConnected = useCallback(
    (profileId: string) => {
      if (!savedConnections.some((c) => c.id === profileId)) return;
      const now = new Date().toISOString();
      setSavedConnections((prev) => {
        const next = prev.map((c) => (c.id === profileId ? { ...c, lastConnectedAt: now } : c));
        if (masterPassword) {
          void persistVault(next, folders, settings, masterPassword);
        }
        return next;
      });
    },
    [savedConnections, folders, masterPassword, settings, persistVault]
  );

  const handleChangeMasterPassword = async (currentPass: string, newPass: string) => {
    if (currentPass !== masterPassword) {
      throw new Error('Mevcut ana parola hatalı.');
    }
    await persistVault(savedConnections, folders, settings, newPass);
    setMasterPassword(newPass);
  };

  const handleExportEncryptedVault = async () => {
    const envelope = await persistVault(savedConnections, folders, settings, masterPassword);
    downloadEnvelopeJson(envelope);
  };

  const handleBackupToLocation = async (): Promise<string> => {
    const envelope = await persistVault(savedConnections, folders, settings, masterPassword);
    saveLocalSnapshot(envelope, 'manual', settings.backupSettings?.retentionCount ?? 20);
    const result = await saveBackupToChosenLocation(envelope, 'manual');
    if (result.method === 'cancelled') {
      return 'Yedek kaydetme işlemi iptal edildi.';
    }
    const nextSettings: VaultSettings = {
      ...settings,
      backupSettings: {
        ...(settings.backupSettings ?? DEFAULT_VAULT_SETTINGS.backupSettings!),
        lastBackupAt: new Date().toISOString(),
      },
    };
    setSettings(nextSettings);
    void persistVault(savedConnections, folders, nextSettings, masterPassword);
    return result.method === 'picker'
      ? `Yedek seçtiğiniz konuma kaydedildi (${result.fileName}).`
      : `Yedek dosyanız indirildi (${result.fileName}).`;
  };

  const handleBackupToServerDisk = async (): Promise<string> => {
    const envelope = await persistVault(savedConnections, folders, settings, masterPassword);
    const retention = settings.backupSettings?.retentionCount ?? 20;
    saveLocalSnapshot(envelope, 'manual', retention);
    const res = await saveBackupToServerDisk(envelope, retention, 'manual');
    if (!res.ok) {
      throw new Error(res.message || 'Sunucu diskine yedek alınamadı.');
    }
    const nextSettings: VaultSettings = {
      ...settings,
      backupSettings: {
        ...(settings.backupSettings ?? DEFAULT_VAULT_SETTINGS.backupSettings!),
        lastBackupAt: res.savedAt || new Date().toISOString(),
      },
    };
    setSettings(nextSettings);
    void persistVault(savedConnections, folders, nextSettings, masterPassword);
    return `Sunucu diskine yedek alındı (${res.fileName}).`;
  };

  const handleRestoreEnvelope = async (
    envelope: EncryptedVaultEnvelope,
    mode: 'merge' | 'replace',
    customPassword?: string
  ) => {
    const passToUse = customPassword || masterPassword;
    const payload = await decryptVault(envelope, passToUse);
    const incomingConnections = payload.connections || [];
    const incomingFolders = payload.folders || [];

    const nextConnections =
      mode === 'replace'
        ? incomingConnections
        : [
            ...savedConnections,
            ...incomingConnections.map((c) =>
              savedConnections.some((existing) => existing.id === c.id)
                ? { ...c, id: crypto.randomUUID() }
                : c
            ),
          ];
    const nextFolders =
      mode === 'replace'
        ? collectAllFolderPaths(incomingFolders, nextConnections)
        : collectAllFolderPaths([...folders, ...incomingFolders], nextConnections);
    commitVaultState(nextConnections, nextFolders);
    if (mode === 'replace') {
      setSelectedFolder(null);
      setTabs((prev) =>
        prev.filter(
          (t) =>
            !t.closable ||
            t.kind === 'vault' ||
            t.kind === 'security' ||
            t.kind === 'backup' ||
            t.kind === 'architecture'
        )
      );
    }
    showNotice(
      `Yedek geri yüklendi: ${incomingConnections.length} bağlantı (${mode === 'replace' ? 'üzerine yazıldı' : 'birleştirildi'}).`
    );
  };

  const handleToggleTheme = () => {
    const nextTheme: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    if (isUnlocked) {
      commitSettings({ ...settings, theme: nextTheme });
    }
  };

  // Sekme açma / çoklu oturum
  const openSavedConnectionTab = (profile: ConnectionProfile, openSftp = false) => {
    const tabId = `conn-${profile.id}`;
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === tabId);
      if (existing) {
        if (openSftp && !existing.openSftp) {
          return prev.map((t) => (t.id === tabId ? { ...t, openSftp: true } : t));
        }
        return prev;
      }
      return [
        ...prev,
        {
          id: tabId,
          kind: profile.protocol,
          title: profile.name,
          connectionId: profile.id,
          closable: true,
          ...(openSftp ? { openSftp: true } : {}),
        },
      ];
    });
    setActiveTabId(tabId);
    setMobileDrawerOpen(false);
  };

  const openFolderAllConnections = (folderPath: string) => {
    const items = getConnectionsInFolder(folderPath, savedConnections);
    if (items.length === 0) return;
    setTabs((prev) => {
      const next = [...prev];
      for (const item of items) {
        const tabId = `conn-${item.id}`;
        if (!next.some((t) => t.id === tabId)) {
          next.push({
            id: tabId,
            kind: item.protocol,
            title: item.name,
            connectionId: item.id,
            closable: true,
          });
        }
      }
      return next;
    });
    setActiveTabId(`conn-${items[0].id}`);
    setMobileDrawerOpen(false);
  };

  const openQuickConnectSession = (profile: ConnectionProfile, saveToVault: boolean) => {
    const sessionId = profile.id.startsWith('live-') ? profile.id : `live-${crypto.randomUUID()}`;
    const liveProfile = { ...profile, id: sessionId };
    const tabId = `conn-${sessionId}`;
    setLiveSessions((prev) => ({ ...prev, [sessionId]: liveProfile }));
    setTabs((prev) => [
      ...prev,
      {
        id: tabId,
        kind: liveProfile.protocol,
        title: liveProfile.name,
        connectionId: sessionId,
        closable: true,
      },
    ]);
    setActiveTabId(tabId);
    setMobileDrawerOpen(false);

    if (saveToVault && isUnlocked) {
      const normalizedGroup = normalizeFolderPath(profile.group || DEFAULT_ROOT_GROUP) || DEFAULT_ROOT_GROUP;
      const stored: ConnectionProfile = {
        ...profile,
        id: crypto.randomUUID(),
        group: normalizedGroup,
        updatedAt: new Date().toISOString(),
      };
      commitVaultState([...savedConnections, stored], [...folders, normalizedGroup]);
    }
  };

  const duplicateTabSession = (tab: WorkspaceTab) => {
    if (!tab.connectionId) return;
    const base =
      liveSessions[tab.connectionId] ||
      savedConnections.find((c) => c.id === tab.connectionId);
    if (!base) return;
    openQuickConnectSession(base, false);
  };

  const openStaticTab = (
    kind: 'vault' | 'security' | 'backup' | 'architecture' | 'quickconnect'
  ) => {
    const tabMap: Record<typeof kind, { id: string; title: string }> = {
      vault: { id: 'tab-vault', title: 'Password Manager' },
      security: { id: 'tab-security', title: 'Güvenlik Ayarları' },
      backup: { id: 'tab-backup', title: 'Yedekleme Merkezi' },
      architecture: { id: 'tab-architecture', title: 'Mimari & Lisans' },
      quickconnect: { id: 'tab-quickconnect', title: 'Hızlı Bağlan Paneli' },
    };
    const { id: tabId, title } = tabMap[kind];
    setTabs((prev) => {
      if (prev.some((t) => t.id === tabId)) return prev;
      return [...prev, { id: tabId, kind, title, closable: true }];
    });
    setActiveTabId(tabId);
    setMobileDrawerOpen(false);
  };

  const closeTab = (tabId: string) => {
    setTabs((prev) => {
      const target = prev.find((t) => t.id === tabId);
      if (target?.connectionId && liveSessions[target.connectionId]) {
        setLiveSessions((curr) => {
          const copy = { ...curr };
          delete copy[target.connectionId!];
          return copy;
        });
      }
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = next[Math.min(idx, next.length - 1)] ?? HOME_TAB;
        setActiveTabId(fallback.id);
      }
      return next.length > 0 ? next : [HOME_TAB];
    });
  };

  const closeOtherTabs = (keepTabId: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => !t.closable || t.id === keepTabId);
      const keptLiveIds = new Set(next.map((t) => t.connectionId).filter(Boolean));
      setLiveSessions((curr) => {
        const copy: Record<string, ConnectionProfile> = {};
        for (const [k, v] of Object.entries(curr)) {
          if (keptLiveIds.has(k)) copy[k] = v;
        }
        return copy;
      });
      setActiveTabId(keepTabId);
      return next.length > 0 ? next : [HOME_TAB];
    });
  };

  const allFolderPaths = useMemo(
    () => collectAllFolderPaths(folders, savedConnections),
    [folders, savedConnections]
  );

  const deleteFolderCount = useMemo(() => {
    if (!deleteFolderCandidate) return 0;
    return getConnectionsInFolder(deleteFolderCandidate, savedConnections).length;
  }, [deleteFolderCandidate, savedConnections]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? HOME_TAB,
    [tabs, activeTabId]
  );

  const activeSavedConnection = useMemo(() => {
    if (!activeTab.connectionId) return null;
    return savedConnections.find((c) => c.id === activeTab.connectionId) ?? null;
  }, [activeTab.connectionId, savedConnections]);

  const activeHostForScan = useMemo(() => {
    if (!activeTab.connectionId) return undefined;
    return (
      liveSessions[activeTab.connectionId]?.host ||
      savedConnections.find((c) => c.id === activeTab.connectionId)?.host
    );
  }, [activeTab.connectionId, liveSessions, savedConnections]);

  const openSshTabCount = useMemo(
    () => tabs.filter((t) => t.kind === 'ssh').length,
    [tabs]
  );

  const hasOpenSessions = useMemo(
    () => tabs.some((t) => t.kind === 'rdp' || t.kind === 'ssh' || t.kind === 'ftp'),
    [tabs]
  );

  const handleSaveConnectionFile = async () => {
    if (!isUnlocked || !masterPassword) return;
    try {
      const envelope = await persistVault(savedConnections, folders, settings, masterPassword);
      const retention = settings.backupSettings?.retentionCount ?? 20;
      saveLocalSnapshot(envelope, 'manual', retention);
      void saveBackupToServerDisk(envelope, retention, 'manual');
      showNotice('Bağlantı dosyası şifrelenerek kaydedildi ve yedeklendi.');
    } catch {
      showNotice('Bağlantı dosyası kaydedilemedi.', 'error');
    }
  };

  const handleSaveConnectionFileAs = async () => {
    if (!isUnlocked || !masterPassword) return;
    try {
      const msg = await handleBackupToLocation();
      showNotice(msg, 'ok');
    } catch {
      showNotice('Farklı kaydet işlemi tamamlanamadı.', 'error');
    }
  };

  const handleOpenFileSelected = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xml')) {
      if (!isUnlocked) {
        showNotice('mRemoteNG XML dosyasını içe aktarmak için önce Password Manager kilidini açın.', 'warn');
        return;
      }
      setMremoteModalOpen(true);
      return;
    }
    if (lower.endsWith('.mxtsessions') || lower.endsWith('.ini')) {
      if (!isUnlocked) {
        showNotice('MobaXterm dosyasını içe aktarmak için önce Password Manager kilidini açın.', 'warn');
        return;
      }
      setMobaxtermInitialFile(file);
      setMobaxtermModalOpen(true);
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<EncryptedVaultEnvelope>;
      if (parsed.format !== 'uzakbag-vault' || !parsed.ciphertext || !parsed.salt || !parsed.iv) {
        showNotice('Geçersiz dosya formatı. .vault.json, mRemoteNG .xml veya MobaXterm .mxtsessions seçin.', 'warn');
        return;
      }
      setImportPassDraft('');
      setImportModeDraft(isUnlocked ? 'merge' : 'replace');
      setImportError(null);
      setPendingVaultImport({
        fileName: file.name,
        envelope: parsed as EncryptedVaultEnvelope,
      });
    } catch {
      showNotice('Seçilen dosya okunamadı.', 'error');
    }
  };

  const handleConfirmPendingVaultImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingVaultImport) return;
    setImportingFile(true);
    setImportError(null);
    try {
      if (isUnlocked) {
        await handleRestoreEnvelope(
          pendingVaultImport.envelope,
          importModeDraft,
          importPassDraft
        );
      } else {
        await handleImportVault(pendingVaultImport.envelope, importPassDraft);
        showNotice(`Yedek dosyası açıldı: ${pendingVaultImport.fileName}`);
      }
      setPendingVaultImport(null);
      setImportPassDraft('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Parola hatalı veya dosya bozuk.');
    } finally {
      setImportingFile(false);
    }
  };

  // Kısayol ref'lerini güncel tut
  shortcutHandlersRef.current = {
    save: () => void handleSaveConnectionFile(),
    saveAs: () => void handleSaveConnectionFileAs(),
    openFile: () => fileOpenInputRef.current?.click(),
    newConn: () =>
      setConnectionModal({ profile: null, defaultGroup: selectedFolder || undefined }),
    newFolder: () =>
      setFolderModal({ mode: 'create', initialParent: selectedFolder || undefined }),
  };

  const handleCaptureActiveScreenshot = () => {
    if (activeTab.kind !== 'rdp' || !activeTab.connectionId) {
      showNotice('Ekran görüntüsü almak için aktif bir RDP oturumu açın.', 'warn');
      return;
    }
    const canvas = document.querySelector(
      `canvas[data-rdp-canvas="${activeTab.connectionId}"]`
    ) as HTMLCanvasElement | null;
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
      showNotice('Aktif RDP ekranı henüz çizilmediği için görüntü alınamadı.', 'warn');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const shot: ScreenshotItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: canvas.dataset.rdpName || activeTab.title,
        dataUrl,
        width: canvas.width,
        height: canvas.height,
        createdAt: new Date().toISOString(),
      };
      setScreenshots((prev) => [shot, ...prev].slice(0, 24));
      showNotice(`Ekran görüntüsü kaydedildi: ${shot.title} (${shot.width}×${shot.height}).`);
    } catch {
      showNotice('Ekran görüntüsü oluşturulamadı.', 'error');
    }
  };

  const handleQuickBarProtocolChange = (next: ProtocolType) => {
    setQbProtocol(next);
    if (next === 'rdp' && (qbPort === '22' || qbPort === '21' || qbPort === '990')) setQbPort('3389');
    if (next === 'ssh' && (qbPort === '3389' || qbPort === '21' || qbPort === '990')) setQbPort('22');
    if (next === 'ftp' && (qbPort === '3389' || qbPort === '22')) setQbPort('21');
  };

  const handleQuickBarConnect = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedHost = qbHost.trim();
    const parsedPort = Number(qbPort);
    if (!trimmedHost || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      showNotice('Lütfen geçerli bir sunucu adresi ve port (1–65535) girin.', 'warn');
      return;
    }
    const now = new Date().toISOString();
    openQuickConnectSession(
      {
        id: `live-${crypto.randomUUID()}`,
        name: `${trimmedHost}:${parsedPort}`,
        group: selectedFolder || DEFAULT_ROOT_GROUP,
        protocol: qbProtocol,
        host: trimmedHost,
        port: parsedPort,
        username: qbUser.trim(),
        password: qbPass,
        tags: [],
        rdp:
          qbProtocol === 'rdp'
            ? {
                keyboardLayout: settings.defaultKeyboardLayout,
                resolution: 'fullscreen',
                colorDepth: 32,
                redirectClipboard: true,
                redirectDrives: false,
                redirectAudio: false,
                hiDpiScaling: true,
              }
            : undefined,
        ssh:
          qbProtocol === 'ssh'
            ? {
                authMethod: 'password',
                fontSize: 13,
                locale: 'tr_TR.UTF-8',
                keepAliveSeconds: 30,
              }
            : undefined,
        ftp: qbProtocol === 'ftp' ? { secure: parsedPort === 990 ? 'implicit' : 'none', initialPath: '/' } : undefined,
        createdAt: now,
        updatedAt: now,
      },
      false
    );
  };

  const handleMultiSshSend = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = multiSshInput.trim();
    if (!cmd) return;
    if (openSshTabCount === 0) {
      showNotice('Önce en az bir SSH sekmesi açın.', 'warn');
      return;
    }
    multiSshCounterRef.current += 1;
    setMultiSshCommand({ id: multiSshCounterRef.current, text: cmd });
    setMultiSshInput('');
    showNotice(`Komut ${openSshTabCount} açık SSH sekmesine iletildi: ${cmd}`);
  };

  const handleCreateConnectionFromPort = (
    host: string,
    port: number,
    protocol: ProtocolType
  ) => {
    const now = new Date().toISOString();
    setConnectionModal({
      profile: {
        id: `live-port-${crypto.randomUUID()}`,
        name: `${host}:${port}`,
        group: selectedFolder || DEFAULT_ROOT_GROUP,
        protocol,
        host,
        port,
        username: '',
        password: '',
        tags: [],
        ftp: protocol === 'ftp' ? { secure: port === 990 ? 'implicit' : 'none', initialPath: '/' } : undefined,
        createdAt: now,
        updatedAt: now,
      },
    });
  };

  const renderSidebar = () => (
    <ConnectionTreeSidebar
      isUnlocked={isUnlocked}
      hasExistingVault={hasExistingVault}
      theme={theme}
      connections={savedConnections}
      folders={allFolderPaths}
      activeTabId={activeTabId}
      selectedFolder={selectedFolder}
      onGoHome={() => {
        setActiveTabId(HOME_TAB.id);
        setMobileDrawerOpen(false);
      }}
      onSelectFolder={(path) => setSelectedFolder(path)}
      onOpenConnection={(profile) => openSavedConnectionTab(profile, false)}
      onOpenSftp={(profile) => openSavedConnectionTab(profile, true)}
      onOpenFolderAll={openFolderAllConnections}
      onNewConnection={(defaultGroup, protocol) =>
        setConnectionModal({ profile: null, defaultGroup, defaultProtocol: protocol })
      }
      onNewFolder={(parentPath) =>
        setFolderModal({ mode: 'create', initialParent: parentPath })
      }
      onRenameFolder={(folderPath) =>
        setFolderModal({ mode: 'rename', initialPath: folderPath })
      }
      onDeleteFolder={(folderPath) => setDeleteFolderCandidate(folderPath)}
      onMoveConnection={handleMoveConnection}
      onMoveFolder={handleMoveFolder}
      onDuplicateConnection={handleDuplicateConnection}
      onEditConnection={(profile) => setConnectionModal({ profile })}
      onDeleteConnection={(profile) => setDeleteCandidate(profile)}
      onOpenVaultSettings={() => openStaticTab('vault')}
      onOpenSecuritySettings={() => openStaticTab('security')}
      onOpenBackupCenter={() => openStaticTab('backup')}
      onOpenArchitecture={() => openStaticTab('architecture')}
      onToggleTheme={handleToggleTheme}
      onLockVault={handleLockVault}
      onCollapseSidebar={() => {
        setSidebarOpen(false);
        setMobileDrawerOpen(false);
      }}
    />
  );

  return (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Gizli dosya seçici (Ctrl+O / .vault.json / .xml / .mxtsessions / .ini) */}
      <input
        ref={fileOpenInputRef}
        type="file"
        accept=".json,.xml,.mxtsessions,.ini,application/json,text/xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleOpenFileSelected(f);
        }}
      />

      {/* Üst Masaüstü Menü Çubuğu (Dosya / Görünüm / Araçlar / Yardım) */}
      <AppMenuBar
        isUnlocked={isUnlocked}
        sidebarOpen={sidebarOpen}
        showQuickConnectBar={showQuickConnectBar}
        showMultiSshBar={showMultiSshBar}
        toolbarsLocked={toolbarsLocked}
        isFullscreen={isFullscreen}
        hasActiveConnection={Boolean(activeSavedConnection)}
        hasOpenSessions={hasOpenSessions}
        unreadNotifications={unreadNotifications}
        screenshotCount={screenshots.length}
        tabs={tabs}
        activeTabId={activeTabId}
        onNewConnection={() =>
          setConnectionModal({ profile: null, defaultGroup: selectedFolder || undefined })
        }
        onNewFolder={() =>
          setFolderModal({ mode: 'create', initialParent: selectedFolder || undefined })
        }
        onNewConnectionFile={() => setActiveToolModal('confirm-new-file')}
        onOpenConnectionFile={() => fileOpenInputRef.current?.click()}
        onSaveConnectionFile={() => void handleSaveConnectionFile()}
        onSaveConnectionFileAs={() => void handleSaveConnectionFileAs()}
        onDeleteActiveConnection={() => {
          if (activeSavedConnection) setDeleteCandidate(activeSavedConnection);
        }}
        onRenameActiveConnection={() => {
          if (activeSavedConnection) setConnectionModal({ profile: activeSavedConnection });
        }}
        onDuplicateActiveConnection={() => {
          if (activeSavedConnection) {
            handleDuplicateConnection(activeSavedConnection);
            showNotice(`Bağlantı çoğaltıldı: ${activeSavedConnection.name}`);
          }
        }}
        onReconnectAll={() => {
          setReconnectSignal((n) => n + 1);
          showNotice('Tüm açık bağlantılara yeniden bağlanma sinyali gönderildi.');
        }}
        onImportMRemoteXml={() => setMremoteModalOpen(true)}
        onImportMobaXterm={() => {
          setMobaxtermInitialFile(null);
          setMobaxtermModalOpen(true);
        }}
        onImportVaultFile={() => fileOpenInputRef.current?.click()}
        onExportVaultFile={() => void handleExportEncryptedVault()}
        onLockVault={handleLockVault}
        onAddConnectionPanel={() => openStaticTab('quickconnect')}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onOpenConfig={() => openStaticTab('vault')}
        onOpenSecuritySettings={() => openStaticTab('security')}
        onOpenBackupCenter={() => openStaticTab('backup')}
        onOpenNotifications={() => {
          setUnreadNotifications(0);
          setActiveToolModal('notifications');
        }}
        onOpenScreenshots={() => setActiveToolModal('screenshots')}
        onJumpToTab={(tabId) => setActiveTabId(tabId)}
        onResetLayout={() => {
          setSidebarOpen(DEFAULT_UI_LAYOUT.sidebarOpen);
          setShowQuickConnectBar(DEFAULT_UI_LAYOUT.showQuickConnectBar);
          setShowMultiSshBar(DEFAULT_UI_LAYOUT.showMultiSshBar);
          setToolbarsLocked(DEFAULT_UI_LAYOUT.toolbarsLocked);
          showNotice('Görünüm düzeni varsayılana sıfırlandı.');
        }}
        onToggleLockToolbars={() => setToolbarsLocked((v) => !v)}
        onToggleQuickConnectBar={() => setShowQuickConnectBar((v) => !v)}
        onToggleMultiSshBar={() => setShowMultiSshBar((v) => !v)}
        onToggleFullscreen={toggleFullscreen}
        onOpenSshFileTransfer={() => {
          if (activeTab.kind === 'ssh') {
            setOpenSftpSignal((n) => n + 1);
          } else {
            setActiveToolModal('ssh-picker');
          }
        }}
        onNewFtpConnection={() =>
          setConnectionModal({
            profile: null,
            defaultGroup: selectedFolder || undefined,
            defaultProtocol: 'ftp',
          })
        }
        onOpenPortScan={() => setActiveToolModal('portscan')}
        onOpenPasswordGenerator={() => setActiveToolModal('password-gen')}
        onOpenSystemHealth={() => setActiveToolModal('system-health')}
        onOpenComponentsCheck={() => setActiveToolModal('components')}
        onOpenHelp={() => setActiveToolModal('help')}
        onOpenArchitecture={() => openStaticTab('architecture')}
        onCheckUpdates={() => setActiveToolModal('updates')}
        onOpenAbout={() => setActiveToolModal('about')}
      />

      {/* Hızlı Bağlan Çubuğu */}
      {isUnlocked && showQuickConnectBar && (
        <form
          onSubmit={handleQuickBarConnect}
          className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5 shrink-0 text-xs"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 pr-1">
            {toolbarsLocked ? (
              <Lock className="w-3 h-3 opacity-60" />
            ) : (
              <Zap className="w-3 h-3 text-blue-600 dark:text-blue-400" />
            )}
            <span className="hidden sm:inline">Hızlı Bağlan:</span>
          </span>
          <select
            value={qbProtocol}
            onChange={(e) => handleQuickBarProtocolChange(e.target.value as ProtocolType)}
            aria-label="Hızlı bağlan protokolü"
            className="h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-600"
          >
            <option value="rdp">RDP</option>
            <option value="ssh">SSH</option>
            <option value="ftp">FTP/FTPS</option>
          </select>
          <input
            type="text"
            value={qbHost}
            onChange={(e) => setQbHost(e.target.value)}
            placeholder="Sunucu IP / Alan adı"
            className="h-7 w-40 sm:w-44 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <input
            type="number"
            min={1}
            max={65535}
            value={qbPort}
            onChange={(e) => setQbPort(e.target.value)}
            placeholder="Port"
            aria-label="Port"
            className="h-7 w-16 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-xs focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <input
            type="text"
            value={qbUser}
            onChange={(e) => setQbUser(e.target.value)}
            placeholder="Kullanıcı"
            className="h-7 w-28 sm:w-32 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <input
            type="password"
            value={qbPass}
            onChange={(e) => setQbPass(e.target.value)}
            placeholder="Parola"
            className="h-7 w-28 sm:w-32 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <button
            type="submit"
            className="h-7 px-2.5 inline-flex items-center gap-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            <span>Bağlan</span>
          </button>
          {!toolbarsLocked && (
            <button
              type="button"
              onClick={() => setShowQuickConnectBar(false)}
              title="Hızlı Bağlan çubuğunu gizle"
              aria-label="Hızlı Bağlan çubuğunu gizle"
              className="ml-auto p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
      )}

      {/* Çoklu SSH Komut Çubuğu */}
      {isUnlocked && showMultiSshBar && (
        <form
          onSubmit={handleMultiSshSend}
          className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0 text-xs"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
            <Terminal className="w-3.5 h-3.5" />
            <span>Çoklu SSH ({openSshTabCount}):</span>
          </span>
          <input
            type="text"
            value={multiSshInput}
            onChange={(e) => setMultiSshInput(e.target.value)}
            placeholder={
              openSshTabCount > 0
                ? 'Tüm açık SSH sekmelerine gönderilecek komutu yazın...'
                : 'Önce en az bir SSH sekmesi açın'
            }
            disabled={openSshTabCount === 0}
            className="flex-1 min-w-0 h-7 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-emerald-600 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={openSshTabCount === 0 || !multiSshInput.trim()}
            className="h-7 px-2.5 inline-flex items-center gap-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Send className="w-3 h-3" />
            <span>Gönder</span>
          </button>
          {!toolbarsLocked && (
            <button
              type="button"
              onClick={() => setShowMultiSshBar(false)}
              title="Çoklu SSH çubuğunu gizle"
              aria-label="Çoklu SSH çubuğunu gizle"
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
      )}

      {/* Gövde: Sol Bağlantı Ağacı + Ana Sekmeli Çalışma Alanı */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {sidebarOpen && (
          <aside className="hidden md:block w-[276px] shrink-0 h-full">{renderSidebar()}</aside>
        )}

        {mobileDrawerOpen && (
          <div
            className="fixed inset-0 z-40 md:hidden bg-slate-950/45 flex"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileDrawerOpen(false);
            }}
          >
            <div className="w-[288px] max-w-[85vw] h-full shadow-xl">{renderSidebar()}</div>
          </div>
        )}

        {/* Ana Çalışma Alanı */}
        <div className="flex-1 flex flex-col min-w-0 h-full">
          {/* Sekme Çubuğu */}
          <header className="h-12 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 px-2 shrink-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Kenar çubuğunu aç"
              className="hidden md:inline-flex p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Menüyü aç"
            className="md:hidden inline-flex p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="flex-1 flex items-center gap-1 overflow-x-auto thin-scroll min-w-0 h-full py-1.5">
            {tabs.map((tab) => {
              const active = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabContextMenu({
                      x: Math.min(e.clientX, window.innerWidth - 200),
                      y: Math.min(e.clientY, window.innerHeight - 140),
                      tab,
                    });
                  }}
                  role="tab"
                  aria-selected={active}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveTabId(tab.id);
                    }
                  }}
                  className={`group flex items-center gap-2 h-full px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[220px] ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 border border-transparent'
                  }`}
                >
                  {tab.kind === 'overview' && <KeyRound className="w-3.5 h-3.5 shrink-0" />}
                  {tab.kind === 'ssh' && (
                    <Terminal className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  {tab.kind === 'rdp' && (
                    <Monitor className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  )}
                  {tab.kind === 'ftp' && (
                    <FolderSync className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  )}
                  {tab.kind === 'vault' && <KeyRound className="w-3.5 h-3.5 shrink-0" />}
                  {tab.kind === 'security' && (
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  {tab.kind === 'backup' && (
                    <HardDrive className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  )}
                  {tab.kind === 'architecture' && <Layers className="w-3.5 h-3.5 shrink-0" />}
                  {tab.kind === 'quickconnect' && <LayoutGrid className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />}
                  <span className="truncate">{tab.title}</span>
                  {tab.closable && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      aria-label={`${tab.title} sekmesini kapat`}
                      className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {isUnlocked && (
            <button
              type="button"
              onClick={() => setQuickLauncherOpen(true)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Ara</span>
              <kbd className="hidden lg:inline-block text-[10px] font-mono text-slate-400 border border-slate-200 dark:border-slate-700 rounded px-1">
                Alt+M
              </kbd>
            </button>
          )}
        </header>

        {/* Sekme İçerikleri (aktif bağlantılar sekme değiştiğinde kapanmasın diye DOM'da canlı tutulur) */}
        <main className="flex-1 min-h-0 relative overflow-hidden">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;

            if (tab.kind === 'overview') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  {isUnlocked ? (
                    <ConnectionsHomeView
                      connections={savedConnections}
                      folders={allFolderPaths}
                      selectedFolder={selectedFolder}
                      defaultKeyboardLayout={settings.defaultKeyboardLayout}
                      onSelectFolder={(path) => setSelectedFolder(path)}
                      onOpenConnection={(profile) => openSavedConnectionTab(profile, false)}
                      onOpenSftp={(profile) => openSavedConnectionTab(profile, true)}
                      onOpenFolderAll={openFolderAllConnections}
                      onQuickConnect={openQuickConnectSession}
                      onNewConnection={(defaultGroup, protocol) =>
                        setConnectionModal({
                          profile: null,
                          defaultGroup,
                          defaultProtocol: protocol,
                        })
                      }
                      onNewFolder={(parentPath) =>
                        setFolderModal({ mode: 'create', initialParent: parentPath })
                      }
                      onDuplicateConnection={handleDuplicateConnection}
                      onEditConnection={(profile) => setConnectionModal({ profile })}
                      onDeleteConnection={(profile) => setDeleteCandidate(profile)}
                      onImportMRemoteXml={() => setMremoteModalOpen(true)}
                      onImportMobaXterm={() => {
                        setMobaxtermInitialFile(null);
                        setMobaxtermModalOpen(true);
                      }}
                      onOpenVaultSettings={() => openStaticTab('vault')}
                      onLockVault={handleLockVault}
                    />
                  ) : (
                    <VaultLockScreen
                      embedded
                      hasExistingVault={hasExistingVault}
                      isCheckingVault={isCheckingVault}
                      theme={theme}
                      onToggleTheme={handleToggleTheme}
                      onUnlock={handleUnlockVault}
                      onCreateVault={handleCreateVault}
                      onImportVault={handleImportVault}
                      onResetVault={handleResetVault}
                    />
                  )}
                </div>
              );
            }

            if (tab.kind === 'vault') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  {isUnlocked ? (
                    <VaultManagerView
                      connections={savedConnections}
                      onEditConnection={(profile) => setConnectionModal({ profile })}
                      onChangeMasterPassword={handleChangeMasterPassword}
                      onClearAllConnections={handleClearAllConnections}
                      onLockVault={handleLockVault}
                    />
                  ) : (
                    <VaultLockScreen
                      embedded
                      hasExistingVault={hasExistingVault}
                      isCheckingVault={isCheckingVault}
                      theme={theme}
                      onToggleTheme={handleToggleTheme}
                      onUnlock={handleUnlockVault}
                      onCreateVault={handleCreateVault}
                      onImportVault={handleImportVault}
                      onResetVault={handleResetVault}
                    />
                  )}
                </div>
              );
            }

            if (tab.kind === 'security') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  {isUnlocked ? (
                    <SecuritySettingsView
                      settings={settings}
                      onUpdateSettings={commitSettings}
                      onLockVault={handleLockVault}
                    />
                  ) : (
                    <VaultLockScreen
                      embedded
                      hasExistingVault={hasExistingVault}
                      isCheckingVault={isCheckingVault}
                      theme={theme}
                      onToggleTheme={handleToggleTheme}
                      onUnlock={handleUnlockVault}
                      onCreateVault={handleCreateVault}
                      onImportVault={handleImportVault}
                      onResetVault={handleResetVault}
                    />
                  )}
                </div>
              );
            }

            if (tab.kind === 'backup') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  {isUnlocked ? (
                    <BackupCenterView
                      settings={settings}
                      connectionCount={savedConnections.length}
                      folderCount={allFolderPaths.length}
                      onUpdateSettings={commitSettings}
                      onExportEncryptedVault={handleExportEncryptedVault}
                      onBackupToLocation={handleBackupToLocation}
                      onBackupToServerDisk={handleBackupToServerDisk}
                      onRestoreEnvelope={handleRestoreEnvelope}
                      onImportMRemoteXml={() => setMremoteModalOpen(true)}
                      onImportMobaXterm={() => {
                        setMobaxtermInitialFile(null);
                        setMobaxtermModalOpen(true);
                      }}
                    />
                  ) : (
                    <VaultLockScreen
                      embedded
                      hasExistingVault={hasExistingVault}
                      isCheckingVault={isCheckingVault}
                      theme={theme}
                      onToggleTheme={handleToggleTheme}
                      onUnlock={handleUnlockVault}
                      onCreateVault={handleCreateVault}
                      onImportVault={handleImportVault}
                      onResetVault={handleResetVault}
                    />
                  )}
                </div>
              );
            }

            if (tab.kind === 'architecture') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  <ArchitectureView />
                </div>
              );
            }

            if (tab.kind === 'quickconnect') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  <QuickConnectView
                    onConnect={openQuickConnectSession}
                    recentConnections={savedConnections}
                    onOpenSaved={(profile) => openSavedConnectionTab(profile, false)}
                  />
                </div>
              );
            }

            const profile =
              (tab.connectionId && liveSessions[tab.connectionId]) ||
              savedConnections.find((c) => c.id === tab.connectionId);
            if (!profile) return null;

            const isSaved = savedConnections.some((c) => c.id === profile.id);

            if (tab.kind === 'ssh') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  <SshTerminalView
                    profile={profile}
                    isActiveTab={isActive}
                    autoConnect={true}
                    initialSftpOpen={Boolean(tab.openSftp)}
                    isSaved={isSaved}
                    reconnectSignal={reconnectSignal}
                    openSftpSignal={openSftpSignal}
                    multiSshCommand={multiSshCommand}
                    onSaveProfile={handleSaveConnection}
                    onEdit={(p) => setConnectionModal({ profile: p })}
                    onMarkConnected={handleMarkConnected}
                  />
                </div>
              );
            }

            if (tab.kind === 'ftp') {
              return (
                <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                  <FtpSessionView
                    profile={profile}
                    isActiveTab={isActive}
                    autoConnect={true}
                    isSaved={isSaved}
                    reconnectSignal={reconnectSignal}
                    onSaveProfile={handleSaveConnection}
                    onEdit={(p) => setConnectionModal({ profile: p })}
                    onMarkConnected={handleMarkConnected}
                  />
                </div>
              );
            }

            return (
              <div key={tab.id} className={`h-full ${isActive ? 'block' : 'hidden'}`}>
                <RdpSessionView
                  profile={profile}
                  isActiveTab={isActive}
                  autoConnect={true}
                  isSaved={isSaved}
                  reconnectSignal={reconnectSignal}
                  onSaveProfile={handleSaveConnection}
                  onEdit={(p) => setConnectionModal({ profile: p })}
                  onMarkConnected={handleMarkConnected}
                />
              </div>
            );
          })}
        </main>
        </div>
      </div>

      {/* Sekme Sağ Tık Menüsü */}
      {tabContextMenu && (
        <div
          style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1 text-xs text-slate-700 dark:text-slate-200"
        >
          {(tabContextMenu.tab.kind === 'ssh' ||
            tabContextMenu.tab.kind === 'rdp' ||
            tabContextMenu.tab.kind === 'ftp') && (
            <button
              type="button"
              onClick={() => {
                duplicateTabSession(tabContextMenu.tab);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Oturumu Çoğalt
            </button>
          )}
          {tabContextMenu.tab.closable && (
            <button
              type="button"
              onClick={() => {
                closeTab(tabContextMenu.tab.id);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Sekmeyi Kapat
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              closeOtherTabs(tabContextMenu.tab.id);
              setTabContextMenu(null);
            }}
            className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Diğer Sekmeleri Kapat
          </button>
        </div>
      )}

      {connectionModal && (
        <ConnectionModal
          initialProfile={connectionModal.profile}
          defaultGroup={connectionModal.defaultGroup}
          defaultProtocol={connectionModal.defaultProtocol}
          existingGroups={allFolderPaths}
          defaultKeyboardLayout={settings.defaultKeyboardLayout}
          onSave={handleSaveConnection}
          onClose={() => setConnectionModal(null)}
        />
      )}

      {folderModal && (
        <FolderModal
          mode={folderModal.mode}
          initialParent={folderModal.initialParent}
          initialPath={folderModal.initialPath}
          existingFolders={allFolderPaths}
          onSubmit={handleFolderModalSubmit}
          onClose={() => setFolderModal(null)}
        />
      )}

      {mremoteModalOpen && (
        <MRemoteImportModal
          defaultKeyboardLayout={settings.defaultKeyboardLayout}
          existingConnectionCount={savedConnections.length}
          onRestore={handleMRemoteRestore}
          onClose={() => setMremoteModalOpen(false)}
        />
      )}

      {mobaxtermModalOpen && (
        <MobaXtermImportModal
          defaultKeyboardLayout={settings.defaultKeyboardLayout}
          existingConnectionCount={savedConnections.length}
          initialFile={mobaxtermInitialFile}
          onRestore={handleMobaXtermRestore}
          onClose={() => {
            setMobaxtermModalOpen(false);
            setMobaxtermInitialFile(null);
          }}
        />
      )}

      {notice && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs text-slate-800 dark:text-slate-100 shadow-lg flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{notice}</span>
        </div>
      )}

      {quickLauncherOpen && (
        <QuickLauncherModal
          connections={savedConnections}
          onSelect={openSavedConnectionTab}
          onCreateNew={() => {
            setQuickLauncherOpen(false);
            setConnectionModal({
              profile: null,
              defaultGroup: selectedFolder || undefined,
            });
          }}
          onClose={() => setQuickLauncherOpen(false)}
        />
      )}

      {deleteCandidate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteCandidate(null);
          }}
        >
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Bağlantıyı Sil
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                <strong>{deleteCandidate.name}</strong> profili kalıcı olarak silinecek.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCandidate(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteConnection}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white cursor-pointer"
              >
                Evet, Sil
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteFolderCandidate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteFolderCandidate(null);
          }}
        >
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Klasörü Sil
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                <strong>{deleteFolderCandidate.replace(/\//g, ' / ')}</strong> klasörü
                {deleteFolderCount > 0
                  ? ` ve içindeki ${deleteFolderCount} bağlantı kalıcı olarak silinecek.`
                  : ' kalıcı olarak silinecek.'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteFolderCandidate(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteFolder}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white cursor-pointer"
              >
                Evet, Sil
              </button>
            </div>
          </div>
        </div>
      )}
      {activeToolModal === 'portscan' && (
        <PortScanModal
          connections={savedConnections}
          initialHost={activeHostForScan}
          onCreateConnectionFromPort={handleCreateConnectionFromPort}
          onClose={() => setActiveToolModal(null)}
        />
      )}

      {activeToolModal === 'password-gen' && (
        <PasswordGeneratorModal onClose={() => setActiveToolModal(null)} />
      )}

      {activeToolModal === 'system-health' && (
        <SystemHealthModal onClose={() => setActiveToolModal(null)} />
      )}

      {activeToolModal === 'components' && (
        <ComponentsCheckModal onClose={() => setActiveToolModal(null)} />
      )}

      {activeToolModal === 'notifications' && (
        <NotificationsModal
          items={notifications}
          onClear={() => {
            setNotifications([]);
            setUnreadNotifications(0);
          }}
          onClose={() => setActiveToolModal(null)}
        />
      )}

      {activeToolModal === 'screenshots' && (
        <ScreenshotsModal
          items={screenshots}
          canCaptureActive={activeTab.kind === 'rdp' && Boolean(activeTab.connectionId)}
          onCaptureActive={handleCaptureActiveScreenshot}
          onDelete={(id) => setScreenshots((prev) => prev.filter((s) => s.id !== id))}
          onClear={() => setScreenshots([])}
          onClose={() => setActiveToolModal(null)}
        />
      )}

      {activeToolModal === 'ssh-picker' && (
        <SshPickerModal
          connections={savedConnections}
          onSelect={(profile) => openSavedConnectionTab(profile, true)}
          onCreateNewSsh={() =>
            setConnectionModal({
              profile: null,
              defaultGroup: selectedFolder || undefined,
              defaultProtocol: 'ssh',
            })
          }
          onClose={() => setActiveToolModal(null)}
        />
      )}

      {(activeToolModal === 'help' ||
        activeToolModal === 'about' ||
        activeToolModal === 'updates') && (
        <HelpAboutModal mode={activeToolModal} onClose={() => setActiveToolModal(null)} />
      )}

      {activeToolModal === 'confirm-new-file' && (
        <ConfirmNewFileModal
          connectionCount={savedConnections.length}
          onConfirm={() => {
            handleClearAllConnections();
            setTabs([HOME_TAB]);
            setActiveTabId(HOME_TAB.id);
            showNotice('Yeni boş bağlantı dosyası oluşturuldu.');
          }}
          onClose={() => setActiveToolModal(null)}
        />
      )}

      {pendingVaultImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingVaultImport(null);
          }}
        >
          <form
            onSubmit={(e) => void handleConfirmPendingVaultImport(e)}
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Şifreli Bağlantı Dosyasını Aç
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 break-all">
                {pendingVaultImport.fileName}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ana Parola
              </label>
              <input
                type="password"
                autoFocus
                required
                value={importPassDraft}
                onChange={(e) => setImportPassDraft(e.target.value)}
                placeholder="Yedek dosyasının parolası"
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            {isUnlocked && (
              <div className="flex items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importModeDraft === 'merge'}
                    onChange={() => setImportModeDraft('merge')}
                  />
                  <span>Mevcutlarla birleştir</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importModeDraft === 'replace'}
                    onChange={() => setImportModeDraft('replace')}
                  />
                  <span>Üzerine yaz</span>
                </label>
              </div>
            )}
            {importError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{importError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingVaultImport(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={importingFile}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-60"
              >
                {importingFile ? 'Açılıyor...' : 'Aç ve Yükle'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
