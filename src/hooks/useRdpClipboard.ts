import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Extension,
  type ClipboardData,
  type Session,
  type SessionBuilder,
} from 'ironrdp-wasm';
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
  parseClipDataId,
  REMOTE_CLIPBOARD_CHUNK_BYTES,
  sanitizeRelativeTransferPath,
  sanitizeTransferFileName,
  triggerBrowserDownload,
  uint8ArrayToBase64,
} from '../utils/rdpClipboard';

export type ClipboardToastKind = 'info' | 'ok' | 'warn';

export interface RemoteClipboardFileEntry {
  index: number;
  name: string;
  path: string;
  size: number;
  lastModified: number;
  isDirectory: boolean;
}

interface StagedLocalFile {
  name: string;
  size: number;
  lastModified: number;
  bytes: Uint8Array;
}

interface DownloadedRemoteEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  lastModified: number;
  bytes?: Uint8Array;
}

interface PendingRemoteChunk {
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

interface UseRdpClipboardOptions {
  sessionRef: React.MutableRefObject<Session | null>;
  isConnectedRef: React.MutableRefObject<boolean>;
  sendCtrlVKeys: () => void;
  showToast: (kind: ClipboardToastKind, text: string, duration?: number) => void;
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Tek sorumluluklu çift yönlü RDP CLIPRDR pano ve dosya/klasör aktarım modülü.
 * - Yerel → Uzak: Dosya Gönder, sürükle-bırak, ayrıca Ctrl+C / Ctrl+V (WebView2 CF_HDROP için masaüstü pano okuyuculu)
 * - Uzak → Yerel: metin + dosya/klasör (otomatik veya Dosya İndir penceresinden yerel Windows panosuna CF_HDROP / ZIP indirme)
 */
export function useRdpClipboard({
  sessionRef,
  isConnectedRef,
  sendCtrlVKeys,
  showToast,
}: UseRdpClipboardOptions) {
  const sendCtrlVRef = useRef(sendCtrlVKeys);
  const showToastRef = useRef(showToast);
  sendCtrlVRef.current = sendCtrlVKeys;
  showToastRef.current = showToast;

  // Sunucu masaüstü pano yeteneği (/api/rdp-clipboard/capabilities)
  const canStageRef = useRef<boolean | null>(null);
  const capabilitiesPromiseRef = useRef<Promise<boolean> | null>(null);
  const [canUseDesktopClipboard, setCanUseDesktopClipboard] = useState(false);

  // Yerel → Uzak durum
  const stagedLocalFilesRef = useRef<StagedLocalFile[]>([]);
  const lastLocalTextRef = useRef<string>('');
  const pendingAutoPasteRef = useRef<boolean>(false);
  const formatListAckRef = useRef<'ok' | 'rejected' | null>(null);
  const localFileRequestSeenRef = useRef<boolean>(false);
  const autoPasteTimerRef = useRef<number | null>(null);
  const localVerifyTimerRef = useRef<number | null>(null);
  const ctrlVFallbackTimerRef = useRef<number | null>(null);
  const readingLocalClipboardRef = useRef<boolean>(false);
  const lastDoneToastRef = useRef<{ name: string; at: number }>({ name: '', at: 0 });

  // Uzak → Yerel durum
  const remoteFilesRef = useRef<RemoteClipboardFileEntry[]>([]);
  const remoteVersionRef = useRef<number>(0);
  const remoteFilesAnnouncedAtRef = useRef<number>(0);
  const lastRemoteTextRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const activeLockIdRef = useRef<number | null>(null);
  const nextStreamIdRef = useRef<number>(1);
  const pendingChunksRef = useRef<Map<number, PendingRemoteChunk>>(new Map());
  const cachedRemoteRef = useRef<{ version: number; entries: DownloadedRemoteEntry[] } | null>(null);
  const remotePullTimerRef = useRef<number | null>(null);
  const isPullingRef = useRef<boolean>(false);

  // UI durumları
  const [remoteFiles, setRemoteFiles] = useState<RemoteClipboardFileEntry[]>([]);
  const [remoteStageReady, setRemoteStageReady] = useState(false);
  const [isPullingRemote, setIsPullingRemote] = useState(false);
  const [remoteLastError, setRemoteLastError] = useState<string | null>(null);

  const ensureCapabilities = useCallback((): Promise<boolean> => {
    if (canStageRef.current !== null) {
      return Promise.resolve(canStageRef.current);
    }
    if (!capabilitiesPromiseRef.current) {
      capabilitiesPromiseRef.current = fetch('/api/rdp-clipboard/capabilities')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { canStageLocalClipboard?: boolean } | null) => {
          const ok = Boolean(data?.canStageLocalClipboard);
          canStageRef.current = ok;
          setCanUseDesktopClipboard(ok);
          return ok;
        })
        .catch(() => {
          canStageRef.current = false;
          setCanUseDesktopClipboard(false);
          return false;
        });
    }
    return capabilitiesPromiseRef.current;
  }, []);

