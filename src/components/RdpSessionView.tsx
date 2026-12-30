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
  X,
  Folder,
  FileText,
  FolderOpen,
  ClipboardCopy,
} from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import { downloadRdpFile, generateFreeRdpCommand } from '../utils/rdpGenerator';
import { getKeyboardLayoutOption } from '../utils/turkish';
import {
  getScancodeForEvent,
  mapMouseButtonToRdp,
  shouldSendUnicode,
} from '../utils/scancodes';
import { extractFilesFromDataTransfer, formatBytesTr } from '../utils/rdpClipboard';
import { useRdpClipboard, type ClipboardToastKind } from '../hooks/useRdpClipboard';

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
  kind: ClipboardToastKind;
  text: string;
}

let wasmInitPromise: Promise<unknown> | null = null;
function ensureIronRdpWasm() {
  if (!wasmInitPromise) {
    wasmInitPromise = initIronRdp({ module_or_path: '/wasm/rdp_client_bg.wasm' }).catch((err) => {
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
  const lastRequestedSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const lastAutoReconnectSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const stateRef = useRef<RdpState>('idle');
  const isConnectedRef = useRef<boolean>(false);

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
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [openingShare, setOpeningShare] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    stateRef.current = state;
    isConnectedRef.current = state === 'connected';
    if (state !== 'connected') {
      setDownloadModalOpen(false);
    }
  }, [state]);

  useEffect(() => {
    if (!downloadModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDownloadModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [downloadModalOpen]);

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

  const handleOpenRemoteShare = useCallback(
    async (share: 'C$' | 'D$' | 'Users' | '') => {
      const targetLabel = share ? `\\\\${profile.host}\\${share}` : `\\\\${profile.host}`;
      setOpeningShare(share || 'root');
      try {
        const res = await fetch('/api/rdp-clipboard/open-share', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ host: profile.host, share }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
        if (!res.ok || !data?.ok) {
          showToast('warn', data?.message || `${targetLabel} açılamadı.`);
          return;
        }
        showToast(
          'info',
          `${targetLabel} Windows Gezgini'nde açılıyor. İstediğiniz dosya/klasörü kopyalayıp bilgisayarınıza yapıştırabilirsiniz.`,
          4500
        );
      } catch {
        showToast('warn', `${targetLabel} açılırken yerel köprü servisine ulaşılamadı.`);
      } finally {
        setOpeningShare(null);
      }
    },
    [profile.host, showToast]
  );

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

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      clearResizeTimers();
    };
  }, [clearResizeTimers]);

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

  const clipboard = useRdpClipboard({
    sessionRef,
    isConnectedRef,
    sendCtrlVKeys,
    showToast,
  });

  const disconnect = useCallback(() => {
    clearResizeTimers();
    clipboard.reset();
    isConnectedRef.current = false;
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
  }, [clearResizeTimers, clipboard.reset]);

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

      // Tüm çift yönlü CLIPRDR pano ve dosya/klasör aktarım callback'lerini bağla
      clipboard.attachToBuilder(builder);
      builder.extension(new Extension('enable_credssp', true));

      const session = await builder.connect();
      sessionRef.current = session;
      stateRef.current = 'connected';
      isConnectedRef.current = true;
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
            isConnectedRef.current = false;
            setState('disconnected');
            setStatusMessage(reason ? `Oturum kapandı: ${reason}` : 'RDP oturumu kapandı.');
          }
        })
        .catch((runErr) => {
          if (sessionRef.current === session) {
            sessionRef.current = null;
            isConnectedRef.current = false;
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
  }, [clipboard.attachToBuilder, disconnect, onMarkConnected, profile, readActiveSessionSize]);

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
    window.addEventListener('paste', clipboard.handleNativePaste);
    return () => window.removeEventListener('paste', clipboard.handleNativePaste);
  }, [isActiveTab, state, clipboard.handleNativePaste]);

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
      clipboard.scheduleCtrlVFallback();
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
      await clipboard.pushText(text, true);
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
      void clipboard.sendFiles(droppedFiles, false);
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
            void clipboard.sendFiles(e.target.files, false);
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

              <button
                type="button"
                onClick={() => setDownloadModalOpen(true)}
                title="Uzak sunucudan dosya veya klasör kopyala / indir"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  clipboard.remoteFileCount > 0
                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/70'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {clipboard.isPullingRemote ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {clipboard.remoteFileCount > 0
                    ? `Dosya İndir (${clipboard.remoteFileCount})`
                    : 'Dosya İndir'}
                </span>
              </button>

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

      {/* Dosya / Klasör İndir Penceresi */}
      {downloadModalOpen && state === 'connected' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setDownloadModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Download className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Dosya / Klasör İndir · {profile.host}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDownloadModalOpen(false)}
                aria-label="Kapat"
                className="p-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs">
              {/* Bölüm 1: Uzak Panodan Al */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Uzak Panodaki Dosya / Klasörler
                  </span>
                  {clipboard.remoteFileCount > 0 && (
                    <span className="font-mono tabular-nums text-[11px] text-emerald-700 dark:text-emerald-300">
                      {clipboard.remoteFileCount} öğe · {formatBytesTr(clipboard.remoteTotalBytes)}
                    </span>
                  )}
                </div>

                {clipboard.remoteFiles.length > 0 ? (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    {clipboard.remoteFiles.map((item) => (
                      <div
                        key={`${item.index}-${item.path}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {item.isDirectory ? (
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          )}
                          <span className="truncate text-slate-800 dark:text-slate-100">
                            {item.path}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                          {item.isDirectory ? 'Klasör' : formatBytesTr(item.size)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    Henüz uzak panoda dosya veya klasör algılanmadı. Uzak masaüstünde istediğiniz
                    dosya veya klasöre <strong className="text-slate-800 dark:text-slate-200">Sağ Tık → Kopyala</strong>{' '}
                    (veya <strong className="text-slate-800 dark:text-slate-200">Ctrl+C</strong>) yapıp tekrar bu pencereye dönün.
                  </p>
                )}

                {clipboard.remoteLastError && (
                  <div className="px-2.5 py-2 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200">
                    {clipboard.remoteLastError}
                  </div>
                )}

                {clipboard.remoteStageReady && (
                  <div className="px-2.5 py-2 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200">
                    Yerel panoya kopyalandı. Şimdi kendi bilgisayarınızda istediğiniz klasöre gidip{' '}
                    <strong>Ctrl+V</strong> yapabilirsiniz.
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={clipboard.isPullingRemote || clipboard.remoteFileCount === 0}
                    onClick={() => void clipboard.copyRemoteToLocalClipboard()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {clipboard.isPullingRemote ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ClipboardCopy className="w-3.5 h-3.5" />
                    )}
                    <span>Yerel Panoya Kopyala (Ctrl+V)</span>
                  </button>

                  <button
                    type="button"
                    disabled={clipboard.isPullingRemote || clipboard.remoteFileCount === 0}
                    onClick={() => void clipboard.downloadRemoteFiles()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {clipboard.remoteFileCount > 1 ? 'ZIP Olarak İndir' : 'Bilgisayara İndir'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Bölüm 2: Doğrudan Windows Paylaşımından Seç (masaüstü uygulaması) */}
              {clipboard.canUseDesktopClipboard && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 space-y-2.5">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Windows Paylaşımında Dosya / Klasör Seç
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                    Uzak sunucuda ağ paylaşımı açıksa klasörü doğrudan Windows Gezgini&apos;nde açıp
                    istediğiniz dosya veya klasörü seçerek yerel bilgisayarınıza{' '}
                    <strong className="text-slate-800 dark:text-slate-200">Ctrl+C / Ctrl+V</strong> ile alabilirsiniz.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {(['C$', 'Users', 'D$', ''] as const).map((shareKey) => {
                      const label = shareKey ? `\\\\${profile.host}\\${shareKey}` : `\\\\${profile.host}`;
                      const stateKey = shareKey || 'root';
                      return (
                        <button
                          key={stateKey}
                          type="button"
                          disabled={openingShare !== null}
                          onClick={() => void handleOpenRemoteShare(shareKey)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-60"
                        >
                          {openingShare === stateKey ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                          )}
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
