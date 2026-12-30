import React, { useCallback, useEffect, useRef, useState } from 'react';
import initIronRdp, {
  DesktopSize,
  DeviceEvent,
  Extension,
  InputTransaction,
  IronError,
  IronErrorKind,
  RotationUnit,
  SessionBuilder,
  setup as setupIronRdpLog,
  type ClipboardData,
  type Session,
} from 'ironrdp-wasm';
import {
  Maximize2,
  Minimize2,
  Play,
  Square,
  Download,
  Copy,
  Check,
  Edit3,
  AlertCircle,
  Loader2,
  ShieldAlert,
  Activity,
  Monitor,
  Bookmark,
  ClipboardPaste,
  Paperclip,
  UploadCloud,
  Scan,
  Frame,
} from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import { downloadRdpFile, generateFreeRdpCommand } from '../utils/rdpGenerator';
import { getKeyboardLayoutOption } from '../utils/turkish';
import {
  getScancodeForEvent,
  mapMouseButtonToRdp,
  shouldSendUnicode,
} from '../utils/scancodes';
import {
  buildStoredZip,
  buildTextClipboardData,
  copyTextWithExecCommandFallback,
  decodeFileSizeUint64LE,
  encodeFileSizeUint64LE,
  extractFilesFromDataTransfer,
  extractTextFromClipboardData,
  FILECONTENTS_RANGE,
  FILECONTENTS_SIZE,
  formatBytesTr,
  MAX_REMOTE_STAGE_TOTAL_BYTES,
  MAX_TRANSFER_FILE_BYTES,
  normalizeToUint8Array,
  REMOTE_CLIPBOARD_CHUNK_BYTES,
  sanitizeRelativeTransferPath,
  sanitizeTransferFileName,
  triggerBrowserDownload,
  uint8ArrayToBase64,
} from '../utils/rdpClipboard';

interface StagedLocalFile {
  name: string;
  size: number;
  lastModified: number;
  bytes: Uint8Array;
}

interface RemoteClipboardFileEntry {
  index: number;
  name: string;
  path: string;
  size: number;
  lastModified: number;
  isDirectory: boolean;
}

interface DownloadedRemoteEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  lastModified: number;
  bytes?: Uint8Array;
}

interface PendingRemoteContentRequest {
  resolve: (data: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface RemoteFileContentsRequest {
  streamId?: number;
  stream_id?: number;
  index?: number;
  fileIndex?: number;
  file_index?: number;
  flags: number;
  position?: number | bigint;
  size?: number;
  requestedSize?: number;
  cbRequested?: number;
  dataId?: number;
}

interface RdpSessionViewProps {
  profile: ConnectionProfile;
  isActiveTab: boolean;
  autoConnect?: boolean;
  isSaved?: boolean;
  reconnectSignal?: number;
  onSaveProfile?: (profile: ConnectionProfile) => void;
  onEdit?: (profile: ConnectionProfile) => void;
  onMarkConnected?: (profileId: string) => void;
}

type RdpState = 'idle' | 'initializing' | 'connecting' | 'connected' | 'error' | 'disconnected';

interface ToastState {
  kind: 'info' | 'ok' | 'warn';
  text: string;
}

type IronRdpLogListener = (message: string) => void;
const ironRdpLogListeners = new Set<IronRdpLogListener>();
let consoleHookInstalled = false;

function installIronRdpConsoleHook() {
  if (consoleHookInstalled) return;
  consoleHookInstalled = true;
  const wrap = (level: 'info' | 'warn' | 'error') => {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        if (ironRdpLogListeners.size > 0) {
          const text = args
            .map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.message : ''))
            .filter(Boolean)
            .join(' ');
          if (text && /cliprdr|fileclip|file list|skipping file|filegroupdescriptor|format list|format_list|clipboard/i.test(text)) {
            ironRdpLogListeners.forEach((listener) => listener(text));
          }
        }
      } catch {
        // log dinleme hatası ana akışı etkilemesin
      }
      orig(...args);
    };
  };
  wrap('info');
  wrap('warn');
  wrap('error');
}

function describeCliprdrFailure(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('cb_stream_fileclip_enabled not negotiated')) {
    return 'Uzak Windows sunucusu dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) kabul etmedi. Sunucudaki RDP pano/sürücü ilkesini kontrol edin.';
  }
  if (lower.includes('not in ready state')) {
    return 'Uzak pano kanalı (CLIPRDR) henüz hazır değil. Birkaç saniye sonra tekrar deneyin.';
  }
  if (lower.includes('absolute path')) {
    return 'Uzak sunucu mutlak dosya yolunu reddetti (CB_FILECLIP_NO_FILE_PATHS).';
  }
  if (lower.includes('exceeding maximum length') || lower.includes('259 character')) {
    return 'Dosya adı Windows 259 karakter sınırını aşıyor.';
  }
  if (lower.includes('empty name') || lower.includes('invalid metadata')) {
    return 'Dosya bilgisi uzak RDP pano doğrulamasından geçemedi.';
  }
  return `Dosya panoya gönderilemedi: ${rawMessage.slice(0, 180)}`;
}

let wasmInitPromise: Promise<unknown> | null = null;
function ensureIronRdpWasm() {
  if (!wasmInitPromise) {
    wasmInitPromise = initIronRdp({ module_or_path: '/wasm/rdp_client_bg.wasm' })
      .then((mod) => {
        installIronRdpConsoleHook();
        try {
          setupIronRdpLog('info');
        } catch {
          // setup aynı oturumda ikinci kez çağrılırsa yok say
        }
        return mod;
      })
      .catch((err) => {
        wasmInitPromise = null;
        throw err;
      });
  }
  return wasmInitPromise;
}

function formatIronError(err: unknown): string {
  if (err instanceof IronError) {
    const kind = err.kind();
    const details = err.rdcleanpathDetails();
    if (kind === IronErrorKind.WrongPassword) {
      return 'Kullanıcı adı veya parola hatalı.';
    }
    if (kind === IronErrorKind.LogonFailure) {
      return 'Oturum açılamadı. Windows kullanıcı adı, etki alanı (domain) ve parola bilgilerini kontrol edin.';
    }
    if (kind === IronErrorKind.AccessDenied) {
      return 'Erişim reddedildi. Kullanıcının Uzak Masaüstü (RDP) yetkisi olmayabilir.';
    }
    if (kind === IronErrorKind.ProxyConnect) {
      return 'Uygulama içi RDP WebSocket köprüsüne (/ws/rdp) bağlanılamadı.';
    }
    if (kind === IronErrorKind.RDCleanPath && details) {
      const wsa = details.wsaErrorCode;
      if (wsa === 10061) {
        return 'Bağlantı reddedildi (3389). Hedef bilgisayarda Uzak Masaüstü açık olduğundan emin olun.';
      }
      if (wsa === 10060) {
        return 'Bağlantı zaman aşımına uğradı. Yerel ağ IP adreslerine (192.168.x.x, 10.x.x.x) yalnızca aynı ağda çalışan kendi kurulumunuzdan erişilebilir.';
      }
      if (wsa === 10051 || wsa === 10065) {
        return 'Hedef sunucuya ağ üzerinden ulaşılamadı.';
      }
      if (wsa === 10013) {
        return 'Güvenlik politikası bu hedef adrese bağlantıya izin vermiyor.';
      }
      return `RDP köprü hatası (kod: ${details.errorCode ?? 'bilinmiyor'}${wsa ? `, WSA: ${wsa}` : ''}).`;
    }
    return err.backtrace().split('\n')[0] || 'RDP bağlantı hatası oluştu.';
  }
  if (err instanceof Error) return err.message;
  return 'RDP bağlantısı kurulamadı.';
}

type DisplayMode = 'fit' | 'stretch' | 'actual';

function toEvenDimension(value: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max, Math.round(value)));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

function measureStageSize(wrapper: HTMLDivElement | null): { width: number; height: number } {
  const rect = wrapper?.getBoundingClientRect();
  const isFs = Boolean(wrapper && document.fullscreenElement === wrapper);
  const rawW =
    rect && rect.width >= 200
      ? rect.width
      : isFs
        ? Math.max(window.innerWidth || 0, window.screen?.width || 0)
        : window.innerWidth || 1280;
  const rawH =
    rect && rect.height >= 150
      ? rect.height
      : isFs
        ? Math.max(window.innerHeight || 0, window.screen?.height || 0)
        : window.innerHeight || 720;
  return {
    width: toEvenDimension(rawW, 800, 3840),
    height: toEvenDimension(rawH, 600, 2160),
  };
}

function getDisplayModeLabel(mode: DisplayMode): string {
  if (mode === 'stretch') return 'Tam Kapla';
  if (mode === 'actual') return '1:1';
  return 'Sığdır';
}

function getNextDisplayMode(mode: DisplayMode): DisplayMode {
  if (mode === 'fit') return 'stretch';
  if (mode === 'stretch') return 'actual';
  return 'fit';
}

function isSameSize(
  a: { width: number; height: number } | null,
  b: { width: number; height: number } | null,
  tolerance = 8
): boolean {
  if (!a || !b) return false;
  return Math.abs(a.width - b.width) <= tolerance && Math.abs(a.height - b.height) <= tolerance;
}

