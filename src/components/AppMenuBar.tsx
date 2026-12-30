import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Camera,
  Check,
  ChevronRight,
  CopyPlus,
  Download,
  Edit3,
  FileCode2,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  FolderSync,
  HardDrive,
  HelpCircle,
  Info,
  KeyRound,
  LayoutGrid,
  Lock,
  Maximize2,
  PanelLeft,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanSearch,
  Settings,
  ShieldCheck,
  Terminal,
  TerminalSquare,
  Trash2,
  Unlock,
  Upload,
  Zap,
} from 'lucide-react';
import type { WorkspaceTab } from '../types/connection';

export interface AppMenuBarProps {
  isUnlocked: boolean;
  sidebarOpen: boolean;
  showQuickConnectBar: boolean;
  showMultiSshBar: boolean;
  toolbarsLocked: boolean;
  isFullscreen: boolean;
  hasActiveConnection: boolean;
  hasOpenSessions: boolean;
  unreadNotifications: number;
  screenshotCount: number;
  tabs: WorkspaceTab[];
  activeTabId: string;
  // File actions
  onNewConnection: () => void;
  onNewFolder: () => void;
  onNewConnectionFile: () => void;
  onOpenConnectionFile: () => void;
  onSaveConnectionFile: () => void;
  onSaveConnectionFileAs: () => void;
  onDeleteActiveConnection: () => void;
  onRenameActiveConnection: () => void;
  onDuplicateActiveConnection: () => void;
  onReconnectAll: () => void;
  onImportMRemoteXml: () => void;
  onImportMobaXterm: () => void;
  onImportVaultFile: () => void;
  onExportVaultFile: () => void;
  onLockVault: () => void;
  // View actions
  onAddConnectionPanel: () => void;
  onToggleSidebar: () => void;
  onOpenConfig: () => void;
  onOpenSecuritySettings: () => void;
  onOpenBackupCenter: () => void;
  onOpenNotifications: () => void;
  onOpenScreenshots: () => void;
  onJumpToTab: (tabId: string) => void;
  onResetLayout: () => void;
  onToggleLockToolbars: () => void;
  onToggleQuickConnectBar: () => void;
  onToggleMultiSshBar: () => void;
  onToggleFullscreen: () => void;
  // Tools actions
  onOpenSshFileTransfer: () => void;
  onNewFtpConnection: () => void;
  onOpenPortScan: () => void;
  onOpenPasswordGenerator: () => void;
  onOpenSystemHealth: () => void;
  onOpenComponentsCheck: () => void;
  // Help actions
  onOpenHelp: () => void;
  onOpenArchitecture: () => void;
  onCheckUpdates: () => void;
  onOpenAbout: () => void;
}

type MenuId = 'file' | 'view' | 'tools' | 'help' | null;

function MenuItem({
  icon: Icon,
  label,
  shortcut,
  checked,
  disabled,
  danger,
  badge,
  onClick,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-4 text-left text-xs rounded-md transition-colors ${
        disabled
          ? 'text-slate-400 dark:text-slate-600 cursor-not-allowed'
          : danger
            ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer'
            : 'text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 hover:text-blue-900 dark:hover:text-white cursor-pointer'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-4 h-4 flex items-center justify-center shrink-0">
          {checked !== undefined ? (
            checked ? (
              <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            ) : null
          ) : Icon ? (
            <Icon className="w-3.5 h-3.5 opacity-80" />
          ) : null}
        </span>
        <span className="truncate">{label}</span>
        {badge !== undefined && badge > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[10px] font-mono tabular-nums">
            {badge}
          </span>
        )}
      </span>
      {shortcut && (
        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
          {shortcut}
        </span>
      )}
    </button>
  );
}

function MenuDivider() {
  return <div className="my-1 border-t border-slate-200 dark:border-slate-800" />;
}