  const clearLocalTimers = useCallback(() => {
    if (autoPasteTimerRef.current !== null) {
      window.clearTimeout(autoPasteTimerRef.current);
      autoPasteTimerRef.current = null;
    }
    if (localVerifyTimerRef.current !== null) {
      window.clearTimeout(localVerifyTimerRef.current);
      localVerifyTimerRef.current = null;
    }
    if (ctrlVFallbackTimerRef.current !== null) {
      window.clearTimeout(ctrlVFallbackTimerRef.current);
      ctrlVFallbackTimerRef.current = null;
    }
    pendingAutoPasteRef.current = false;
  }, []);

  const clearPendingChunks = useCallback((reason: string) => {
    if (remotePullTimerRef.current !== null) {
      window.clearTimeout(remotePullTimerRef.current);
      remotePullTimerRef.current = null;
    }
    const map = pendingChunksRef.current;
    map.forEach((entry) => {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    });
    map.clear();
  }, []);

  const reset = useCallback(() => {
    clearLocalTimers();
    clearPendingChunks('RDP oturumu kapandı.');
    stagedLocalFilesRef.current = [];
    lastLocalTextRef.current = '';
    formatListAckRef.current = null;
    localFileRequestSeenRef.current = false;
    readingLocalClipboardRef.current = false;
    remoteFilesRef.current = [];
    remoteVersionRef.current += 1;
    remoteFilesAnnouncedAtRef.current = 0;
    lastRemoteTextRef.current = { text: '', at: 0 };
    activeLockIdRef.current = null;
    cachedRemoteRef.current = null;
    isPullingRef.current = false;
    setRemoteFiles([]);
    setRemoteStageReady(false);
    setIsPullingRemote(false);
    setRemoteLastError(null);
  }, [clearLocalTimers, clearPendingChunks]);

  useEffect(() => {
    void ensureCapabilities();
    return () => {
      clearLocalTimers();
      clearPendingChunks('RDP sekmesi kapatıldı.');
    };
  }, [clearLocalTimers, clearPendingChunks, ensureCapabilities]);

  const flushAutoPaste = useCallback(() => {
    if (autoPasteTimerRef.current !== null) {
      window.clearTimeout(autoPasteTimerRef.current);
      autoPasteTimerRef.current = null;
    }
    if (!pendingAutoPasteRef.current) return;
    pendingAutoPasteRef.current = false;
    sendCtrlVRef.current();
  }, []);

  // --- YEREL → UZAK: Metin Gönder ---
  const pushText = useCallback(async (text: string, announce = false): Promise<boolean> => {
    const session = sessionRef.current;
    if (!session || !isConnectedRef.current || !text) return false;
    try {
      stagedLocalFilesRef.current = [];
      clearLocalTimers();
      await session.onClipboardPaste(buildTextClipboardData(text));
      lastLocalTextRef.current = text;
      if (announce) {
        showToastRef.current('ok', 'Pano metni uzak masaüstüne aktarıldı. Uzakta Ctrl+V ile yapıştırabilirsiniz.');
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (announce) {
        showToastRef.current(
          'warn',
          msg ? `Pano metni gönderilemedi: ${msg}` : 'Pano metni uzak masaüstüne aktarılamadı.'
        );
      }
      return false;
    }
  }, [clearLocalTimers, isConnectedRef, sessionRef]);

  // --- YEREL → UZAK: Hazırlanmış dosyaları initiate_file_copy ile uzak panoya gönder ---
  const sendPreparedFiles = useCallback(
    (prepared: StagedLocalFile[], autoPaste = false) => {
      const session = sessionRef.current;
      if (!session || !isConnectedRef.current) {
        showToastRef.current('warn', 'Dosya göndermek için önce RDP bağlantısı kurun.');
        return;
      }
      if (prepared.length === 0) return;

      clearLocalTimers();
      stagedLocalFilesRef.current = prepared;
      localFileRequestSeenRef.current = false;
      formatListAckRef.current = null;

      // IronRDP initiate_file_copy yalnızca göreli metadata kabul eder (mutlak yol gönderilmez)
      const descriptors = prepared.map((f) => ({
        name: f.name,
        size: f.size,
        lastModified: f.lastModified,
        isDirectory: false,
      }));

      try {
        const res = session.invokeExtension(new Extension('initiate_file_copy', descriptors));
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          (res as Promise<unknown>).catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            showToastRef.current('warn', `Dosya panoya gönderilemedi: ${msg}`, 5500);
          });
        }
      } catch (err) {
        stagedLocalFilesRef.current = [];
        const msg = err instanceof Error ? err.message : String(err);
        showToastRef.current('warn', `Dosya panoya gönderilemedi: ${msg}`, 5500);
        return;
      }