export function RdpSessionView({
  profile,
  isActiveTab,
  autoConnect = true,
  isSaved = false,
  reconnectSignal = 0,
  onSaveProfile,
  onEdit,
  onMarkConnected,
}: RdpSessionViewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<Session | null>(null);
  const autoConnectedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const fsRetryTimerRef = useRef<number | null>(null);
  const resizeVerifyTimerRef = useRef<number | null>(null);
  const connectRef = useRef<((overrideSize?: { width: number; height: number }) => Promise<void>) | null>(null);
  const lastLocalTextRef = useRef<string>('');
  const lastRequestedSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const lastAutoReconnectSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const stateRef = useRef<RdpState>('idle');
  const stagedFilesRef = useRef<StagedLocalFile[]>([]);
  const stagedFilesAtRef = useRef<number>(0);
  const fileClipUnsupportedRef = useRef<boolean>(false);
  const lastCliprdrWarningRef = useRef<string | null>(null);
  const formatListAckRef = useRef<'ok' | 'rejected' | null>(null);
  const pendingAutoPasteRef = useRef(false);
  const autoPasteTimerRef = useRef<number | null>(null);
  const autoPasteCheckTimerRef = useRef<number | null>(null);
  const ctrlVFallbackTimerRef = useRef<number | null>(null);
  const fileRequestSeenRef = useRef(false);
  const lastCompletedToastRef = useRef<{ name: string; at: number }>({ name: '', at: 0 });
  const canStageLocalClipboardRef = useRef<boolean | null>(null);
  const capabilitiesPromiseRef = useRef<Promise<boolean> | null>(null);
  const lastRemoteTextRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const remoteClipboardFilesRef = useRef<RemoteClipboardFileEntry[]>([]);
  const remoteClipboardVersionRef = useRef<number>(0);
  const remotePullTimerRef = useRef<number | null>(null);
  const isPullingRemoteFilesRef = useRef<boolean>(false);
  const nextStreamIdRef = useRef<number>(1);
  const activeRemoteLockIdRef = useRef<number | null>(null);
  const pendingRemoteResponsesRef = useRef<Map<number, PendingRemoteContentRequest>>(new Map());
  const cachedDownloadedRef = useRef<{ version: number; entries: DownloadedRemoteEntry[] } | null>(null);

  const [state, setState] = useState<RdpState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Hazır');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('fit');
  const [desktopSize, setDesktopSize] = useState<{ width: number; height: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [tcpChecking, setTcpChecking] = useState(false);
  const [tcpNote, setTcpNote] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [remoteClipboardCount, setRemoteClipboardCount] = useState(0);
  const [isPullingRemoteFiles, setIsPullingRemoteFiles] = useState(false);
  const [remoteStageReady, setRemoteStageReady] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const layout = getKeyboardLayoutOption(profile.rdp?.keyboardLayout ?? 'tr-q');

  const showToast = useCallback((kind: ToastState['kind'], text: string, duration = 3500) => {
    setToast({ kind, text });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, duration);
  }, []);

  const clearResizeTimers = useCallback(() => {
    if (resizeTimerRef.current) {
      window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
    if (fsRetryTimerRef.current) {
      window.clearTimeout(fsRetryTimerRef.current);
      fsRetryTimerRef.current = null;
    }
    if (resizeVerifyTimerRef.current) {
      window.clearTimeout(resizeVerifyTimerRef.current);
      resizeVerifyTimerRef.current = null;
    }
  }, []);

  const clearClipboardTimers = useCallback(() => {
    if (autoPasteTimerRef.current) {
      window.clearTimeout(autoPasteTimerRef.current);
      autoPasteTimerRef.current = null;
    }
    if (autoPasteCheckTimerRef.current) {
      window.clearTimeout(autoPasteCheckTimerRef.current);
      autoPasteCheckTimerRef.current = null;
    }
    if (ctrlVFallbackTimerRef.current) {
      window.clearTimeout(ctrlVFallbackTimerRef.current);
      ctrlVFallbackTimerRef.current = null;
    }
    pendingAutoPasteRef.current = false;
  }, []);

  const clearPendingRemoteRequests = useCallback((reason = 'RDP oturumu kapandı.') => {
    if (remotePullTimerRef.current) {
      window.clearTimeout(remotePullTimerRef.current);
      remotePullTimerRef.current = null;
    }
    const map = pendingRemoteResponsesRef.current;
    map.forEach((pending) => {
      window.clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    });
    map.clear();
  }, []);

  const ensureClipboardCapabilities = useCallback((): Promise<boolean> => {
    if (canStageLocalClipboardRef.current !== null) {
      return Promise.resolve(canStageLocalClipboardRef.current);
    }
    if (!capabilitiesPromiseRef.current) {
      capabilitiesPromiseRef.current = fetch('/api/rdp-clipboard/capabilities')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { canStageLocalClipboard?: boolean } | null) => {
          const ok = Boolean(data?.canStageLocalClipboard);
          canStageLocalClipboardRef.current = ok;
          return ok;
        })
        .catch(() => {
          canStageLocalClipboardRef.current = false;
          return false;
        });
    }
    return capabilitiesPromiseRef.current;
  }, []);

  useEffect(() => {
    void ensureClipboardCapabilities();
  }, [ensureClipboardCapabilities]);

  useEffect(() => {
    const onCliprdrLog: IronRdpLogListener = (msg) => {
      const lower = msg.toLowerCase();
      if (lower.includes('cb_stream_fileclip_enabled not negotiated')) {
        fileClipUnsupportedRef.current = true;
        lastCliprdrWarningRef.current = msg;
        return;
      }
      if (
        lower.includes('skipping file') ||
        lower.includes('file list validation completed with warnings') ||
        lower.includes('not in ready state') ||
        lower.includes('rejecting file')
      ) {
        lastCliprdrWarningRef.current = msg;
      }
    };
    ironRdpLogListeners.add(onCliprdrLog);
    return () => {
      ironRdpLogListeners.delete(onCliprdrLog);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      clearResizeTimers();
      clearClipboardTimers();
      clearPendingRemoteRequests('RDP sekmesi kapatıldı.');
    };
  }, [clearClipboardTimers, clearPendingRemoteRequests, clearResizeTimers]);

  const readActiveSessionSize = useCallback((): { width: number; height: number } | null => {
    const session = sessionRef.current;
    if (session) {
      try {
        const ds = session.desktopSize();
        try {
          if (ds.width > 0 && ds.height > 0) {
            return { width: ds.width, height: ds.height };
          }
        } finally {
          ds.free();
        }
      } catch {
        // canvas boyutuna düş
      }
    }
    const canvas = canvasRef.current;
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      return { width: canvas.width, height: canvas.height };
    }
    return null;
  }, []);

  // Canvas CSS boyutunu doğrudan hesaplayarak WebView2'de Sığdır / Tam Kapla / 1:1 modlarının kesin çalışmasını sağla
  const applyCanvasDisplaySize = useCallback(() => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper || stateRef.current !== 'connected') return;

    const rect = wrapper.getBoundingClientRect();
    const boxW = Math.max(rect.width, 1);
    const boxH = Math.max(rect.height, 1);
    const cW = Math.max(canvas.width, 1);
    const cH = Math.max(canvas.height, 1);

    if (displayMode === 'stretch') {
      canvas.style.width = `${Math.floor(boxW)}px`;
      canvas.style.height = `${Math.floor(boxH)}px`;
    } else if (displayMode === 'actual') {
      canvas.style.width = `${cW}px`;
      canvas.style.height = `${cH}px`;
    } else {
      const scale = Math.min(boxW / cW, boxH / cH);
      canvas.style.width = `${Math.max(1, Math.floor(cW * scale))}px`;
      canvas.style.height = `${Math.max(1, Math.floor(cH * scale))}px`;
    }
  }, [displayMode]);

  useEffect(() => {
    applyCanvasDisplaySize();
  }, [applyCanvasDisplaySize, desktopSize, stageSize, isFullscreen, state, isActiveTab]);

  const requestRemoteResize = useCallback(
    (force = false, announce = false, reconnectIfIgnored = false) => {
      const session = sessionRef.current;
      const wrapper = wrapperRef.current;
      if (!session || !wrapper || stateRef.current !== 'connected') return;

      const next = measureStageSize(wrapper);
      setStageSize(next);
      const current = readActiveSessionSize();

      if (!force && isSameSize(next, current, 8)) {
        return;
      }

      if (resizeVerifyTimerRef.current) {
        window.clearTimeout(resizeVerifyTimerRef.current);
        resizeVerifyTimerRef.current = null;
      }

      // MS-RDPEDISP için yaklaşık 96 DPI fiziksel boyut (mm) gönder
      const physWidth = Math.max(100, Math.round(next.width * 0.264583));
      const physHeight = Math.max(100, Math.round(next.height * 0.264583));

      let resizeDispatched = false;
      try {
        session.resize(next.width, next.height, 100, physWidth, physHeight);
        lastRequestedSizeRef.current = next;
        resizeDispatched = true;
        if (announce) {
          showToast('info', `Uzak çözünürlük ${next.width}×${next.height} olarak ayarlanıyor...`, 2200);
        }
      } catch {
        resizeDispatched = false;
      }

      if (!reconnectIfIgnored) {
        if (resizeDispatched) {
          resizeVerifyTimerRef.current = window.setTimeout(() => {
            const updated = readActiveSessionSize();
            if (updated) {
              setDesktopSize(updated);
              applyCanvasDisplaySize();
            }
          }, 900);
        }
        return;
      }

      // Aynı hedef boyut için sonsuz yeniden bağlanma döngüsünü önle
      const canAutoReconnect = force || !isSameSize(next, lastAutoReconnectSizeRef.current, 8);

      if (!resizeDispatched) {
        if (!canAutoReconnect) return;
        lastAutoReconnectSizeRef.current = next;
        if (announce) {
          showToast(
            'info',
            `Canlı boyut değişimi desteklenmiyor; ${next.width}×${next.height} çözünürlüğüyle yeniden bağlanılıyor...`,
            3000
          );
        }
        void connectRef.current?.(next);
        return;
      }

      // Sunucu canlı MS-RDPEDISP boyut değişimini 1,2 sn içinde uygulamazsa yeni boyutla temiz yeniden bağlan
      let checks = 0;
      const pollResize = () => {
        if (stateRef.current !== 'connected' || sessionRef.current !== session) {
          return;
        }
        checks += 1;
        const updated = readActiveSessionSize();
        if (updated) {
          setDesktopSize(updated);
          applyCanvasDisplaySize();
        }
        if (isSameSize(updated, next, 12)) {
          lastAutoReconnectSizeRef.current = { width: 0, height: 0 };
          if (announce) {
            showToast('ok', `Ekran çözünürlüğü eşitlendi: ${updated!.width}×${updated!.height}`, 2800);
          }
          return;
        }
        if (checks < 5) {
          resizeVerifyTimerRef.current = window.setTimeout(pollResize, 250);
          return;
        }
        if (!canAutoReconnect) return;
        lastAutoReconnectSizeRef.current = next;
        showToast(
          'info',
          `Ekran ${next.width}×${next.height} boyutuna eşitleniyor...`,
          2500
        );
        void connectRef.current?.(next);
      };
      resizeVerifyTimerRef.current = window.setTimeout(pollResize, 250);
    },
    [applyCanvasDisplaySize, readActiveSessionSize, showToast]
  );

  const pushTextToRemoteClipboard = useCallback(
    async (text: string, announce = false): Promise<boolean> => {
      const session = sessionRef.current;
      if (!session || !text) return false;
      try {
        stagedFilesRef.current = [];
        stagedFilesAtRef.current = 0;
        const cbData = buildTextClipboardData(text);
        await session.onClipboardPaste(cbData);
        lastLocalTextRef.current = text;
        if (announce) {
          showToast('ok', 'Pano metni uzak masaüstüne aktarıldı. Uzakta Ctrl+V ile yapıştırabilirsiniz.');
        }
        return true;
      } catch {
        if (announce) {
          showToast('warn', 'Pano metni uzak masaüstüne aktarılamadı.');
        }
        return false;
      }
    },
    [showToast]
  );

  const sendTransaction = useCallback((build: (tx: InputTransaction) => void) => {
    const session = sessionRef.current;
    if (!session || stateRef.current !== 'connected') return;
    const tx = new InputTransaction();
    try {
      build(tx);
      session.applyInputs(tx);
    } finally {
      tx.free();
    }
  }, []);

  const sendCtrlVKeys = useCallback(() => {
    sendTransaction((tx) => {
      tx.addEvent(DeviceEvent.keyPressed(0x1d));
      tx.addEvent(DeviceEvent.keyPressed(0x2f));
      tx.addEvent(DeviceEvent.keyReleased(0x2f));
      tx.addEvent(DeviceEvent.keyReleased(0x1d));
    });
  }, [sendTransaction]);

  const flushPendingAutoPaste = useCallback(() => {
    if (autoPasteTimerRef.current) {
      window.clearTimeout(autoPasteTimerRef.current);
      autoPasteTimerRef.current = null;
    }
    if (!pendingAutoPasteRef.current) return;
    pendingAutoPasteRef.current = false;
    sendCtrlVKeys();
  }, [sendCtrlVKeys]);

  // Dosyayı CLIPRDR (initiate_file_copy + gecikmeli submit_file_contents) üzerinden uzak masaüstüne aktar
  const sendFilesToRemoteClipboard = useCallback(
    async (files: FileList | File[], autoPasteAfter = false) => {
      const session = sessionRef.current;
      if (!session || stateRef.current !== 'connected') {
        showToast('warn', 'Dosya göndermek için önce RDP bağlantısı kurun.');
        return;
      }

      const fileArr = Array.from(files);
      if (fileArr.length === 0) return;

      const validFiles: StagedLocalFile[] = [];
      for (const file of fileArr) {
        if (file.size > MAX_TRANSFER_FILE_BYTES) {
          showToast('warn', `${file.name} 25 MB sınırını aşıyor ve atlandı.`);
          continue;
        }
        const buf = await file.arrayBuffer();
        validFiles.push({
          name: sanitizeTransferFileName(file.name),
          size: Math.max(0, Math.trunc(file.size)),
          lastModified: Math.trunc(file.lastModified || Date.now()),
          bytes: new Uint8Array(buf),
        });
      }

      if (validFiles.length === 0) return;

      if (fileClipUnsupportedRef.current) {
        showToast(
          'warn',
          'Uzak Windows sunucusu bu oturumda dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) desteklemiyor veya devre dışı bırakmış.',
          6500
        );
        return;
      }

      try {
        // Dosya içeriklerini yerel bellekte beklet; uzak Explorer Paste istediğinde
        // file_contents_request_callback -> submit_file_contents ile parça parça gönderilir.
        stagedFilesRef.current = validFiles;
        stagedFilesAtRef.current = Date.now();
        fileRequestSeenRef.current = false;
        formatListAckRef.current = null;
        lastCliprdrWarningRef.current = null;

        // IronRDP WASM initiate_file_copy yalnızca metadata nesneleri bekler
        const descriptors = validFiles.map((f) => ({
          name: f.name,
          size: f.size,
          lastModified: f.lastModified,
          isDirectory: false,
        }));
        const invokeRes = session.invokeExtension(new Extension('initiate_file_copy', descriptors));
        if (invokeRes && typeof (invokeRes as Promise<unknown>).catch === 'function') {
          (invokeRes as Promise<unknown>).catch((asyncErr: unknown) => {
            showToast(
              'warn',
              `Dosya panoya gönderilemedi: ${asyncErr instanceof Error ? asyncErr.message : String(asyncErr)}`,
              5500
            );
          });
        }

        if (fileClipUnsupportedRef.current || lastCliprdrWarningRef.current) {
          const reason = lastCliprdrWarningRef.current
            ? describeCliprdrFailure(lastCliprdrWarningRef.current)
            : 'Uzak Windows sunucusu dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) kabul etmedi.';
          showToast('warn', reason, 6500);
          return;
        }

        const totalSize = validFiles.reduce((acc, f) => acc + f.size, 0);
        if (autoPasteAfter) {
          pendingAutoPasteRef.current = true;
          if (autoPasteTimerRef.current) {
            window.clearTimeout(autoPasteTimerRef.current);
          }
          if (autoPasteCheckTimerRef.current) {
            window.clearTimeout(autoPasteCheckTimerRef.current);
          }
          // FormatListResponse gecikirse 450ms sonra Ctrl+V tuşunu yine de gönder
          autoPasteTimerRef.current = window.setTimeout(() => {
            flushPendingAutoPaste();
          }, 450);
          // Uzak Explorer 2,5 sn içinde dosya verisi istemediyse net teşhis bilgisini ver
          autoPasteCheckTimerRef.current = window.setTimeout(() => {
            autoPasteCheckTimerRef.current = null;
            if (fileRequestSeenRef.current || stagedFilesRef.current.length === 0) return;

            if (fileClipUnsupportedRef.current || lastCliprdrWarningRef.current) {
              const reason = lastCliprdrWarningRef.current
                ? describeCliprdrFailure(lastCliprdrWarningRef.current)
                : 'Uzak Windows sunucusu dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) kabul etmedi.';
              showToast('warn', reason, 6500);
              return;
            }
            if (formatListAckRef.current === 'rejected') {
              showToast(
                'warn',
                'Uzak Windows sunucusu dosya pano bildirimini reddetti (RDP pano ilkesi kapalı olabilir).',
                6000
              );
              return;
            }
            if (formatListAckRef.current === null) {
              showToast(
                'warn',
                'Uzak sunucu dosya pano bildirimine yanıt vermedi (FormatListResponse gelmedi). Sunucuda rdpclip.exe kapalı olabilir.',
                6500
              );
              return;
            }
            showToast(
              'warn',
              'Sunucu dosya pano bildirimini kabul etti fakat Explorer dosya verisini istemedi. Hedef klasörün içine tıklayıp tekrar Ctrl+V veya Sağ Tık → Yapıştır deneyin.',
              6000
            );
          }, 2500);
          showToast(
            'info',
            `${validFiles.length} dosya (${formatBytesTr(totalSize)}) uzak panoya gönderiliyor...`,
            3000
          );
        } else {
          if (autoPasteCheckTimerRef.current) {
            window.clearTimeout(autoPasteCheckTimerRef.current);
          }
          autoPasteCheckTimerRef.current = window.setTimeout(() => {
            autoPasteCheckTimerRef.current = null;
            if (fileClipUnsupportedRef.current || lastCliprdrWarningRef.current) {
              const reason = lastCliprdrWarningRef.current
                ? describeCliprdrFailure(lastCliprdrWarningRef.current)
                : 'Uzak Windows sunucusu dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) kabul etmedi.';
              showToast('warn', reason, 6500);
            }
          }, 600);
          showToast(
            'ok',
            `${validFiles.length} dosya (${formatBytesTr(totalSize)}) uzak panoya alındı. Hedef klasöre tıklayıp Ctrl+V veya Sağ Tık → Yapıştır kullanın.`,
            5000
          );
        }
      } catch (err) {
        stagedFilesRef.current = [];
        pendingAutoPasteRef.current = false;
        const errMsg = err instanceof Error ? err.message : '';
        if (errMsg) {
          console.error('RDP initiate_file_copy hatası:', err);
        }
        // Yedek yol: Dosya metin ise panoya metin olarak aktar; ikili dosya için bilgi ver
        if (
          validFiles.length === 1 &&
          validFiles[0].size <= 2 * 1024 * 1024 &&
          /\.(txt|csv|log|md|json|xml|sql|ps1|bat|sh|ini|cfg|conf|yml|yaml)$/i.test(
            validFiles[0].name
          )
        ) {
          const text = new TextDecoder('utf-8').decode(validFiles[0].bytes);
          await pushTextToRemoteClipboard(text, false);
          if (autoPasteAfter) sendCtrlVKeys();
          showToast(
            'info',
            `Uzak sunucu dosya kanalını kabul etmediği için ${validFiles[0].name} içeriği metin panosuna aktarıldı.`,
            5000
          );
        } else {
          showToast(
            'warn',
            'Uzak Windows sunucusu bu bağlantıda doğrudan dosya panosunu (CLIPRDR dosya akışı) desteklemiyor veya devre dışı bırakmış.',
            5500
          );
        }
      }
    },
    [flushPendingAutoPaste, pushTextToRemoteClipboard, sendCtrlVKeys, showToast]
  );

  const requestRemoteFileChunk = useCallback(
    (
      activeSession: Session,
      fileIndex: number,
      flags: number,
      position: number,
      size: number
    ): Promise<Uint8Array> => {
      const streamId = nextStreamIdRef.current++;
      if (nextStreamIdRef.current > 0x7fffffff) {
        nextStreamIdRef.current = 1;
      }
      const clipDataId = activeRemoteLockIdRef.current;

      return new Promise<Uint8Array>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingRemoteResponsesRef.current.delete(streamId);
          reject(new Error('Uzak sunucu dosya içeriği isteğine zamanında yanıt vermedi.'));
        }, 15000);

        pendingRemoteResponsesRef.current.set(streamId, { resolve, reject, timer });

        window.setTimeout(() => {
          if (sessionRef.current !== activeSession || stateRef.current !== 'connected') {
            const pending = pendingRemoteResponsesRef.current.get(streamId);
            if (pending) {
              pendingRemoteResponsesRef.current.delete(streamId);
              window.clearTimeout(pending.timer);
              pending.reject(new Error('RDP bağlantısı aktif değil.'));
            }
            return;
          }
          try {
            const payload: Record<string, number> = {
              stream_id: streamId,
              file_index: fileIndex,
              flags,
              position: Math.max(0, Math.trunc(position)),
              size: Math.max(0, Math.trunc(size)),
            };
            if (clipDataId !== null && Number.isFinite(clipDataId)) {
              payload.clip_data_id = clipDataId;
            }
            const res = activeSession.invokeExtension(new Extension('request_file_contents', payload));
            if (res && typeof (res as Promise<unknown>).catch === 'function') {
              (res as Promise<unknown>).catch((err: unknown) => {
                const pending = pendingRemoteResponsesRef.current.get(streamId);
                if (pending) {
                  pendingRemoteResponsesRef.current.delete(streamId);
                  window.clearTimeout(pending.timer);
                  pending.reject(err instanceof Error ? err : new Error(String(err)));
                }
              });
            }
          } catch (err) {
            const pending = pendingRemoteResponsesRef.current.get(streamId);
            if (pending) {
              pendingRemoteResponsesRef.current.delete(streamId);
              window.clearTimeout(pending.timer);
              pending.reject(err instanceof Error ? err : new Error(String(err)));
            }
          }
        }, 0);
      });
    },
    []
  );

  const downloadEntriesToBrowser = useCallback(
    (entries: DownloadedRemoteEntry[]) => {
      const filesOnly = entries.filter((e) => !e.isDirectory);
      if (entries.length === 1 && filesOnly.length === 1) {
        const single = filesOnly[0];
        triggerBrowserDownload(single.bytes ?? new Uint8Array(0), single.name || 'dosya');
        showToast('ok', `${single.name} bilgisayarınıza indirildi.`);
        return;
      }

      const topRoots = new Set(entries.map((e) => e.path.split('/')[0]).filter(Boolean));
      const zipBaseName =
        topRoots.size === 1
          ? sanitizeTransferFileName(Array.from(topRoots)[0])
          : 'fremote-uzak-dosyalar';
      const zipBytes = buildStoredZip(
        entries.map((e) => ({
          path: e.path,
          isDirectory: e.isDirectory,
          bytes: e.bytes,
          lastModified: e.lastModified,
        }))
      );
      triggerBrowserDownload(zipBytes, `${zipBaseName}.zip`, 'application/zip');
      showToast('ok', `${entries.length} öğe (${zipBaseName}.zip) bilgisayarınıza indirildi.`);
    },
    [showToast]
  );

  const pullRemoteClipboardToLocal = useCallback(
    async (mode: 'clipboard' | 'download', announceProgress = false) => {
      const activeSession = sessionRef.current;
      const entries = remoteClipboardFilesRef.current;
      if (!activeSession || stateRef.current !== 'connected' || entries.length === 0) {
        return;
      }

      const version = remoteClipboardVersionRef.current;
      const cached = cachedDownloadedRef.current;
      let downloaded: DownloadedRemoteEntry[] = [];
      let totalBytes = 0;

      if (cached && cached.version === version) {
        downloaded = cached.entries;
        totalBytes = downloaded.reduce((sum, item) => sum + (item.bytes?.byteLength ?? 0), 0);
      } else {
        const knownTotal = entries.reduce((sum, item) => sum + (item.isDirectory ? 0 : item.size), 0);
        if (knownTotal > MAX_REMOTE_STAGE_TOTAL_BYTES) {
          showToast(
            'warn',
            `Uzak panoda ${formatBytesTr(knownTotal)} veri var (sınır: ${formatBytesTr(MAX_REMOTE_STAGE_TOTAL_BYTES)}). Daha küçük dosya/klasör seçin.`,
            6000
          );
          return;
        }

        isPullingRemoteFilesRef.current = true;
        setIsPullingRemoteFiles(true);
        if (announceProgress) {
          showToast('info', `Uzak panodan ${entries.length} öğe alınıyor...`, 2800);
        }

        try {
          for (const entry of entries) {
            if (remoteClipboardVersionRef.current !== version || sessionRef.current !== activeSession) {
              return;
            }
            if (entry.isDirectory) {
              downloaded.push({
                name: entry.name,
                path: entry.path,
                isDirectory: true,
                lastModified: entry.lastModified,
              });
              continue;
            }

            let fileSize = entry.size;
            try {
              const sizeBuf = await requestRemoteFileChunk(
                activeSession,
                entry.index,
                FILECONTENTS_SIZE,
                0,
                8
              );
              const decodedSize = decodeFileSizeUint64LE(sizeBuf);
              if (decodedSize !== null) {
                fileSize = decodedSize;
              }
            } catch (sizeErr) {
              if (entry.size <= 0) {
                throw sizeErr;
              }
            }

            if (totalBytes + fileSize > MAX_REMOTE_STAGE_TOTAL_BYTES) {
              throw new Error(
                `Uzak dosya toplam boyutu ${formatBytesTr(MAX_REMOTE_STAGE_TOTAL_BYTES)} sınırını aşıyor.`
              );
            }

            const fileBytes = new Uint8Array(fileSize);
            let offset = 0;
            while (offset < fileSize) {
              if (remoteClipboardVersionRef.current !== version || sessionRef.current !== activeSession) {
                return;
              }
              const askLen = Math.min(REMOTE_CLIPBOARD_CHUNK_BYTES, fileSize - offset);
              const chunk = await requestRemoteFileChunk(
                activeSession,
                entry.index,
                FILECONTENTS_RANGE,
                offset,
                askLen
              );
              if (chunk.byteLength === 0) {
                break;
              }
              const writeLen = Math.min(chunk.byteLength, fileSize - offset);
              fileBytes.set(chunk.subarray(0, writeLen), offset);
              offset += writeLen;
            }

            const finalBytes = offset < fileSize ? fileBytes.slice(0, offset) : fileBytes;
            totalBytes += finalBytes.byteLength;
            downloaded.push({
              name: entry.name,
              path: entry.path,
              isDirectory: false,
              lastModified: entry.lastModified,
              bytes: finalBytes,
            });
          }

          if (remoteClipboardVersionRef.current !== version) {
            return;
          }
          cachedDownloadedRef.current = { version, entries: downloaded };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Uzak dosya alınamadı.';
          showToast('warn', `Uzak panodan dosya alınamadı: ${msg}`, 6000);
          return;
        } finally {
          if (remoteClipboardVersionRef.current === version) {
            isPullingRemoteFilesRef.current = false;
            setIsPullingRemoteFiles(false);
          }
        }
      }

      if (mode === 'download') {
        downloadEntriesToBrowser(downloaded);
        return;
      }

      const canStage = await ensureClipboardCapabilities();
      if (!canStage) {
        downloadEntriesToBrowser(downloaded);
        return;
      }

      isPullingRemoteFilesRef.current = true;
      setIsPullingRemoteFiles(true);
      try {
        const res = await fetch('/api/rdp-clipboard/stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entries: downloaded.map((item) => ({
              path: item.path,
              isDirectory: item.isDirectory,
              base64: item.isDirectory ? '' : uint8ArrayToBase64(item.bytes ?? new Uint8Array(0)),
            })),
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          fallback?: string;
          rootCount?: number;
          fileCount?: number;
          dirCount?: number;
          totalBytes?: number;
          message?: string;
        } | null;

        if (res.status === 501 || data?.fallback === 'download') {
          canStageLocalClipboardRef.current = false;
          downloadEntriesToBrowser(downloaded);
          return;
        }
        if (!res.ok || !data?.ok) {
          showToast(
            'warn',
            data?.message || 'Dosyalar yerel Windows panosuna yazılamadı. Üst çubuktan indirerek alabilirsiniz.',
            6000
          );
          return;
        }

        setRemoteStageReady(true);
        const topLabel =
          (data.rootCount ?? 1) === 1
            ? downloaded[0].path.split('/')[0]
            : `${data.rootCount ?? downloaded.length} öğe`;
        showToast(
          'ok',
          `${topLabel} (${formatBytesTr(totalBytes)}) yerel panoya alındı. Kendi bilgisayarınızda Ctrl+V veya Sağ Tık → Yapıştır kullanabilirsiniz.`,
          5500
        );
      } catch {
        showToast(
          'warn',
          'Yerel pano servisine ulaşılamadı. Üst çubuktaki düğme ile dosya/ZIP olarak indirebilirsiniz.',
          5500
        );
      } finally {
        isPullingRemoteFilesRef.current = false;
        setIsPullingRemoteFiles(false);
      }
    },
    [downloadEntriesToBrowser, ensureClipboardCapabilities, requestRemoteFileChunk, showToast]
  );

  const disconnect = useCallback(() => {
    clearResizeTimers();
    clearClipboardTimers();
    clearPendingRemoteRequests('RDP oturumu sonlandırıldı.');
    stagedFilesRef.current = [];
    stagedFilesAtRef.current = 0;
    lastRemoteTextRef.current = { text: '', at: 0 };
    fileClipUnsupportedRef.current = false;
    lastCliprdrWarningRef.current = null;
    formatListAckRef.current = null;
    remoteClipboardFilesRef.current = [];
    remoteClipboardVersionRef.current += 1;
    cachedDownloadedRef.current = null;
    activeRemoteLockIdRef.current = null;
    isPullingRemoteFilesRef.current = false;
    setRemoteClipboardCount(0);
    setRemoteStageReady(false);
    setIsPullingRemoteFiles(false);
    const active = sessionRef.current;
    sessionRef.current = null;
    if (active) {
      try {
        active.releaseAllInputs();
        active.shutdown();
      } catch {
        // sessizce kapat
      }
      try {
        active.free();
      } catch {
        // yok say
      }
    }
    setState('disconnected');
    setStatusMessage('RDP oturumu sonlandırıldı.');
  }, [clearClipboardTimers, clearPendingRemoteRequests, clearResizeTimers]);

  const connect = useCallback(async (overrideSize?: { width: number; height: number }) => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;

    disconnect();
    setErrorDetail(null);
    setTcpNote(null);
    setState('initializing');
    setStatusMessage('RDP motoru (WebAssembly) hazırlanıyor...');

    try {
      await ensureIronRdpWasm();

      setState('connecting');
      setStatusMessage(`${profile.host}:${profile.port} adresine uygulama içinden bağlanılıyor...`);

      // Sekme ilk açıldığında yerleşim boyutlarının oturmasını bekle
      if (wrapper.getBoundingClientRect().width < 200 || wrapper.getBoundingClientRect().height < 150) {
        await new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
        );
      }

      const measured = measureStageSize(wrapper);
      setStageSize(measured);
      const parsedFixed =
        !overrideSize && profile.rdp?.resolution && profile.rdp.resolution !== 'fullscreen'
          ? profile.rdp.resolution.split('x').map(Number)
          : null;
      const targetWidth = overrideSize
        ? toEvenDimension(overrideSize.width, 800, 3840)
        : parsedFixed && parsedFixed[0] > 0
          ? toEvenDimension(parsedFixed[0], 800, 3840)
          : measured.width;
      const targetHeight = overrideSize
        ? toEvenDimension(overrideSize.height, 600, 2160)
        : parsedFixed && parsedFixed[1] > 0
          ? toEvenDimension(parsedFixed[1], 600, 2160)
          : measured.height;

      canvas.width = targetWidth;
      canvas.height = targetHeight;
      lastRequestedSizeRef.current = { width: targetWidth, height: targetHeight };
      setDesktopSize({ width: targetWidth, height: targetHeight });

      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const proxyUrl = `${wsProtocol}//${window.location.host}/ws/rdp`;

      const builder = new SessionBuilder();
      builder.username(profile.username);
      builder.password(profile.password || '');
      if (profile.rdp?.domain) {
        builder.serverDomain(profile.rdp.domain);
      }
      builder.destination(`${profile.host}:${profile.port}`);
      builder.proxyAddress(proxyUrl);
      builder.authToken('fremote-local');
      builder.desktopSize(new DesktopSize(targetWidth, targetHeight));
      builder.renderCanvas(canvas);
      builder.canvasResizedCallback(() => {
        if (canvas.width > 0 && canvas.height > 0) {
          setDesktopSize({ width: canvas.width, height: canvas.height });
        }
      });
      builder.setCursorStyleCallbackContext(canvas);
      builder.setCursorStyleCallback(
        (style: string, data?: string, hotspotX?: number, hotspotY?: number) => {
          if (style === 'url' && data) {
            canvas.style.cursor = `url(${data}) ${hotspotX ?? 0} ${hotspotY ?? 0}, auto`;
          } else if (style === 'hidden') {
            canvas.style.cursor = 'none';
          } else if (style === 'default') {
            canvas.style.cursor = 'default';
          } else {
            canvas.style.cursor = style || 'default';
          }
        }
      );

      // Uzak masaüstünde kopyalanan metni yerel panoya aktar (masaüstünde doğrudan Windows panosu + tarayıcı yedekleri)
      builder.remoteClipboardChangedCallback((data: ClipboardData) => {
        const text = extractTextFromClipboardData(data);
        if (text === null || text.length === 0) return;

        const now = Date.now();
        if (lastRemoteTextRef.current.text === text && now - lastRemoteTextRef.current.at < 400) {
          return;
        }
        lastRemoteTextRef.current = { text, at: now };
        lastLocalTextRef.current = text;

        // Uzak panoda yeni metin varsa eski dosya listesini temizle
        remoteClipboardFilesRef.current = [];
        cachedDownloadedRef.current = null;
        setRemoteClipboardCount(0);
        setRemoteStageReady(false);

        void (async () => {
          const canUseDesktopClip = await ensureClipboardCapabilities();
          if (canUseDesktopClip) {
            try {
              const res = await fetch('/api/rdp-clipboard/text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text }),
              });
              if (res.ok) {
                showToast('ok', 'Uzak masaüstünde kopyalanan metin yerel panonuza alındı.');
                return;
              }
              if (res.status === 501) {
                canStageLocalClipboardRef.current = false;
              }
            } catch {
              // Tarayıcı panosu yedeğine düş
            }
          }

          if (navigator.clipboard?.writeText) {
            try {
              await navigator.clipboard.writeText(text);
              showToast('ok', 'Uzak masaüstünde kopyalanan metin yerel panonuza alındı.');
              return;
            } catch {
              // execCommand yedeğine düş
            }
          }

          if (copyTextWithExecCommandFallback(text)) {
            showToast('ok', 'Uzak masaüstünde kopyalanan metin yerel panonuza alındı.');
            return;
          }

          showToast(
            'warn',
            'Uzak metin alındı ancak yerel panoya yazılamadı. Uygulama penceresinin odakta olduğundan emin olun.',
            5000
          );
        })();
      });

      // Uzak masaüstü yapıştırma istediğinde yerel panodan metni oku ve gönder
      // (Uzak panoda aktif dosya transferi varsa eski metinle dosyanın üzerine yazma)
      builder.forceClipboardUpdateCallback(() => {
        if (stagedFilesRef.current.length > 0 || isPullingRemoteFilesRef.current) return;
        if (!navigator.clipboard?.readText) return;
        navigator.clipboard
          .readText()
          .then((text) => {
            if (stagedFilesRef.current.length > 0 || isPullingRemoteFilesRef.current) return;
            if (text && text !== lastLocalTextRef.current) {
              void pushTextToRemoteClipboard(text, false);
            }
          })
          .catch(() => {
            // sessizce geç
          });
      });

      // Uzak masaüstünde kopyalanan dosya/klasörleri algıla; masaüstünde yerel Windows panosuna (CF_HDROP) al
      builder.extension(
        new Extension(
          'files_available_callback',
          (
            files: Array<{
              name?: string;
              path?: string;
              size?: number;
              lastModified?: number;
              isDirectory?: boolean;
            }>,
            clipDataId?: unknown
          ) => {
            if (!Array.isArray(files) || files.length === 0) return;

            const normalized: RemoteClipboardFileEntry[] = files.map((f, idx) => {
              const safeName = sanitizeTransferFileName(String(f?.name || f?.path || `dosya_${idx + 1}`));
              const safeRelPath = sanitizeRelativeTransferPath(
                String(f?.path || f?.name || safeName),
                safeName
              );
              return {
                index: idx,
                name: safeName,
                path: safeRelPath,
                size: Math.max(0, Math.trunc(Number(f?.size ?? 0))),
                lastModified: Math.trunc(Number(f?.lastModified ?? Date.now())),
                isDirectory: Boolean(f?.isDirectory),
              };
            });

            const parsedLockId =
              typeof clipDataId === 'number' && Number.isFinite(clipDataId)
                ? Math.trunc(clipDataId)
                : clipDataId && typeof clipDataId === 'object'
                  ? Number(
                      (clipDataId as { clipDataId?: number; dataId?: number }).clipDataId ??
                        (clipDataId as { dataId?: number }).dataId
                    )
                  : NaN;

            // Yeni uzak kopyalama geldi; eski yerel dosya sahnelemesini ve bekleyen istekleri temizle
            clearPendingRemoteRequests('Yeni uzak pano kopyalaması alındı.');
            activeRemoteLockIdRef.current = Number.isFinite(parsedLockId)
              ? Math.trunc(parsedLockId)
              : null;
            remoteClipboardVersionRef.current += 1;
            remoteClipboardFilesRef.current = normalized;
            cachedDownloadedRef.current = null;
            stagedFilesRef.current = [];
            stagedFilesAtRef.current = 0;
            setRemoteClipboardCount(normalized.length);
            setRemoteStageReady(false);

            const topRoots = new Set(normalized.map((item) => item.path.split('/')[0]).filter(Boolean));
            const label =
              topRoots.size === 1
                ? Array.from(topRoots)[0]
                : `${topRoots.size || normalized.length} öğe`;

            if (fileClipUnsupportedRef.current) {
              showToast(
                'warn',
                'Uzak Windows sunucusu dosya panosu akışını (CB_STREAM_FILECLIP_ENABLED) müzakere etmediği için dosyalar alınamıyor.',
                6500
              );
              return;
            }

            void ensureClipboardCapabilities().then((canStage) => {
              if (remoteClipboardFilesRef.current !== normalized) return;
              if (canStage) {
                showToast('info', `${label} uzak panodan alınıyor...`, 2500);
                remotePullTimerRef.current = window.setTimeout(() => {
                  remotePullTimerRef.current = null;
                  void pullRemoteClipboardToLocal('clipboard', false);
                }, 160);
              } else {
                showToast(
                  'info',
                  `${label} uzak panoda hazır. İndirmek için üst çubuktaki ‘Uzak Panoyu Al’ düğmesini kullanın.`,
                  5500
                );
              }
            });
          }
        )
      );

      // Uzak Windows Explorer yapıştırma istediğinde dosya boyutunu ve içeriğini gönder (MS-RDPECLIP)
      builder.extension(
        new Extension('file_contents_request_callback', (req: RemoteFileContentsRequest) => {
          const activeSession = sessionRef.current;
          if (!activeSession || !req) return;

          fileRequestSeenRef.current = true;
          if (autoPasteCheckTimerRef.current) {
            window.clearTimeout(autoPasteCheckTimerRef.current);
            autoPasteCheckTimerRef.current = null;
          }

          const streamId = Number(req.streamId ?? req.stream_id);
          const fileIndex = Number(req.index ?? req.fileIndex ?? req.file_index);
          const flags = Number(req.flags);
          const staged = stagedFilesRef.current[fileIndex];

          const sendResponse = (isError: boolean, data: Uint8Array, completedName?: string, completedSize?: number) => {
            // WASM RefCell çakışmasını önlemek için yanıtı bir sonraki olay döngüsünde gönder
            window.setTimeout(() => {
              if (sessionRef.current !== activeSession || stateRef.current !== 'connected') {
                return;
              }
              try {
                const res = activeSession.invokeExtension(
                  new Extension('submit_file_contents', {
                    stream_id: streamId,
                    is_error: isError,
                    data,
                  })
                );
                if (res && typeof (res as Promise<unknown>).catch === 'function') {
                  (res as Promise<unknown>).catch((asyncErr: unknown) => {
                    showToast(
                      'warn',
                      `Dosya verisi gönderilemedi: ${asyncErr instanceof Error ? asyncErr.message : String(asyncErr)}`,
                      5500
                    );
                  });
                }
                if (completedName !== undefined && completedSize !== undefined) {
                  const now = Date.now();
                  if (
                    lastCompletedToastRef.current.name !== completedName ||
                    now - lastCompletedToastRef.current.at > 1500
                  ) {
                    lastCompletedToastRef.current = { name: completedName, at: now };
                    showToast('ok', `${completedName} (${formatBytesTr(completedSize)}) uzak klasöre aktarıldı.`);
                  }
                }
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.error('RDP submit_file_contents hatası:', err);
                showToast('warn', `Dosya aktarımı hatası: ${msg}`, 5500);
              }
            }, 0);
          };

          if (!staged) {
            sendResponse(true, new Uint8Array(0));
            return;
          }

          if ((flags & FILECONTENTS_SIZE) !== 0) {
            sendResponse(false, encodeFileSizeUint64LE(staged.size));
            return;
          }

          if ((flags & FILECONTENTS_RANGE) !== 0) {
            const start = Math.max(0, Math.trunc(Number(req.position ?? 0)));
            const reqLen = Math.max(
              0,
              Math.trunc(Number(req.size ?? req.requestedSize ?? req.cbRequested ?? 0))
            );
            const end = Math.min(staged.bytes.byteLength, start + reqLen);
            const chunk =
              start <= staged.bytes.byteLength
                ? staged.bytes.slice(start, end)
                : new Uint8Array(0);
            const isDone = end >= staged.bytes.byteLength;
            sendResponse(false, chunk, isDone ? staged.name : undefined, isDone ? staged.size : undefined);
            return;
          }

          sendResponse(true, new Uint8Array(0));
        })
      );

      // FormatListResponse geldiğinde Windows rdpclip.exe kaydı için kısa bir gecikmeyle Ctrl+V gönder
      builder.extension(
        new Extension('format_list_response_callback', (accepted: unknown) => {
          const isRejected = accepted === false || accepted === 'fail';
          formatListAckRef.current = isRejected ? 'rejected' : 'ok';
          if (isRejected) {
            if (autoPasteTimerRef.current) {
              window.clearTimeout(autoPasteTimerRef.current);
              autoPasteTimerRef.current = null;
            }
            if (autoPasteCheckTimerRef.current) {
              window.clearTimeout(autoPasteCheckTimerRef.current);
              autoPasteCheckTimerRef.current = null;
            }
            pendingAutoPasteRef.current = false;
            showToast(
              'warn',
              'Uzak Windows sunucusu pano dosya aktarımını reddetti (grup ilkesi veya RDP ayarı kapalı olabilir).'
            );
            return;
          }
          if (pendingAutoPasteRef.current) {
            if (autoPasteTimerRef.current) {
              window.clearTimeout(autoPasteTimerRef.current);
            }
            autoPasteTimerRef.current = window.setTimeout(() => {
              flushPendingAutoPaste();
            }, 150);
          }
        })
      );

      // Uzak sunucudan istenen dosya parçalarını (FILECONTENTS_SIZE / RANGE) eşleştir
      builder.extension(
        new Extension(
          'file_contents_response_callback',
          (resp: {
            streamId?: number;
            stream_id?: number;
            isError?: boolean;
            is_error?: boolean;
            data?: unknown;
          }) => {
            const sid = Number(resp?.streamId ?? resp?.stream_id);
            const pending = pendingRemoteResponsesRef.current.get(sid);
            if (!pending) return;
            pendingRemoteResponsesRef.current.delete(sid);
            window.clearTimeout(pending.timer);
            if (resp?.isError || resp?.is_error) {
              pending.reject(new Error('Uzak sunucu dosya içeriğini göndermeyi reddetti.'));
              return;
            }
            pending.resolve(normalizeToUint8Array(resp?.data));
          }
        )
      );

      // Uzak pano kilit kimliğini (CB_CAN_LOCK_CLIPDATA) takip et
      builder.extension(
        new Extension('lock_callback', (arg: unknown) => {
          const id =
            typeof arg === 'number'
              ? arg
              : Number(
                  (arg as { clipDataId?: number; dataId?: number } | null)?.clipDataId ??
                    (arg as { dataId?: number } | null)?.dataId
                );
          if (Number.isFinite(id)) {
            activeRemoteLockIdRef.current = id;
          }
        })
      );
      builder.extension(
        new Extension('unlock_callback', () => {
          activeRemoteLockIdRef.current = null;
        })
      );
      builder.extension(
        new Extension('locks_expired_callback', () => {
          activeRemoteLockIdRef.current = null;
        })
      );

      builder.extension(new Extension('enable_credssp', true));

      const session = await builder.connect();
      sessionRef.current = session;
      stateRef.current = 'connected';
      const actualSize = readActiveSessionSize();
      if (actualSize) {
        setDesktopSize(actualSize);
      }
      setState('connected');
      setStatusMessage(`Bağlı · ${profile.host}:${profile.port} · Pano Eşitleme Açık`);
      onMarkConnected?.(profile.id);
      canvas.focus();

      session
        .run()
        .then((info) => {
          const reason = info.reason();
          if (sessionRef.current === session) {
            sessionRef.current = null;
            setState('disconnected');
            setStatusMessage(reason ? `Oturum kapandı: ${reason}` : 'RDP oturumu kapandı.');
          }
        })
        .catch((runErr) => {
          if (sessionRef.current === session) {
            sessionRef.current = null;
            const msg = formatIronError(runErr);
            setState('error');
            setErrorDetail(msg);
            setStatusMessage('Bağlantı kesildi');
          }
        });
    } catch (err) {
      const msg = formatIronError(err);
      setState('error');
      setErrorDetail(msg);
      setStatusMessage('Bağlantı kurulamadı');
    }
  }, [clearPendingRemoteRequests, disconnect, ensureClipboardCapabilities, flushPendingAutoPaste, onMarkConnected, profile, pullRemoteClipboardToLocal, pushTextToRemoteClipboard, readActiveSessionSize, showToast]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const lastReconnectSignalRef = useRef(reconnectSignal);
  useEffect(() => {
    if (reconnectSignal !== lastReconnectSignalRef.current) {
      lastReconnectSignalRef.current = reconnectSignal;
      if (reconnectSignal > 0) {
        void connectRef.current?.();
      }
    }
  }, [reconnectSignal]);

  useEffect(() => {
    if (autoConnect && !autoConnectedRef.current) {
      autoConnectedRef.current = true;
      void connect();
    }
    return () => {
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  // Tarayıcı/WebView2 yerel paste olayını yakala (metin veya Explorer'dan Ctrl+C ile kopyalanan dosya)
  useEffect(() => {
    if (!isActiveTab || state !== 'connected') return;

    const handleNativePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (ctrlVFallbackTimerRef.current) {
        window.clearTimeout(ctrlVFallbackTimerRef.current);
        ctrlVFallbackTimerRef.current = null;
      }

      const files = extractFilesFromDataTransfer(e.clipboardData);
      if (files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void sendFilesToRemoteClipboard(files, true);
        return;
      }

      const text = e.clipboardData?.getData('text/plain');
      if (text) {
        // Dosya sürükle-bırak / Dosya Gönder sonrası eski metin panosu dosyayı ezmesin
        if (
          stagedFilesRef.current.length > 0 &&
          (text === lastLocalTextRef.current || Date.now() - stagedFilesAtRef.current < 15000)
        ) {
          e.preventDefault();
          e.stopPropagation();
          sendCtrlVKeys();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        void pushTextToRemoteClipboard(text, false).then((ok) => {
          if (ok) {
            sendCtrlVKeys();
          }
        });
        return;
      }

      // Yerel panoda metin/dosya yoksa uzak oturumda zaten kopyalanmış veriyi yapıştır
      sendCtrlVKeys();
    };

    window.addEventListener('paste', handleNativePaste);
    return () => window.removeEventListener('paste', handleNativePaste);
  }, [isActiveTab, state, pushTextToRemoteClipboard, sendCtrlVKeys, sendFilesToRemoteClipboard]);

  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement === wrapperRef.current);
      setIsFullscreen(fs);
      if (wrapperRef.current) {
        setStageSize(measureStageSize(wrapperRef.current));
      }
      if (stateRef.current !== 'connected') return;
      if (resizeTimerRef.current) window.clearTimeout(resizeTimerRef.current);
      if (fsRetryTimerRef.current) window.clearTimeout(fsRetryTimerRef.current);
      // Tam ekran geçiş animasyonu tamamlandıktan sonra uzak masaüstü boyutunu eşitle
      resizeTimerRef.current = window.setTimeout(() => {
        requestRemoteResize(true, false, false);
      }, 150);
      fsRetryTimerRef.current = window.setTimeout(() => {
        requestRemoteResize(false, false, false);
      }, 500);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [requestRemoteResize]);

  // Pencere köşelerden uzatılıp daraltıldığında veya sol panel değiştiğinde uzak çözünürlüğü otomatik eşitle
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    const scheduleAutoResize = () => {
      const rect = wrapper.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 150) return;

      const next = measureStageSize(wrapper);
      setStageSize(next);
      applyCanvasDisplaySize();

      if (stateRef.current !== 'connected' || !isActiveTab) return;
      if (resizeTimerRef.current) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        requestRemoteResize(false, false, true);
      }, 450);
    };

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleAutoResize) : null;
    observer?.observe(wrapper);
    window.addEventListener('resize', scheduleAutoResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', scheduleAutoResize);
    };
  }, [applyCanvasDisplaySize, isActiveTab, requestRemoteResize]);

  useEffect(() => {
    if (isActiveTab && state === 'connected') {
      canvasRef.current?.focus();
    }
  }, [isActiveTab, state]);


  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const canvasW = Math.max(canvas.width, 1);
    const canvasH = Math.max(canvas.height, 1);
    const relX = (e.clientX - rect.left) / Math.max(rect.width, 1);
    const relY = (e.clientY - rect.top) / Math.max(rect.height, 1);
    return {
      x: Math.max(0, Math.min(canvasW - 1, Math.round(relX * canvasW))),
      y: Math.max(0, Math.min(canvasH - 1, Math.round(relY * canvasH))),
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;
    const { x, y } = getCanvasCoords(e);
    sendTransaction((tx) => tx.addEvent(DeviceEvent.mouseMove(x, y)));
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;
    e.preventDefault();
    e.stopPropagation();
    canvasRef.current?.focus();
    const { x, y } = getCanvasCoords(e);
    const btn = mapMouseButtonToRdp(e.button);
    sendTransaction((tx) => {
      tx.addEvent(DeviceEvent.mouseMove(x, y));
      tx.addEvent(DeviceEvent.mouseButtonPressed(btn));
    });
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = getCanvasCoords(e);
    const btn = mapMouseButtonToRdp(e.button);
    sendTransaction((tx) => {
      tx.addEvent(DeviceEvent.mouseMove(x, y));
      tx.addEvent(DeviceEvent.mouseButtonReleased(btn));
    });
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;
    e.preventDefault();
    const vertical = Math.abs(e.deltaY) >= Math.abs(e.deltaX);
    const amount = Math.round(vertical ? -e.deltaY : e.deltaX);
    if (amount !== 0) {
      sendTransaction((tx) =>
        tx.addEvent(DeviceEvent.wheelRotations(vertical, amount, RotationUnit.Pixel))
      );
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;

    // Ctrl+V / Cmd+V sırasında preventDefault çağırmadan tarayıcının yerel paste olayına
    // izin ver; böylece Explorer'dan kopyalanan dosyalar (clipboardData.files) yakalanır.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v') {
      e.stopPropagation();
      if (ctrlVFallbackTimerRef.current) {
        window.clearTimeout(ctrlVFallbackTimerRef.current);
      }
      ctrlVFallbackTimerRef.current = window.setTimeout(() => {
        ctrlVFallbackTimerRef.current = null;
        sendCtrlVKeys();
      }, 90);
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (shouldSendUnicode(e.nativeEvent)) {
      sendTransaction((tx) => tx.addEvent(DeviceEvent.unicodePressed(e.key)));
      return;
    }

    const scancode = getScancodeForEvent(e.nativeEvent);
    if (scancode !== undefined) {
      sendTransaction((tx) => tx.addEvent(DeviceEvent.keyPressed(scancode)));
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (state !== 'connected') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (shouldSendUnicode(e.nativeEvent)) {
      sendTransaction((tx) => tx.addEvent(DeviceEvent.unicodeReleased(e.key)));
      return;
    }

    const scancode = getScancodeForEvent(e.nativeEvent);
    if (scancode !== undefined) {
      sendTransaction((tx) => tx.addEvent(DeviceEvent.keyReleased(scancode)));
    }
  };

  const handlePushClipboardClick = async () => {
    if (state !== 'connected') {
      showToast('warn', 'Pano göndermek için önce RDP bağlantısı kurun.');
      return;
    }
    if (!navigator.clipboard?.readText) {
      showToast('warn', 'Tarayıcınız doğrudan pano okumayı desteklemiyor.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showToast('info', 'Yerel panonuzda yapıştırılacak metin bulunamadı.');
        return;
      }
      await pushTextToRemoteClipboard(text, true);
      canvasRef.current?.focus();
    } catch {
      showToast('warn', 'Tarayıcı pano okuma izni vermedi. Uzak ekrana tıklayıp doğrudan Ctrl+V kullanabilirsiniz.');
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (state !== 'connected') return;
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (state !== 'connected') return;
    const droppedFiles = extractFilesFromDataTransfer(e.dataTransfer);
    if (droppedFiles.length > 0) {
      void sendFilesToRemoteClipboard(droppedFiles, false);
    }
  };

  const handleSendCtrlAltDel = () => {
    sendTransaction((tx) => {
      tx.addEvent(DeviceEvent.keyPressed(0x1d));
      tx.addEvent(DeviceEvent.keyPressed(0x38));
      tx.addEvent(DeviceEvent.keyPressed(0xe053));
      tx.addEvent(DeviceEvent.keyReleased(0xe053));
      tx.addEvent(DeviceEvent.keyReleased(0x38));
      tx.addEvent(DeviceEvent.keyReleased(0x1d));
    });
    canvasRef.current?.focus();
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (wrapperRef.current) {
        await wrapperRef.current.requestFullscreen();
      }
    } catch {
      // yok say
    }
  };

  const handleCopyFreeRdp = async () => {
    try {
      await navigator.clipboard.writeText(generateFreeRdpCommand(profile));
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // yok say
    }
  };

  const handlePortTest = async () => {
    setTcpChecking(true);
    setTcpNote(null);
    try {
      const res = await fetch('/api/test-tcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: profile.host, port: profile.port }),
      });
      const data = (await res.json()) as { message?: string };
      setTcpNote(data.message || 'Kontrol tamamlandı.');
    } catch {
      setTcpNote('Port testi servisine ulaşılamadı.');
    } finally {
      setTcpChecking(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-950">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void sendFilesToRemoteClipboard(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Kompakt Oturum Araç Çubuğu */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {profile.name}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
            RDP · {profile.username}@{profile.host}:{profile.port} · {layout.label}
            {desktopSize ? ` · ${desktopSize.width}×${desktopSize.height}` : ''}
            {state === 'connected' && desktopSize && stageSize && !isSameSize(desktopSize, stageSize, 16)
              ? ` (pencere: ${stageSize.width}×${stageSize.height})`
              : ''}{' '}
            · {statusMessage}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {state === 'connected' || state === 'connecting' || state === 'initializing' ? (
            <button
              type="button"
              onClick={disconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Bağlantıyı Kes</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void connect()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{state === 'error' || state === 'disconnected' ? 'Yeniden Bağlan' : 'Bağlan'}</span>
            </button>
          )}

          {state === 'connected' && (
            <>
              <button
                type="button"
                onClick={() => void handlePushClipboardClick()}
                title="Yerel panodaki metni uzak masaüstüne aktar"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Pano Gönder</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Dosya seçip uzak masaüstü panosuna gönder (veya sürükleyip bırak)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>Dosya Gönder</span>
              </button>

              {remoteClipboardCount > 0 && (
                <button
                  type="button"
                  disabled={isPullingRemoteFiles}
                  onClick={() =>
                    void pullRemoteClipboardToLocal(
                      remoteStageReady || !canStageLocalClipboardRef.current ? 'download' : 'clipboard',
                      true
                    )
                  }
                  title={
                    remoteStageReady
                      ? 'Uzak panodaki dosya/klasör zaten yerel panoya alındı; isterseniz dosya veya ZIP olarak indirin'
                      : 'Uzak panoda kopyalanan dosya/klasörleri yerel bilgisayarınıza alın'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {isPullingRemoteFiles ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isPullingRemoteFiles
                      ? 'Alınıyor...'
                      : remoteStageReady
                        ? `İndir (${remoteClipboardCount})`
                        : `Uzak Panoyu Al (${remoteClipboardCount})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSendCtrlAltDel}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Ctrl+Alt+Del</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMode = getNextDisplayMode(displayMode);
                  setDisplayMode(nextMode);
                  showToast(
                    'info',
                    nextMode === 'stretch'
                      ? 'Tam Kapla modu: Ekran boşluksuz olarak pencereyi doldurur.'
                      : nextMode === 'actual'
                        ? '1:1 modu: Uzak masaüstü gerçek piksel boyutunda gösterilir.'
                        : 'Sığdır modu: En-boy oranı korunarak pencereye sığdırılır.',
                    2200
                  );
                }}
                title="Görünüm modunu değiştir: Sığdır / Tam Kapla / 1:1"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Frame className="w-3.5 h-3.5" />
                <span>{getDisplayModeLabel(displayMode)}</span>
              </button>

              <button
                type="button"
                onClick={() => requestRemoteResize(true, true, true)}
                title="Uzak Windows çözünürlüğünü bu pencere boyutuna eşitle (gerekirse yeni boyutla yeniden bağlanır)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Scan className="w-3.5 h-3.5" />
                <span>Boyutu Eşitle</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handlePortTest()}
            disabled={tcpChecking}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{tcpChecking ? 'Test...' : 'Port Testi'}</span>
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

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
            title={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          {onEdit && isSaved && (
            <button
              type="button"
              onClick={() => onEdit(profile)}
              aria-label="Bağlantıyı düzenle"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Canlı RDP Canvas Ekranı + Sürükle-Bırak */}
      <div
        ref={wrapperRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex-1 min-h-0 relative flex bg-slate-950 ${
          displayMode === 'actual' ? 'overflow-auto' : 'overflow-hidden'
        }`}
      >
        <canvas
          ref={canvasRef}
          data-rdp-canvas={profile.id}
          data-rdp-name={profile.name}
          tabIndex={0}
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onAuxClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className={`m-auto shrink-0 outline-none cursor-crosshair ${
            state === 'connected' ? 'block' : 'hidden'
          }`}
        />

        {/* Tam ekran modunda üst kenar hızlı kontrol çubuğu */}
        {isFullscreen && state === 'connected' && (
          <div className="fixed top-0 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-b-lg bg-slate-900/90 border-x border-b border-slate-700/80 text-slate-100 text-xs shadow-lg opacity-25 hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <span className="font-mono tabular-nums text-[11px] text-slate-300 pr-1 border-r border-slate-700 whitespace-nowrap">
              {profile.name}
              {desktopSize ? ` · ${desktopSize.width}×${desktopSize.height}` : ''}
            </span>
            <button
              type="button"
              onClick={() => requestRemoteResize(true, true, true)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Scan className="w-3.5 h-3.5" />
              <span>Boyutu Eşitle</span>
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode((prev) => getNextDisplayMode(prev))}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Frame className="w-3.5 h-3.5" />
              <span>{getDisplayModeLabel(displayMode)}</span>
            </button>
            <button
              type="button"
              onClick={handleSendCtrlAltDel}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Ctrl+Alt+Del</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Çık</span>
            </button>
          </div>
        )}

        {/* Sürükle-bırak kaplaması */}
        {isDraggingFile && state === 'connected' && (
          <div className="absolute inset-0 z-20 bg-blue-950/75 border-2 border-dashed border-blue-400 flex flex-col items-center justify-center gap-3 text-white pointer-events-none">
            <UploadCloud className="w-10 h-10 text-blue-300" />
            <p className="text-sm font-semibold">
              Dosyayı uzak masaüstü panosuna göndermek için bırakın
            </p>
            <p className="text-xs text-blue-200">
              Ardından uzak Windows ekranında Ctrl+V ile yapıştırabilirsiniz
            </p>
          </div>
        )}

        {/* Bildirim mesajı */}
        {toast && (
          <div
            className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-lg text-xs font-medium border shadow-lg max-w-md text-center ${
              toast.kind === 'ok'
                ? 'bg-emerald-950/95 border-emerald-700 text-emerald-100'
                : toast.kind === 'warn'
                  ? 'bg-amber-950/95 border-amber-700 text-amber-100'
                  : 'bg-slate-900/95 border-slate-700 text-slate-100'
            }`}
          >
            {toast.text}
          </div>
        )}

        {(state === 'initializing' || state === 'connecting') && (
          <div className="text-center px-6 max-w-md space-y-3 text-slate-200">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-blue-400" />
            <p className="text-sm font-semibold">{statusMessage}</p>
            <p className="text-xs text-slate-400">
              IronRDP WebAssembly motoru ile uygulama içi doğrudan RDP oturumu açılıyor.
            </p>
          </div>
        )}

        {(state === 'idle' || state === 'disconnected' || state === 'error') && (
          <div className="max-w-lg w-full mx-4 bg-slate-900 border border-slate-800 rounded-xl p-6 text-slate-100 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-800 flex items-center justify-center shrink-0">
                {state === 'error' ? (
                  <AlertCircle className="w-5 h-5 text-amber-400" />
                ) : (
                  <Monitor className="w-5 h-5 text-blue-400" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">
                  {state === 'error'
                    ? 'Uygulama İçi RDP Bağlantısı Kurulamadı'
                    : state === 'disconnected'
                      ? 'RDP Oturumu Kapandı'
                      : 'Uygulama İçi RDP Oturumu'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {errorDetail ||
                    tcpNote ||
                    `${profile.host}:${profile.port} adresine doğrudan uygulama içinden bağlanmak için “Bağlan” düğmesine tıklayın.`}
                </p>
              </div>
            </div>

            {tcpNote && errorDetail && (
              <p className="text-xs text-amber-300 bg-amber-950/40 border border-amber-900/60 px-3 py-2 rounded-lg">
                {tcpNote}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void connect()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Tekrar Bağlan</span>
              </button>

              <button
                type="button"
                onClick={() => downloadRdpFile(profile)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.rdp İndir</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyFreeRdp()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 cursor-pointer"
              >
                {copiedCmd ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedCmd ? 'Kopyalandı' : 'FreeRDP Komutu'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
