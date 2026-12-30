import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Play,
  Square,
  RotateCcw,
  Trash2,
  Edit3,
  Activity,
  Minus,
  Plus,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  Bookmark,
  ClipboardPaste,
  Paperclip,
  UploadCloud,
  FolderOpen,
} from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import {
  formatBytesTr,
  MAX_TRANSFER_FILE_BYTES,
  sanitizeTransferFileName,
} from '../utils/rdpClipboard';
import { SftpFileManager, type SftpEntry } from './SftpFileManager';

function base64ToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'application/octet-stream' });
}

function triggerDownloadFromBase64(fileName: string, base64: string): void {
  const blob = base64ToBlob(base64);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeTransferFileName(fileName);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000; // 32 KB parçalar halinde dönüştürerek yığın taşmasını önle
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

interface SshTerminalViewProps {
  profile: ConnectionProfile;
  isActiveTab: boolean;
  autoConnect?: boolean;
  initialSftpOpen?: boolean;
  isSaved?: boolean;
  reconnectSignal?: number;
  openSftpSignal?: number;
  multiSshCommand?: { id: number; text: string } | null;
  onSaveProfile?: (profile: ConnectionProfile) => void;
  onEdit?: (profile: ConnectionProfile) => void;
  onMarkConnected?: (profileId: string) => void;
}

type SessionState = 'idle' | 'connecting' | 'connected' | 'error' | 'disconnected';

const QUICK_COMMANDS = [
  { label: 'TR UTF-8', cmd: 'export LANG=tr_TR.UTF-8 LC_ALL=tr_TR.UTF-8' },
  { label: 'ls -la', cmd: 'ls -la' },
  { label: 'df -h', cmd: 'df -h' },
  { label: 'free -h', cmd: 'free -h' },
  { label: 'uptime', cmd: 'uptime' },
  { label: 'uname -a', cmd: 'uname -a' },
];

export function SshTerminalView({
  profile,
  isActiveTab,
  autoConnect = true,
  initialSftpOpen = false,
  isSaved = false,
  reconnectSignal = 0,
  openSftpSignal = 0,
  multiSshCommand = null,
  onSaveProfile,
  onEdit,
  onMarkConnected,
}: SshTerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const autoConnectedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);
  const sftpOpenRef = useRef(initialSftpOpen);
  const sftpPathRef = useRef('.');

  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>(
    'Bağlanmak için “Bağlan” düğmesine tıklayın.'
  );
  const [fontSize, setFontSize] = useState<number>(profile.ssh?.fontSize ?? 13);
  const [tcpChecking, setTcpChecking] = useState(false);
  const [tcpResult, setTcpResult] = useState<{ reachable: boolean; message: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [toast, setToast] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);

  // Gömülü SFTP dosya yöneticisi durumu
  const [sftpOpen, setSftpOpen] = useState<boolean>(initialSftpOpen);
  const [sftpPath, setSftpPath] = useState<string>('.');
  const [sftpEntries, setSftpEntries] = useState<SftpEntry[]>([]);
  const [sftpLoading, setSftpLoading] = useState(false);
  const [sftpError, setSftpError] = useState<string | null>(null);

  useEffect(() => {
    sftpOpenRef.current = sftpOpen;
  }, [sftpOpen]);

  useEffect(() => {
    sftpPathRef.current = sftpPath;
  }, [sftpPath]);

  useEffect(() => {
    if (initialSftpOpen) {
      setSftpOpen(true);
    }
  }, [initialSftpOpen]);

  const lastOpenSftpSignalRef = useRef(openSftpSignal);
  useEffect(() => {
    if (openSftpSignal !== lastOpenSftpSignalRef.current) {
      lastOpenSftpSignalRef.current = openSftpSignal;
      if (openSftpSignal > 0 && isActiveTab) {
        setSftpOpen(true);
      }
    }
  }, [openSftpSignal, isActiveTab]);

  const lastReconnectSignalRef = useRef(reconnectSignal);
  useEffect(() => {
    if (reconnectSignal !== lastReconnectSignalRef.current) {
      lastReconnectSignalRef.current = reconnectSignal;
      if (reconnectSignal > 0) {
        handleConnect();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reconnectSignal]);

  const lastMultiCmdIdRef = useRef<number>(multiSshCommand?.id ?? 0);
  useEffect(() => {
    if (multiSshCommand && multiSshCommand.id !== lastMultiCmdIdRef.current) {
      lastMultiCmdIdRef.current = multiSshCommand.id;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && multiSshCommand.text.length > 0) {
        ws.send(JSON.stringify({ type: 'data', data: `${multiSshCommand.text}\r` }));
      }
    }
  }, [multiSshCommand]);

  const requestSftpList = (targetPath?: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setSftpLoading(true);
    setSftpError(null);
    ws.send(JSON.stringify({ type: 'sftp_list', path: targetPath ?? sftpPathRef.current ?? '.' }));
  };

  const showToast = (kind: 'ok' | 'warn', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // xterm.js terminal örneğini bir kez oluştur
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: profile.ssh?.fontSize ?? 13,
      lineHeight: 1.35,
      cursorBlink: true,
      cursorStyle: 'block',
      convertEol: true,
      scrollback: 5000,
      theme: {
        background: '#0b1120',
        foreground: '#e2e8f0',
        cursor: '#3b82f6',
        cursorAccent: '#0b1120',
        selectionBackground: '#2563eb66',
        black: '#0f172a',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#f1f5f9',
        brightBlack: '#475569',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde047',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    const fitTimer = setTimeout(() => {
      try {
        fitAddon.fit();
      } catch {
        // yok say
      }
    }, 50);

    term.writeln('\x1b[1;34mFRemote SSH Terminali (xterm.js · UTF-8 Türkçe)\x1b[0m');
    term.writeln(
      `Hedef: \x1b[1m${profile.username}@${profile.host}:${profile.port}\x1b[0m`
    );
    term.writeln('─────────────────────────────────────────────────────────────');

    let autoConnectTimer: ReturnType<typeof setTimeout> | null = null;
    if (autoConnect && !autoConnectedRef.current) {
      autoConnectedRef.current = true;
      autoConnectTimer = setTimeout(() => {
        if (termRef.current === term) {
          handleConnect();
        }
      }, 120);
    }

    term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'data', data }));
      }
    });

    termRef.current = term;
    fitRef.current = fitAddon;

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && term.cols && term.rows) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // yok say
      }
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      clearTimeout(fitTimer);
      if (autoConnectTimer) clearTimeout(autoConnectTimer);
      resizeObserver.disconnect();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  // SFTP paneli açılıp kapandığında veya sekme değiştiğinde terminali yeniden boyutlandır
  useEffect(() => {
    if (isActiveTab && fitRef.current && termRef.current) {
      const id = window.setTimeout(() => {
        try {
          fitRef.current?.fit();
          const ws = wsRef.current;
          const term = termRef.current;
          if (ws && ws.readyState === WebSocket.OPEN && term?.cols && term?.rows) {
            ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
          }
          if (!sftpOpen) {
            termRef.current?.focus();
          }
        } catch {
          // yok say
        }
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [isActiveTab, sftpOpen]);

  // SFTP açıldığında ve bağlantı hazırsa otomatik listele
  useEffect(() => {
    if (sftpOpen && sessionState === 'connected' && sftpEntries.length === 0 && !sftpLoading) {
      requestSftpList(sftpPathRef.current || '.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sftpOpen, sessionState]);

  // Yazı boyutu değişince uygula
  useEffect(() => {
    if (termRef.current && fitRef.current) {
      termRef.current.options.fontSize = fontSize;
      try {
        fitRef.current.fit();
      } catch {
        // yok say
      }
    }
  }, [fontSize]);

  const handleConnect = () => {
    const term = termRef.current;
    if (!term) return;

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    setTcpResult(null);
    setSessionState('connecting');
    setStatusMessage(`${profile.username}@${profile.host}:${profile.port} bağlanılıyor...`);
    term.writeln(`\x1b[33m→ ${profile.username}@${profile.host}:${profile.port} adresine WebSocket SSH köprüsü üzerinden bağlanılıyor...\x1b[0m`);

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${window.location.host}/ws/ssh`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'connect',
          host: profile.host,
          port: profile.port,
          username: profile.username,
          authMethod: profile.ssh?.authMethod ?? 'password',
          password: profile.password,
          privateKey: profile.ssh?.privateKey,
          startupCommand: profile.ssh?.startupCommand,
          locale: profile.ssh?.locale ?? 'tr_TR.UTF-8',
          cols: term.cols || 100,
          rows: term.rows || 30,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'data' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'status') {
          if (msg.status === 'connected') {
            setSessionState('connected');
            setStatusMessage(msg.message || 'Bağlı');
            setSftpError(null);
            onMarkConnected?.(profile.id);
            if (sftpOpenRef.current) {
              requestSftpList('.');
            } else {
              term.focus();
            }
          } else if (msg.status === 'connecting') {
            setSessionState('connecting');
            setStatusMessage(msg.message || 'Bağlanıyor...');
          } else {
            setSessionState('disconnected');
            setSftpLoading(false);
            setStatusMessage(msg.message || 'Bağlantı kapandı.');
            term.writeln(`\r\n\x1b[90m[${msg.message || 'Oturum sonlandı'}]\x1b[0m`);
          }
        } else if (msg.type === 'sftp_list_result') {
          setSftpLoading(false);
          if (msg.ok) {
            setSftpPath(typeof msg.path === 'string' ? msg.path : '.');
            setSftpEntries(Array.isArray(msg.entries) ? (msg.entries as SftpEntry[]) : []);
            setSftpError(null);
          } else {
            setSftpError(typeof msg.message === 'string' ? msg.message : 'Dizin okunamadı.');
          }
        } else if (msg.type === 'sftp_op_result') {
          if (msg.ok) {
            showToast('ok', typeof msg.message === 'string' ? msg.message : 'İşlem tamamlandı.');
            requestSftpList(sftpPathRef.current || '.');
          } else {
            const errMsg = typeof msg.message === 'string' ? msg.message : 'SFTP işlemi başarısız.';
            setSftpError(errMsg);
            showToast('warn', errMsg);
          }
        } else if (msg.type === 'sftp_download_result') {
          if (msg.ok && typeof msg.base64 === 'string' && typeof msg.fileName === 'string') {
            triggerDownloadFromBase64(msg.fileName, msg.base64);
            const sizeInfo = typeof msg.size === 'number' ? ` (${formatBytesTr(msg.size)})` : '';
            showToast('ok', `${msg.fileName} indirildi${sizeInfo}.`);
          } else {
            const errMsg = typeof msg.message === 'string' ? msg.message : 'Dosya indirilemedi.';
            setSftpError(errMsg);
            showToast('warn', errMsg);
          }
        } else if (msg.type === 'upload_result') {
          setUploadingCount((c) => Math.max(0, c - 1));
          if (msg.ok) {
            const sizeInfo = typeof msg.size === 'number' ? ` (${formatBytesTr(msg.size)})` : '';
            const remotePath = typeof msg.remotePath === 'string' ? msg.remotePath : `~/${msg.fileName || ''}`;
            showToast('ok', `${msg.fileName || 'Dosya'} yüklendi → ${remotePath}${sizeInfo}`);
            term.writeln(`\r\n\x1b[32m✓ Dosya yüklendi: ${remotePath}${sizeInfo}\x1b[0m`);
            if (sftpOpenRef.current) {
              requestSftpList(sftpPathRef.current || '.');
            }
          } else {
            const errMsg = typeof msg.message === 'string' ? msg.message : 'Dosya yüklenemedi.';
            showToast('warn', errMsg);
            term.writeln(`\r\n\x1b[31m✖ ${errMsg}\x1b[0m`);
          }
        } else if (msg.type === 'error') {
          setSessionState('error');
          setSftpLoading(false);
          setStatusMessage(msg.message || 'Bağlantı hatası.');
          term.writeln(`\r\n\x1b[31m✖ ${msg.message}\x1b[0m\r\n`);
        }
      } catch {
        // yok say
      }
    };

    ws.onerror = () => {
      setSessionState('error');
      setStatusMessage('WebSocket SSH köprüsüne ulaşılamadı.');
      term.writeln('\r\n\x1b[31m✖ WebSocket SSH köprüsüne ulaşılamadı (/ws/ssh).\x1b[0m');
    };

    ws.onclose = () => {
      setSessionState((prev) => (prev === 'connecting' ? 'error' : prev === 'connected' ? 'disconnected' : prev));
    };
  };

  const handleDisconnect = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'disconnect' }));
      wsRef.current.close();
    }
    wsRef.current = null;
    setSessionState('disconnected');
    setStatusMessage('Oturum kapatıldı.');
  };

  const handleSendQuickCommand = (cmd: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'data', data: `${cmd}\r` }));
      termRef.current?.focus();
    }
  };

  const handleTcpCheck = async () => {
    setTcpChecking(true);
    setTcpResult(null);
    try {
      const res = await fetch('/api/test-tcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: profile.host, port: profile.port }),
      });
      const data = (await res.json()) as { ok: boolean; reachable?: boolean; message?: string };
      setTcpResult({
        reachable: Boolean(data.reachable),
        message: data.message || 'Port kontrolü tamamlandı.',
      });
    } catch {
      setTcpResult({
        reachable: false,
        message: 'Port kontrolü sunucusuna erişilemedi.',
      });
    } finally {
      setTcpChecking(false);
    }
  };

  const nativeSshCommand = `ssh ${profile.username}@${profile.host}${profile.port !== 22 ? ` -p ${profile.port}` : ''}`;

  const handleCopySshCommand = async () => {
    try {
      await navigator.clipboard.writeText(nativeSshCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // yok say
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[], targetDir?: string) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || sessionState !== 'connected') {
      showToast('warn', 'Dosya göndermek için önce SSH bağlantısını kurun.');
      return;
    }

    const resolvedDir = targetDir || (sftpOpenRef.current ? sftpPathRef.current : undefined);

    for (const file of files) {
      const safeName = sanitizeTransferFileName(file.name);
      if (file.size === 0) {
        showToast('warn', `${safeName} boş olduğu için gönderilmedi.`);
        continue;
      }
      if (file.size > MAX_TRANSFER_FILE_BYTES) {
        showToast(
          'warn',
          `${safeName} (${formatBytesTr(file.size)}) 25 MB sınırını aşıyor.`
        );
        continue;
      }

      setUploadingCount((c) => c + 1);
      try {
        const buffer = await file.arrayBuffer();
        const base64 = arrayBufferToBase64(buffer);
        if (ws.readyState !== WebSocket.OPEN) {
          setUploadingCount((c) => Math.max(0, c - 1));
          showToast('warn', 'Bağlantı kapandığı için dosya gönderilemedi.');
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'upload',
            fileName: safeName,
            base64,
            ...(resolvedDir && resolvedDir !== '.' ? { targetDir: resolvedDir } : {}),
          })
        );
        termRef.current?.writeln(
          `\r\n\x1b[36m↑ ${safeName} (${formatBytesTr(file.size)}) SFTP ile gönderiliyor...\x1b[0m`
        );
      } catch {
        setUploadingCount((c) => Math.max(0, c - 1));
        showToast('warn', `${safeName} okunamadı.`);
      }
    }
    if (!sftpOpenRef.current) {
      termRef.current?.focus();
    }
  };

  const handleSftpDownload = (entry: SftpEntry) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (entry.size > MAX_TRANSFER_FILE_BYTES) {
      showToast('warn', `${entry.name} 25 MB indirme sınırını aşıyor.`);
      return;
    }
    ws.send(JSON.stringify({ type: 'sftp_download', targetPath: entry.path }));
  };

  const handleSftpCreateFolder = (parentPath: string, name: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'sftp_mkdir', parentPath, name }));
  };

  const handleSftpRename = (oldPath: string, newName: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'sftp_rename', oldPath, newName }));
  };

  const handleSftpDelete = (entry: SftpEntry) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'sftp_delete',
        targetPath: entry.path,
        kind: entry.kind === 'dir' ? 'dir' : 'file',
      })
    );
  };

  const handleSftpOpenInTerminal = (remoteDir: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const safeCmd = `cd ${shellSingleQuote(remoteDir || '~')}\r`;
    ws.send(JSON.stringify({ type: 'data', data: safeCmd }));
    termRef.current?.focus();
  };

  const handlePasteToTerminal = async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || sessionState !== 'connected') {
      showToast('warn', 'Yapıştırmak için önce SSH bağlantısını kurun.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showToast('warn', 'Panoda yapıştırılacak metin bulunamadı.');
        return;
      }
      ws.send(JSON.stringify({ type: 'data', data: text }));
      showToast('ok', `Pano metni terminale yapıştırıldı (${text.length} karakter).`);
      termRef.current?.focus();
    } catch {
      showToast('warn', 'Pano okuma izni reddedildi. Doğrudan Ctrl+V deneyebilirsiniz.');
    }
  };

  const handleCopySelection = async () => {
    const selected = termRef.current?.getSelection() ?? '';
    if (!selected) {
      showToast('warn', 'Önce terminalde kopyalanacak bir metin seçin.');
      return;
    }
    try {
      await navigator.clipboard.writeText(selected);
      showToast('ok', `Seçilen metin panoya kopyalandı (${selected.length} karakter).`);
    } catch {
      showToast('warn', 'Panoya yazılamadı.');
    }
    termRef.current?.focus();
  };

  // Aktif sekmedeyken Ctrl+V ile hem metin hem de dosya (Explorer'dan kopyalanmış) yapıştırma
  useEffect(() => {
    if (!isActiveTab || sessionState !== 'connected') return;

    const handleNativePaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const files = event.clipboardData?.files;
      if (files && files.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        void handleUploadFiles(files);
        return;
      }

      const text = event.clipboardData?.getData('text/plain');
      if (text && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        event.preventDefault();
        event.stopPropagation();
        wsRef.current.send(JSON.stringify({ type: 'data', data: text }));
      }
    };

    window.addEventListener('paste', handleNativePaste, true);
    return () => {
      window.removeEventListener('paste', handleNativePaste, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveTab, sessionState]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900">
      {/* Araç çubuğu */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              <span className="truncate">{profile.name}</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
              {profile.username}@{profile.host}:{profile.port} ·{' '}
              {sessionState === 'connected'
                ? 'Bağlı'
                : sessionState === 'connecting'
                  ? 'Bağlanıyor'
                  : sessionState === 'error'
                    ? 'Hata'
                    : 'Hazır'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {sessionState === 'connected' || sessionState === 'connecting' ? (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Kes</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{sessionState === 'disconnected' || sessionState === 'error' ? 'Yeniden Bağlan' : 'Bağlan'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleTcpCheck}
            disabled={tcpChecking}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{tcpChecking ? 'Test ediliyor...' : 'Port Testi'}</span>
          </button>

          <button
            type="button"
            onClick={handlePasteToTerminal}
            disabled={sessionState !== 'connected'}
            title="Panodaki metni terminale yapıştır (Ctrl+V)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>Yapıştır</span>
          </button>

          <button
            type="button"
            onClick={handleCopySelection}
            disabled={sessionState !== 'connected'}
            title="Terminalde seçili metni panoya kopyala"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Seçimi Kopyala</span>
          </button>

          <button
            type="button"
            onClick={() => setSftpOpen((v) => !v)}
            title="Gömülü SFTP dosya yöneticisini aç / kapat"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sftpOpen
                ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>SFTP</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sessionState !== 'connected' || uploadingCount > 0}
            title="Dosyayı SFTP ile uzak sunucuya yükle"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>{uploadingCount > 0 ? `Yükleniyor (${uploadingCount})` : 'Dosya Gönder'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <button
            type="button"
            onClick={handleCopySshCommand}
            title={nativeSshCommand}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCmd ? 'Kopyalandı' : 'SSH Komutu'}</span>
          </button>

          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(11, s - 1))}
              aria-label="Yazı boyutunu küçült"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
              {fontSize}
            </span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(22, s + 1))}
              aria-label="Yazı boyutunu büyüt"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            aria-label="Terminali temizle"
            title="Terminali temizle"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {!isSaved && onSaveProfile && (
            <button
              type="button"
              onClick={() => onSaveProfile(profile)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>Kaydet</span>
            </button>
          )}

          {onEdit && isSaved && (
            <button
              type="button"
              onClick={() => onEdit(profile)}
              aria-label="Bağlantı ayarlarını düzenle"
              title="Bağlantı ayarlarını düzenle"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* İsteğe bağlı TCP Port testi sonucu */}
      {tcpResult && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2 text-xs border-b ${
            tcpResult.reachable
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-900/60'
              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-900/60'
          }`}
        >
          <div className="flex items-center gap-2">
            {tcpResult.reachable ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{tcpResult.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setTcpResult(null)}
            className="underline shrink-0 cursor-pointer"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Hızlı komut çubuğu (bağlıyken aktif) */}
      <div className="flex items-center gap-1.5 px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 overflow-x-auto thin-scroll">
        <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1 whitespace-nowrap shrink-0">
          Hızlı Komutlar:
        </span>
        {QUICK_COMMANDS.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={sessionState !== 'connected'}
            onClick={() => handleSendQuickCommand(item.cmd)}
            className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {item.label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pl-2">
          {statusMessage}
        </span>
      </div>

      {/* Terminal + Gömülü SFTP Bölünmüş Alanı */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div
          className="flex-1 min-w-0 min-h-0 bg-[#0b1120] relative overflow-hidden"
          onDragEnter={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            dragDepthRef.current += 1;
            setIsDraggingFile(true);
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
            if (dragDepthRef.current === 0) {
              setIsDraggingFile(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            dragDepthRef.current = 0;
            setIsDraggingFile(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
        >
          <div ref={containerRef} className="w-full h-full" />

          {isDraggingFile && (
            <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-blue-400 bg-slate-950/85 flex flex-col items-center justify-center gap-2 text-center px-6 z-20">
              <UploadCloud className="w-9 h-9 text-blue-400" />
              <p className="text-sm font-semibold text-white">
                Dosyayı uzak sunucuya göndermek için bırakın
              </p>
              <p className="text-xs text-slate-300">
                SFTP üzerinden{' '}
                <span className="font-mono text-blue-300">
                  {sftpOpen && sftpPath && sftpPath !== '.' ? sftpPath : '~/'}
                </span>{' '}
                dizinine güvenli olarak yüklenir (maks. 25 MB).
              </p>
            </div>
          )}

          {toast && (
            <div
              role="status"
              className={`absolute top-3 right-3 z-30 max-w-sm rounded-lg border px-3 py-2 text-xs shadow-lg flex items-start gap-2 ${
                toast.kind === 'ok'
                  ? 'bg-emerald-950/95 border-emerald-700/70 text-emerald-100'
                  : 'bg-amber-950/95 border-amber-700/70 text-amber-100'
              }`}
            >
              {toast.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
              )}
              <span className="leading-relaxed">{toast.text}</span>
            </div>
          )}

          {sessionState === 'error' && (
            <div className="absolute bottom-4 right-4 max-w-md bg-slate-900/95 border border-slate-700 rounded-lg p-3.5 text-xs text-slate-200 shadow-lg">
              <div className="flex items-start gap-2">
                <RotateCcw className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-white">Bağlantı Notu</p>
                  <p className="mt-1 leading-relaxed text-slate-300">
                    Yerel ağ IP adreslerine (192.168.x.x, 10.x.x.x) doğrudan erişmek için FRemote masaüstü uygulamasını veya yerel sunucuyu (<code className="font-mono text-blue-300">npm run dev</code>) kendi bilgisayarınızda çalıştırın.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {sftpOpen && (
          <div className="h-[280px] lg:h-full lg:w-[390px] xl:w-[450px] shrink-0 min-h-0">
            <SftpFileManager
              connected={sessionState === 'connected'}
              currentPath={sftpPath}
              entries={sftpEntries}
              loading={sftpLoading}
              error={sftpError}
              uploadingCount={uploadingCount}
              onNavigate={(nextPath) => requestSftpList(nextPath)}
              onRefresh={() => requestSftpList(sftpPathRef.current || '.')}
              onUploadFiles={(files, targetDir) => void handleUploadFiles(files, targetDir)}
              onDownload={handleSftpDownload}
              onCreateFolder={handleSftpCreateFolder}
              onRename={handleSftpRename}
              onDelete={handleSftpDelete}
              onOpenInTerminal={handleSftpOpenInTerminal}
              onClose={() => setSftpOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