      const totalSize = prepared.reduce((sum, f) => sum + f.size, 0);
      if (autoPaste) {
        pendingAutoPasteRef.current = true;
        autoPasteTimerRef.current = window.setTimeout(() => {
          flushAutoPaste();
        }, 450);
        localVerifyTimerRef.current = window.setTimeout(() => {
          localVerifyTimerRef.current = null;
          if (localFileRequestSeenRef.current || stagedLocalFilesRef.current.length === 0) return;
          if (formatListAckRef.current === 'rejected') {
            showToastRef.current(
              'warn',
              'Uzak sunucu dosya pano bildirimini reddetti (RDP pano ilkesini kontrol edin).',
              5500
            );
          } else {
            showToastRef.current(
              'info',
              `${prepared.length} dosya uzak panoda hazır. Hedef klasörün içine tıklayıp tekrar Ctrl+V deneyin.`,
              5000
            );
          }
        }, 2500);
        showToastRef.current(
          'info',
          `${prepared.length} dosya (${formatBytesTr(totalSize)}) uzak panoya gönderiliyor...`,
          2800
        );
      } else {
        showToastRef.current(
          'ok',
          `${prepared.length} dosya (${formatBytesTr(totalSize)}) uzak panoya alındı. Hedef klasöre tıklayıp Ctrl+V yapın.`,
          4500
        );
      }
    },
    [clearLocalTimers, flushAutoPaste, isConnectedRef, sessionRef]
  );

  // --- YEREL → UZAK: FileList/File[] gönder ---
  const sendFiles = useCallback(
    async (files: FileList | File[], autoPaste = false) => {
      const session = sessionRef.current;
      if (!session || !isConnectedRef.current) {
        showToastRef.current('warn', 'Dosya göndermek için önce RDP bağlantısı kurun.');
        return;
      }

      const list = Array.from(files);
      if (list.length === 0) return;

      const prepared: StagedLocalFile[] = [];
      for (const file of list) {
        if (file.size > MAX_TRANSFER_FILE_BYTES) {
          showToastRef.current('warn', `${file.name} 25 MB sınırını aşıyor ve atlandı.`);
          continue;
        }
        try {
          const buf = await file.arrayBuffer();
          prepared.push({
            name: sanitizeTransferFileName(file.name),
            size: Math.max(0, Math.trunc(file.size)),
            lastModified: Math.trunc(file.lastModified || Date.now()),
            bytes: new Uint8Array(buf),
          });
        } catch {
          showToastRef.current('warn', `${file.name} okunamadı.`);
        }
      }

      if (prepared.length > 0) {
        sendPreparedFiles(prepared, autoPaste);
      }
    },
    [isConnectedRef, sendPreparedFiles, sessionRef]
  );

  // --- YEREL → UZAK: WebView2 CF_HDROP gizlediğinde masaüstü Windows panosundan (GetFileDropList) oku ---
  const trySendLocalDesktopClipboardFiles = useCallback(
    async (autoPaste = true): Promise<boolean> => {
      if (readingLocalClipboardRef.current) return false;
      const canUse = await ensureCapabilities();
      if (!canUse) return false;

      readingLocalClipboardRef.current = true;
      try {
        const res = await fetch('/api/rdp-clipboard/local-files');
        if (res.status === 501) {
          canStageRef.current = false;
          setCanUseDesktopClipboard(false);
          return false;
        }
        if (!res.ok) return false;
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          files?: Array<{ name: string; size: number; lastModified: number; base64: string }>;
          skippedDirectories?: number;
        } | null;

        if (!data?.ok) return false;
        const rawFiles = Array.isArray(data.files) ? data.files : [];
        if (rawFiles.length === 0) {
          if ((data.skippedDirectories ?? 0) > 0) {
            showToastRef.current(
              'info',
              'Yerel panoda klasör var. Doğrudan dosya kopyalayın veya ZIP yapıp Dosya Gönder ile aktarın.',
              5000
            );
            return true;
          }
          return false;
        }

        const prepared: StagedLocalFile[] = rawFiles.map((f) => {
          const bytes = base64ToUint8Array(f.base64);
          return {
            name: sanitizeTransferFileName(f.name),
            size: bytes.byteLength,
            lastModified: Math.trunc(f.lastModified || Date.now()),
            bytes,
          };
        });

        sendPreparedFiles(prepared, autoPaste);
        if ((data.skippedDirectories ?? 0) > 0) {
          showToastRef.current(
            'info',
            `${prepared.length} dosya gönderiliyor; seçili klasörler atlandı (ZIP olarak gönderebilirsiniz).`,
            4500
          );
        }
        return true;
      } catch {
        return false;
      } finally {
        readingLocalClipboardRef.current = false;
      }
    },
    [ensureCapabilities, sendPreparedFiles]
  );

  // --- UZAK → YEREL: Dosya parçası iste (request_file_contents) ---
  const requestRemoteChunk = useCallback(
    (
      activeSession: Session,
      fileIndex: number,
      flags: number,
      position: number,
      size: number,
      clipDataId: number | null
    ): Promise<Uint8Array> => {
      const streamId = nextStreamIdRef.current;
      nextStreamIdRef.current = streamId >= 0x7fffffff ? 1 : streamId + 1;

      return new Promise<Uint8Array>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingChunksRef.current.delete(streamId);
          reject(new Error('Uzak sunucu dosya içeriği isteğine zamanında yanıt vermedi.'));
        }, 15000);

        pendingChunksRef.current.set(streamId, { resolve, reject, timer });

        window.setTimeout(() => {
          if (sessionRef.current !== activeSession || !isConnectedRef.current) {
            const pending = pendingChunksRef.current.get(streamId);
            if (pending) {
              pendingChunksRef.current.delete(streamId);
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
            if (clipDataId !== null && Number.isFinite(clipDataId) && clipDataId >= 0) {
              payload.clip_data_id = Math.trunc(clipDataId);
            }
            const res = activeSession.invokeExtension(new Extension('request_file_contents', payload));
            if (res && typeof (res as Promise<unknown>).catch === 'function') {
              (res as Promise<unknown>).catch((err: unknown) => {
                const pending = pendingChunksRef.current.get(streamId);
                if (pending) {
                  pendingChunksRef.current.delete(streamId);
                  window.clearTimeout(pending.timer);
                  pending.reject(err instanceof Error ? err : new Error(String(err)));
                }
              });
            }
          } catch (err) {
            const pending = pendingChunksRef.current.get(streamId);
            if (pending) {
              pendingChunksRef.current.delete(streamId);
              window.clearTimeout(pending.timer);
              pending.reject(err instanceof Error ? err : new Error(String(err)));
            }
          }
        }, 0);
      });
    },
    [isConnectedRef, sessionRef]
  );

  // Eski/geçersiz kilit kimliği nedeniyle reddedilirse clip_data_id olmadan bir kez daha dene
  const requestRemoteChunkSafe = useCallback(
    async (
      activeSession: Session,
      fileIndex: number,
      flags: number,
      position: number,
      size: number
    ): Promise<Uint8Array> => {
      const lockId = activeLockIdRef.current;
      try {
        return await requestRemoteChunk(activeSession, fileIndex, flags, position, size, lockId);
      } catch (firstErr) {
        if (lockId !== null) {
          activeLockIdRef.current = null;
          return requestRemoteChunk(activeSession, fileIndex, flags, position, size, null);
        }
        throw firstErr;
      }
    },
    [requestRemoteChunk]
  );

  const downloadEntries = useCallback((entries: DownloadedRemoteEntry[]) => {
    const filesOnly = entries.filter((e) => !e.isDirectory);
    if (entries.length === 1 && filesOnly.length === 1) {
      const single = filesOnly[0];
      triggerBrowserDownload(single.bytes ?? new Uint8Array(0), single.name || 'dosya');
      showToastRef.current('ok', `${single.name} bilgisayarınıza indirildi.`);
      return;
    }

    const roots = new Set(entries.map((e) => e.path.split('/')[0]).filter(Boolean));
    const zipBase =
      roots.size === 1
        ? sanitizeTransferFileName(Array.from(roots)[0])
        : 'fremote-uzak-dosyalar';
    const zipBytes = buildStoredZip(
      entries.map((e) => ({
        path: e.path,
        isDirectory: e.isDirectory,
        bytes: e.bytes,
        lastModified: e.lastModified,
      }))
    );
    triggerBrowserDownload(zipBytes, `${zipBase}.zip`, 'application/zip');
    showToastRef.current('ok', `${entries.length} öğe (${zipBase}.zip) bilgisayarınıza indirildi.`);
  }, []);

  // --- UZAK → YEREL: Uzak panodaki tüm dosya/klasörleri çek ve yerel Windows panosuna (veya indir/ZIP) aktar ---
  const pullRemoteFiles = useCallback(
    async (mode: 'clipboard' | 'download' = 'clipboard'): Promise<boolean> => {
      const activeSession = sessionRef.current;
      const entries = remoteFilesRef.current;
      if (!activeSession || !isConnectedRef.current) {
        showToastRef.current('warn', 'Önce RDP bağlantısı kurun.');
        return false;
      }
      if (entries.length === 0) {
        setRemoteLastError('Uzak panoda henüz kopyalanmış dosya veya klasör algılanmadı.');
        return false;
      }

      setRemoteLastError(null);
      const version = remoteVersionRef.current;
      const cached = cachedRemoteRef.current;
      let downloaded: DownloadedRemoteEntry[] = [];
      let totalBytes = 0;

      if (cached && cached.version === version) {
        downloaded = cached.entries;
        totalBytes = downloaded.reduce((sum, item) => sum + (item.bytes?.byteLength ?? 0), 0);
      } else {
        const knownTotal = entries.reduce((sum, item) => sum + (item.isDirectory ? 0 : item.size), 0);
        if (knownTotal > MAX_REMOTE_STAGE_TOTAL_BYTES) {
          const errMsg = `Uzak panoda ${formatBytesTr(knownTotal)} veri var (sınır: ${formatBytesTr(MAX_REMOTE_STAGE_TOTAL_BYTES)}).`;
          setRemoteLastError(errMsg);
          showToastRef.current('warn', errMsg, 5500);
          return false;
        }

        isPullingRef.current = true;
        setIsPullingRemote(true);

        try {
          for (const entry of entries) {
            if (remoteVersionRef.current !== version || sessionRef.current !== activeSession) {
              return false;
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
              const sizeBuf = await requestRemoteChunkSafe(
                activeSession,
                entry.index,
                FILECONTENTS_SIZE,
                0,
                8
              );
              const decoded = decodeFileSizeUint64LE(sizeBuf);
              if (decoded !== null) fileSize = decoded;
            } catch (sizeErr) {
              if (entry.size <= 0) throw sizeErr;
            }

            if (totalBytes + fileSize > MAX_REMOTE_STAGE_TOTAL_BYTES) {
              throw new Error(
                `Uzak dosya toplam boyutu ${formatBytesTr(MAX_REMOTE_STAGE_TOTAL_BYTES)} sınırını aşıyor.`
              );
            }

            const fileBytes = new Uint8Array(fileSize);
            let offset = 0;
            while (offset < fileSize) {
              if (remoteVersionRef.current !== version || sessionRef.current !== activeSession) {
                return false;
              }
              const askLen = Math.min(REMOTE_CLIPBOARD_CHUNK_BYTES, fileSize - offset);
              const chunk = await requestRemoteChunkSafe(
                activeSession,
                entry.index,
                FILECONTENTS_RANGE,
                offset,
                askLen
              );
              if (chunk.byteLength === 0) break;
              const copyLen = Math.min(chunk.byteLength, fileSize - offset);
              fileBytes.set(chunk.subarray(0, copyLen), offset);
              offset += copyLen;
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

          if (remoteVersionRef.current !== version) return false;
          cachedRemoteRef.current = { version, entries: downloaded };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Uzak dosya alınamadı.';
          setRemoteLastError(msg);
          showToastRef.current('warn', `Uzak panodan dosya alınamadı: ${msg}`, 6000);
          return false;
        } finally {
          if (remoteVersionRef.current === version) {
            isPullingRef.current = false;
            setIsPullingRemote(false);
          }
        }
      }

      if (mode === 'download') {
        downloadEntries(downloaded);
        return true;
      }

      const canStage = await ensureCapabilities();
      if (!canStage) {
        downloadEntries(downloaded);
        return true;
      }

      isPullingRef.current = true;
      setIsPullingRemote(true);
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
          message?: string;
        } | null;

        if (res.status === 501 || data?.fallback === 'download') {
          canStageRef.current = false;
          setCanUseDesktopClipboard(false);
          downloadEntries(downloaded);
          return true;
        }
        if (!res.ok || !data?.ok) {
          const msg = data?.message || 'Dosyalar yerel panoya yazılamadı. ‘Bilgisayara İndir / ZIP’ düğmesini kullanın.';
          setRemoteLastError(msg);
          showToastRef.current('warn', msg, 6000);
          return false;
        }

        setRemoteStageReady(true);
        const topLabel =
          (data.rootCount ?? 1) === 1
            ? downloaded[0].path.split('/')[0]
            : `${data.rootCount ?? downloaded.length} öğe`;
        showToastRef.current(
          'ok',
          `${topLabel} (${formatBytesTr(totalBytes)}) yerel panoya kopyalandı! Kendi bilgisayarınızda Ctrl+V yapabilirsiniz.`,
          5500
        );
        return true;
      } catch {
        const msg = 'Yerel pano servisine ulaşılamadı. ‘Bilgisayara İndir / ZIP’ düğmesini kullanabilirsiniz.';
        setRemoteLastError(msg);
        showToastRef.current('warn', msg, 5500);
        return false;
      } finally {
        isPullingRef.current = false;
        setIsPullingRemote(false);
      }
    },
    [downloadEntries, ensureCapabilities, isConnectedRef, requestRemoteChunkSafe, sessionRef]
  );

  // --- Tüm IronRDP CLIPRDR geri çağrılarını tek noktadan bağla ---
  const attachToBuilder = useCallback(
    (builder: SessionBuilder) => {
      // 1) Uzak masaüstünde kopyalanan düz metin → yerel pano
      builder.remoteClipboardChangedCallback((data: ClipboardData) => {
        const text = extractTextFromClipboardData(data);
        if (text === null || text.length === 0) return;

        // Dosya kopyalamasının hemen ardından gelen metin bildirimini yok say
        if (remoteFilesRef.current.length > 0 && Date.now() - remoteFilesAnnouncedAtRef.current < 1500) {
          return;
        }

        const now = Date.now();
        if (lastRemoteTextRef.current.text === text && now - lastRemoteTextRef.current.at < 500) {
          return;
        }
        lastRemoteTextRef.current = { text, at: now };
        lastLocalTextRef.current = text;

        remoteFilesRef.current = [];
        cachedRemoteRef.current = null;
        setRemoteFiles([]);
        setRemoteStageReady(false);
        setRemoteLastError(null);

        void (async () => {
          const canUseDesktopClip = await ensureCapabilities();
          if (canUseDesktopClip) {
            try {
              const res = await fetch('/api/rdp-clipboard/text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text }),
              });
              if (res.ok) {
                showToastRef.current('ok', 'Uzak metin yerel panonuza alındı.');
                return;
              }
              if (res.status === 501) {
                canStageRef.current = false;
                setCanUseDesktopClipboard(false);
              }
            } catch {
              // tarayıcı panosu yedeğine düş
            }
          }

          if (navigator.clipboard?.writeText) {
            try {
              await navigator.clipboard.writeText(text);
              showToastRef.current('ok', 'Uzak metin yerel panonuza alındı.');
              return;
            } catch {
              // execCommand yedeğine düş
            }
          }

          if (copyTextWithExecCommandFallback(text)) {
            showToastRef.current('ok', 'Uzak metin yerel panonuza alındı.');
            return;
          }

          showToastRef.current(
            'warn',
            'Uzak metin alındı ancak yerel panoya yazılamadı. Pencerenin odakta olduğundan emin olun.',
            5000
          );
        })();
      });

      // 2) Uzak oturum metin panosu yenileme istediğinde (aktif dosya transferi yoksa)
      builder.forceClipboardUpdateCallback(() => {
        if (stagedLocalFilesRef.current.length > 0 || isPullingRef.current) return;
        if (!navigator.clipboard?.readText) return;
        navigator.clipboard
          .readText()
          .then((text) => {
            if (stagedLocalFilesRef.current.length > 0 || isPullingRef.current) return;
            if (text && text !== lastLocalTextRef.current) {
              void pushText(text, false);
            }
          })
          .catch(() => {
            // yok say
          });
      });

      // 3) Uzak masaüstünde kopyalanan dosya/klasör listesi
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
                index: idx, // Rust remote_file_list ile birebir aynı indeks korunur
                name: safeName,
                path: safeRelPath,
                size: Math.max(0, Math.trunc(Number(f?.size ?? 0))),
                lastModified: Math.trunc(Number(f?.lastModified ?? Date.now())),
                isDirectory: Boolean(f?.isDirectory),
              };
            });

            clearPendingChunks('Yeni uzak pano kopyalaması geldi.');
            // Her yeni uzak dosya listesinde kilit kimliğini tazele (eski kilit kalmasın)
            activeLockIdRef.current = parseClipDataId(clipDataId);
            remoteVersionRef.current += 1;
            remoteFilesAnnouncedAtRef.current = Date.now();
            remoteFilesRef.current = normalized;
            cachedRemoteRef.current = null;
            stagedLocalFilesRef.current = [];
            setRemoteFiles(normalized);
            setRemoteStageReady(false);
            setRemoteLastError(null);

            const roots = new Set(normalized.map((item) => item.path.split('/')[0]).filter(Boolean));
            const label =
              roots.size === 1
                ? Array.from(roots)[0]
                : `${roots.size || normalized.length} öğe`;

            void ensureCapabilities().then((canStage) => {
              if (remoteFilesRef.current !== normalized) return;
              if (canStage) {
                showToastRef.current('info', `${label} uzak panoda algılandı, yerel panoya alınıyor...`, 2200);
                remotePullTimerRef.current = window.setTimeout(() => {
                  remotePullTimerRef.current = null;
                  void pullRemoteFiles('clipboard');
                }, 150);
              } else {
                showToastRef.current(
                  'info',
                  `${label} uzak panoda hazır. ‘Dosya İndir’ düğmesinden alabilirsiniz.`,
                  5500
                );
              }
            });
          }
        )
      );

      // 4) Uzak Windows Explorer yapıştırma istediğinde dosya boyut/içerik gönderimi
      builder.extension(
        new Extension('file_contents_request_callback', (req: RemoteFileContentsRequest) => {
          const activeSession = sessionRef.current;
          if (!activeSession || !req) return;

          localFileRequestSeenRef.current = true;
          if (localVerifyTimerRef.current !== null) {
            window.clearTimeout(localVerifyTimerRef.current);
            localVerifyTimerRef.current = null;
          }

          const streamId = Number(req.streamId ?? req.stream_id);
          const fileIndex = Number(req.index ?? req.fileIndex ?? req.file_index);
          const flags = Number(req.flags);
          const staged = stagedLocalFilesRef.current[fileIndex];

          const respond = (
            isError: boolean,
            data: Uint8Array,
            doneName?: string,
            doneSize?: number
          ) => {
            window.setTimeout(() => {
              if (sessionRef.current !== activeSession || !isConnectedRef.current) return;
              try {
                const res = activeSession.invokeExtension(
                  new Extension('submit_file_contents', {
                    stream_id: streamId,
                    is_error: isError,
                    data,
                  })
                );
                if (res && typeof (res as Promise<unknown>).catch === 'function') {
                  (res as Promise<unknown>).catch((err: unknown) => {
                    showToastRef.current(
                      'warn',
                      `Dosya verisi gönderilemedi: ${err instanceof Error ? err.message : String(err)}`,
                      5000
                    );
                  });
                }
                if (doneName !== undefined && doneSize !== undefined) {
                  const now = Date.now();
                  if (
                    lastDoneToastRef.current.name !== doneName ||
                    now - lastDoneToastRef.current.at > 1500
                  ) {
                    lastDoneToastRef.current = { name: doneName, at: now };
                    showToastRef.current(
                      'ok',
                      `${doneName} (${formatBytesTr(doneSize)}) uzak klasöre aktarıldı.`
                    );
                  }
                }
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                showToastRef.current('warn', `Dosya aktarımı hatası: ${msg}`, 5000);
              }
            }, 0);
          };

          if (!staged) {
            respond(true, new Uint8Array(0));
            return;
          }

          if ((flags & FILECONTENTS_SIZE) !== 0) {
            respond(false, encodeFileSizeUint64LE(staged.size));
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
            respond(false, chunk, isDone ? staged.name : undefined, isDone ? staged.size : undefined);
            return;
          }

          respond(true, new Uint8Array(0));
        })
      );

      // 5) FormatListResponse: Windows rdpclip.exe kaydı hazır olduğunda bekleyen Ctrl+V tuşunu gönder
      builder.extension(
        new Extension('format_list_response_callback', (accepted: unknown) => {
          const isRejected = accepted === false || accepted === 'fail';
          formatListAckRef.current = isRejected ? 'rejected' : 'ok';
          if (isRejected) {
            clearLocalTimers();
            showToastRef.current(
              'warn',
              'Uzak Windows sunucusu dosya pano bildirimini reddetti (RDP pano ilkesini kontrol edin).'
            );
            return;
          }
          if (pendingAutoPasteRef.current) {
            if (autoPasteTimerRef.current !== null) {
              window.clearTimeout(autoPasteTimerRef.current);
            }
            autoPasteTimerRef.current = window.setTimeout(() => {
              flushAutoPaste();
            }, 140);
          }
        })
      );

      // 6) Uzak sunucudan istenen dosya parçalarını eşleştir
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
            const pending = pendingChunksRef.current.get(sid);
            if (!pending) return;
            pendingChunksRef.current.delete(sid);
            window.clearTimeout(pending.timer);
            if (resp?.isError || resp?.is_error) {
              pending.reject(new Error('Uzak sunucu dosya içeriğini göndermeyi reddetti.'));
              return;
            }
            pending.resolve(normalizeToUint8Array(resp?.data));
          }
        )
      );

      // 7) Uzak pano kilit kimliğini takip et
      builder.extension(
        new Extension('lock_callback', (arg: unknown) => {
          const id = parseClipDataId(arg);
          if (id !== null) activeLockIdRef.current = id;
        })
      );
      builder.extension(
        new Extension('unlock_callback', () => {
          activeLockIdRef.current = null;
        })
      );
      builder.extension(
        new Extension('locks_expired_callback', () => {
          activeLockIdRef.current = null;
        })
      );
    },
    [
      clearLocalTimers,
      clearPendingChunks,
      ensureCapabilities,
      flushAutoPaste,
      isConnectedRef,
      pullRemoteFiles,
      pushText,
      sessionRef,
    ]
  );

  // Yerel Ctrl+V basıldığında paste olayı hiç tetiklenmezse (WebView2 CF_HDROP),
  // önce Windows panosundaki dosyaları oku, yoksa uzak oturuma Ctrl+V gönder.
  const scheduleCtrlVFallback = useCallback(() => {
    if (ctrlVFallbackTimerRef.current !== null) {
      window.clearTimeout(ctrlVFallbackTimerRef.current);
    }
    ctrlVFallbackTimerRef.current = window.setTimeout(() => {
      ctrlVFallbackTimerRef.current = null;
      void trySendLocalDesktopClipboardFiles(true).then((handled) => {
        if (!handled) {
          sendCtrlVRef.current();
        }
      });
    }, 120);
  }, [trySendLocalDesktopClipboardFiles]);

  // Yerel paste olayı: dosya varsa initiate_file_copy, yoksa masaüstü CF_HDROP oku, sonra metin
  const handleNativePaste = useCallback(
    (e: ClipboardEvent) => {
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

      if (ctrlVFallbackTimerRef.current !== null) {
        window.clearTimeout(ctrlVFallbackTimerRef.current);
        ctrlVFallbackTimerRef.current = null;
      }

      const files = extractFilesFromDataTransfer(e.clipboardData);
      if (files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void sendFiles(files, true);
        return;
      }

      const text = e.clipboardData?.getData('text/plain') || '';
      e.preventDefault();
      e.stopPropagation();

      void (async () => {
        // Dosya Gönder sonrası pano metni değişmediyse mevcut dosyayı yapıştır
        if (stagedLocalFilesRef.current.length > 0 && text && text === lastLocalTextRef.current) {
          sendCtrlVRef.current();
          return;
        }

        // WebView2 clipboardData.files boş döndüğünde yerel Windows panosundaki CF_HDROP dosyalarını oku
        const sentFromDesktopClip = await trySendLocalDesktopClipboardFiles(true);
        if (sentFromDesktopClip) return;

        if (text) {
          const ok = await pushText(text, false);
          if (ok) sendCtrlVRef.current();
          return;
        }

        sendCtrlVRef.current();
      })();
    },
    [pushText, sendFiles, trySendLocalDesktopClipboardFiles]
  );

  const remoteTotalBytes = remoteFiles.reduce((sum, item) => sum + (item.isDirectory ? 0 : item.size), 0);

  return {
    attachToBuilder,
    reset,
    pushText,
    sendFiles,
    handleNativePaste,
    scheduleCtrlVFallback,
    copyRemoteToLocalClipboard: () => pullRemoteFiles('clipboard'),
    downloadRemoteFiles: () => pullRemoteFiles('download'),
    remoteFiles,
    remoteFileCount: remoteFiles.length,
    remoteTotalBytes,
    remoteStageReady,
    remoteLastError,
    isPullingRemote,
    canUseDesktopClipboard,
  };
}