export function AppMenuBar(props: AppMenuBarProps) {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const [openSubmenu, setOpenSubmenu] = useState<'import' | 'jump' | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setOpenSubmenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setOpenSubmenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const closeAll = (fn?: () => void) => {
    setOpenMenu(null);
    setOpenSubmenu(null);
    fn?.();
  };

  const toggleMenu = (id: Exclude<MenuId, null>) => {
    setOpenMenu((curr) => (curr === id ? null : id));
    setOpenSubmenu(null);
  };

  const hoverMenu = (id: Exclude<MenuId, null>) => {
    if (openMenu && openMenu !== id) {
      setOpenMenu(id);
      setOpenSubmenu(null);
    }
  };

  const menuButtonClass = (id: Exclude<MenuId, null>) =>
    `px-2.5 h-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
      openMenu === id
        ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
    }`;

  return (
    <div
      ref={barRef}
      role="menubar"
      aria-label="Ana menü çubuğu"
      className="h-8 px-1.5 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 select-none relative z-30"
    >
      <div className="flex items-center h-full">
        {/* DOSYA */}
        <div className="relative h-full">
          <button
            type="button"
            role="menuitem"
            aria-expanded={openMenu === 'file'}
            onClick={() => toggleMenu('file')}
            onMouseEnter={() => hoverMenu('file')}
            className={menuButtonClass('file')}
          >
            Dosya
          </button>
          {openMenu === 'file' && (
            <div className="absolute left-0 top-full mt-0.5 w-64 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
              <MenuItem
                icon={Plus}
                label="Yeni Bağlantı"
                shortcut="Ctrl+N"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onNewConnection)}
              />
              <MenuItem
                icon={FolderPlus}
                label="Yeni Klasör"
                shortcut="Ctrl+Shift+N"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onNewFolder)}
              />
              <MenuDivider />
              <MenuItem
                icon={FilePlus2}
                label="Yeni Bağlantı Dosyası"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onNewConnectionFile)}
              />
              <MenuItem
                icon={FolderOpen}
                label="Bağlantı Dosyası Aç..."
                shortcut="Ctrl+O"
                onClick={() => closeAll(props.onOpenConnectionFile)}
              />
              <MenuItem
                icon={Save}
                label="Bağlantı Dosyasını Kaydet"
                shortcut="Ctrl+S"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onSaveConnectionFile)}
              />
              <MenuItem
                icon={Download}
                label="Farklı Kaydet..."
                shortcut="Ctrl+Shift+S"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onSaveConnectionFileAs)}
              />
              <MenuDivider />
              <MenuItem
                icon={Trash2}
                label="Bağlantıyı Sil..."
                danger
                disabled={!props.isUnlocked || !props.hasActiveConnection}
                onClick={() => closeAll(props.onDeleteActiveConnection)}
              />
              <MenuItem
                icon={Edit3}
                label="Bağlantıyı Yeniden Adlandır"
                disabled={!props.isUnlocked || !props.hasActiveConnection}
                onClick={() => closeAll(props.onRenameActiveConnection)}
              />
              <MenuItem
                icon={CopyPlus}
                label="Bağlantıyı Çoğalt"
                disabled={!props.isUnlocked || !props.hasActiveConnection}
                onClick={() => closeAll(props.onDuplicateActiveConnection)}
              />
              <MenuDivider />
              <MenuItem
                icon={RefreshCw}
                label="Tüm Açık Bağlantıları Yeniden Bağla"
                disabled={!props.hasOpenSessions}
                onClick={() => closeAll(props.onReconnectAll)}
              />
              <MenuDivider />
              <div
                className="relative"
                onMouseEnter={() => setOpenSubmenu('import')}
                onMouseLeave={() => setOpenSubmenu((s) => (s === 'import' ? null : s))}
              >
                <button
                  type="button"
                  onClick={() => setOpenSubmenu((s) => (s === 'import' ? null : 'import'))}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-xs rounded-md text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 flex items-center justify-center shrink-0">
                      <Upload className="w-3.5 h-3.5 opacity-80" />
                    </span>
                    <span>İçe Aktar</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {openSubmenu === 'import' && (
                  <div className="absolute left-full top-0 ml-0.5 w-60 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
                    <MenuItem
                      icon={FileCode2}
                      label="mRemoteNG XML Geri Yükle..."
                      disabled={!props.isUnlocked}
                      onClick={() => closeAll(props.onImportMRemoteXml)}
                    />
                    <MenuItem
                      icon={TerminalSquare}
                      label="MobaXterm Geri Yükle..."
                      disabled={!props.isUnlocked}
                      onClick={() => closeAll(props.onImportMobaXterm)}
                    />
                    <MenuItem
                      icon={FolderOpen}
                      label="Şifreli Yedek (.vault.json)..."
                      onClick={() => closeAll(props.onImportVaultFile)}
                    />
                  </div>
                )}
              </div>
              <MenuItem
                icon={Download}
                label="Dosyaya Dışa Aktar..."
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onExportVaultFile)}
              />
              <MenuDivider />
              <MenuItem
                icon={Lock}
                label="Kilitle / Çıkış"
                shortcut="Alt+F4"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onLockVault)}
              />
            </div>
          )}
        </div>

        {/* GÖRÜNÜM */}
        <div className="relative h-full">
          <button
            type="button"
            role="menuitem"
            aria-expanded={openMenu === 'view'}
            onClick={() => toggleMenu('view')}
            onMouseEnter={() => hoverMenu('view')}
            className={menuButtonClass('view')}
          >
            Görünüm
          </button>
          {openMenu === 'view' && (
            <div className="absolute left-0 top-full mt-0.5 w-64 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
              <MenuItem
                icon={LayoutGrid}
                label="Yeni Hızlı Bağlan Paneli"
                onClick={() => closeAll(props.onAddConnectionPanel)}
              />
              <MenuDivider />
              <MenuItem
                icon={PanelLeft}
                label="Bağlantılar Paneli"
                checked={props.sidebarOpen}
                onClick={() => closeAll(props.onToggleSidebar)}
              />
              <MenuItem
                icon={KeyRound}
                label="Password Manager"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onOpenConfig)}
              />
              <MenuItem
                icon={ShieldCheck}
                label="Güvenlik Ayarları"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onOpenSecuritySettings)}
              />
              <MenuItem
                icon={HardDrive}
                label="Yedekleme ve Geri Yükleme"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onOpenBackupCenter)}
              />
              <MenuItem
                icon={Bell}
                label="Bildirimler"
                badge={props.unreadNotifications}
                onClick={() => closeAll(props.onOpenNotifications)}
              />
              <MenuItem
                icon={Camera}
                label="Ekran Görüntüleri"
                badge={props.screenshotCount}
                onClick={() => closeAll(props.onOpenScreenshots)}
              />
              <MenuDivider />
              <div
                className="relative"
                onMouseEnter={() => setOpenSubmenu('jump')}
                onMouseLeave={() => setOpenSubmenu((s) => (s === 'jump' ? null : s))}
              >
                <button
                  type="button"
                  onClick={() => setOpenSubmenu((s) => (s === 'jump' ? null : 'jump'))}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-xs rounded-md text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 flex items-center justify-center shrink-0">
                      <Zap className="w-3.5 h-3.5 opacity-80" />
                    </span>
                    <span>Şuraya Git</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {openSubmenu === 'jump' && (
                  <div className="absolute left-full top-0 ml-0.5 w-60 max-h-72 overflow-y-auto thin-scroll p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
                    {props.tabs.map((tab) => (
                      <MenuItem
                        key={tab.id}
                        label={tab.title}
                        checked={tab.id === props.activeTabId}
                        onClick={() => closeAll(() => props.onJumpToTab(tab.id))}
                      />
                    ))}
                    <MenuDivider />
                    <MenuItem
                      label="Password Manager"
                      disabled={!props.isUnlocked}
                      onClick={() => closeAll(props.onOpenConfig)}
                    />
                    <MenuItem
                      label="Güvenlik Ayarları"
                      disabled={!props.isUnlocked}
                      onClick={() => closeAll(props.onOpenSecuritySettings)}
                    />
                    <MenuItem
                      label="Yedekleme Merkezi"
                      disabled={!props.isUnlocked}
                      onClick={() => closeAll(props.onOpenBackupCenter)}
                    />
                    <MenuItem
                      label="Mimari & Lisans"
                      onClick={() => closeAll(props.onOpenArchitecture)}
                    />
                  </div>
                )}
              </div>
              <MenuItem
                icon={RotateCcw}
                label="Düzeni Sıfırla"
                onClick={() => closeAll(props.onResetLayout)}
              />
              <MenuItem
                icon={props.toolbarsLocked ? Lock : Unlock}
                label="Araç Çubuklarını Kilitle"
                checked={props.toolbarsLocked}
                onClick={() => closeAll(props.onToggleLockToolbars)}
              />
              <MenuDivider />
              <MenuItem
                icon={Zap}
                label="Hızlı Bağlan Çubuğu"
                checked={props.showQuickConnectBar}
                onClick={() => closeAll(props.onToggleQuickConnectBar)}
              />
              <MenuItem
                icon={Terminal}
                label="Çoklu SSH Çubuğu"
                checked={props.showMultiSshBar}
                onClick={() => closeAll(props.onToggleMultiSshBar)}
              />
              <MenuDivider />
              <MenuItem
                icon={Maximize2}
                label={props.isFullscreen ? 'Tam Ekrandan Çık' : 'Tam Ekran'}
                shortcut="F11"
                onClick={() => closeAll(props.onToggleFullscreen)}
              />
            </div>
          )}
        </div>

        {/* ARAÇLAR */}
        <div className="relative h-full">
          <button
            type="button"
            role="menuitem"
            aria-expanded={openMenu === 'tools'}
            onClick={() => toggleMenu('tools')}
            onMouseEnter={() => hoverMenu('tools')}
            className={menuButtonClass('tools')}
          >
            Araçlar
          </button>
          {openMenu === 'tools' && (
            <div className="absolute left-0 top-full mt-0.5 w-60 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
              <MenuItem
                icon={Terminal}
                label="SSH Dosya Aktarımı (SFTP)"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onOpenSshFileTransfer)}
              />
              <MenuItem
                icon={FolderSync}
                label="FTP / FTPS Bağlantısı"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onNewFtpConnection)}
              />
              <MenuItem
                icon={ScanSearch}
                label="Port Tarayıcı"
                onClick={() => closeAll(props.onOpenPortScan)}
              />
              <MenuItem
                icon={KeyRound}
                label="Güçlü Parola Üretici"
                onClick={() => closeAll(props.onOpenPasswordGenerator)}
              />
              <MenuDivider />
              <MenuItem
                icon={ShieldCheck}
                label="Sistem Sağlık Kontrolü"
                onClick={() => closeAll(props.onOpenSystemHealth)}
              />
              <MenuItem
                icon={Activity}
                label="Bileşen Kontrolü"
                onClick={() => closeAll(props.onOpenComponentsCheck)}
              />
              <MenuDivider />
              <MenuItem
                icon={Settings}
                label="Güvenlik Ayarları"
                disabled={!props.isUnlocked}
                onClick={() => closeAll(props.onOpenSecuritySettings)}
              />
            </div>
          )}
        </div>

        {/* YARDIM */}
        <div className="relative h-full">
          <button
            type="button"
            role="menuitem"
            aria-expanded={openMenu === 'help'}
            onClick={() => toggleMenu('help')}
            onMouseEnter={() => hoverMenu('help')}
            className={menuButtonClass('help')}
          >
            Yardım
          </button>
          {openMenu === 'help' && (
            <div className="absolute left-0 top-full mt-0.5 w-60 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50">
              <MenuItem
                icon={HelpCircle}
                label="FRemote Yardım"
                shortcut="F1"
                onClick={() => closeAll(props.onOpenHelp)}
              />
              <MenuItem
                icon={Info}
                label="Mimari & Lisans"
                onClick={() => closeAll(props.onOpenArchitecture)}
              />
              <MenuDivider />
              <MenuItem
                icon={RefreshCw}
                label="Sürüm & Güncelleme Kontrolü"
                onClick={() => closeAll(props.onCheckUpdates)}
              />
              <MenuItem
                icon={Info}
                label="Hakkında"
                onClick={() => closeAll(props.onOpenAbout)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Sağ hızlı bildirim & ekran görüntüsü göstergeleri */}
      <div className="flex items-center gap-0.5 pr-1">
        <button
          type="button"
          onClick={props.onOpenScreenshots}
          title="Ekran görüntüleri (aktif RDP oturumundan yakala)"
          aria-label="Ekran görüntüleri"
          className="h-6 px-1.5 inline-flex items-center gap-1 rounded text-[11px] text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5" />
          {props.screenshotCount > 0 && (
            <span className="font-mono tabular-nums text-[10px]">{props.screenshotCount}</span>
          )}
        </button>
        <button
          type="button"
          onClick={props.onOpenNotifications}
          title="Bildirim geçmişi"
          aria-label="Bildirim geçmişi"
          className="h-6 px-1.5 inline-flex items-center gap-1 rounded text-[11px] text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Bell className="w-3.5 h-3.5" />
          {props.unreadNotifications > 0 && (
            <span className="font-mono tabular-nums text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
              {props.unreadNotifications}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
