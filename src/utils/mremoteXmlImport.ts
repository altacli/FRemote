import type { ConnectionProfile, TurkishKeyboardLayout } from '../types/connection';
import { DEFAULT_ROOT_GROUP, expandFolderAncestors, normalizeFolderPath } from './folderTree';

export interface MRemoteFileMeta {
  confVersion: string;
  encryptionEngine: string;
  blockCipherMode: string;
  kdfIterations: number;
  fullFileEncryption: boolean;
  protectedField: string;
  isLegacyCbc: boolean;
}

export interface MRemoteParseResult {
  meta: MRemoteFileMeta;
  usedPassword: string;
  passwordVerified: boolean;
  connections: ConnectionProfile[];
  folders: string[];
  stats: {
    totalNodes: number;
    rdpCount: number;
    sshCount: number;
    ftpCount: number;
    folderCount: number;
    passwordsDecrypted: number;
    passwordsFailed: number;
    skippedUnsupported: number;
    skippedEmptyHost: number;
  };
  skippedProtocols: string[];
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Minimal pure-TS MD5 digest (RFC 1321) strictly for decrypting legacy mRemoteNG (v1.74-) CBC backups.
 */
function md5Bytes(input: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = input.length;
  const padLen = (((origLen + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(input);
  buf[origLen] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLen = origLen * 8;
  view.setUint32(padLen - 8, bitLen >>> 0, true);
  view.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j += 1) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i += 1) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

/**
 * Decrypts a single mRemoteNG AES-GCM value:
 * Base64( salt[16] || nonce[16] || ciphertext || tag[16] ), PBKDF2-HMAC-SHA1, AAD = salt
 */
async function decryptAesGcm(
  b64: string,
  password: string,
  iterations: number
): Promise<string> {
  const data = base64ToBytes(b64);
  if (data.length < 48) {
    throw new Error('Şifreli veri uzunluğu geçersiz.');
  }
  const salt = data.slice(0, 16);
  const nonce = data.slice(16, 32);
  const ciphertextAndTag = data.slice(32);

  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: Math.max(1, iterations || 1000),
      hash: 'SHA-1',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: nonce,
      additionalData: salt,
      tagLength: 128,
    },
    aesKey,
    ciphertextAndTag
  );

  return new TextDecoder('utf-8').decode(plainBuffer);
}

/**
 * Decrypts a single legacy mRemoteNG (v1.74-) AES-CBC value:
 * Base64( iv[16] || ciphertext ), Key = MD5(password)
 */
async function decryptLegacyAesCbc(b64: string, password: string): Promise<string> {
  const data = base64ToBytes(b64);
  if (data.length < 32) {
    throw new Error('Eski şifreli veri uzunluğu geçersiz.');
  }
  const iv = data.slice(0, 16);
  const ciphertext = data.slice(16);
  const keyBytes = md5Bytes(new TextEncoder().encode(password));
  const keyBuffer = keyBytes.buffer.slice(
    keyBytes.byteOffset,
    keyBytes.byteOffset + keyBytes.byteLength
  ) as ArrayBuffer;

  const aesKey = await crypto.subtle.importKey('raw', keyBuffer, { name: 'AES-CBC' }, false, [
    'decrypt',
  ]);
  const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, ciphertext);
  return new TextDecoder('utf-8').decode(plainBuffer);
}

async function decryptMRemoteString(
  b64: string,
  password: string,
  meta: MRemoteFileMeta
): Promise<string> {
  if (!b64 || !b64.trim()) return '';
  if (meta.isLegacyCbc) {
    return decryptLegacyAesCbc(b64, password);
  }
  return decryptAesGcm(b64, password, meta.kdfIterations);
}

function parseBoolAttr(val: string | null): boolean {
  return (val || '').toLowerCase() === 'true';
}

function parseXmlDocument(xmlText: string): Document {
  // Strip UTF-8 BOM if present
  const clean = xmlText.replace(/^\uFEFF/, '').trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(clean, 'text/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('XML dosyası geçerli biçimde okunamadı.');
  }
  return doc;
}

function getLocalName(el: Element): string {
  return (el.localName || el.tagName.split(':').pop() || '').toLowerCase();
}

export function inspectMRemoteXml(xmlText: string): MRemoteFileMeta {
  const doc = parseXmlDocument(xmlText);
  const root = doc.documentElement;
  const rootName = root ? getLocalName(root) : '';
  if (!root || (rootName !== 'connections' && rootName !== 'node')) {
    throw new Error(
      `Seçilen dosya geçerli bir mRemoteNG bağlantı yedeği (<Connections> / <mrng:Connections>) gibi görünmüyor (algılanan kök: <${root?.tagName || 'yok'}>).`
    );
  }

  const confVersion = root.getAttribute('ConfVersion') || '2.6';
  const encryptionEngine = (root.getAttribute('EncryptionEngine') || 'AES').toUpperCase();
  const blockCipherMode = (root.getAttribute('BlockCipherMode') || '').toUpperCase();
  const kdfIterationsRaw = Number(root.getAttribute('KdfIterations'));
  const kdfIterations =
    Number.isFinite(kdfIterationsRaw) && kdfIterationsRaw > 0 ? kdfIterationsRaw : 1000;
  const fullFileEncryption = parseBoolAttr(root.getAttribute('FullFileEncryption'));
  const protectedField = root.getAttribute('Protected') || '';

  const isLegacyCbc =
    blockCipherMode === 'CBC' || (!blockCipherMode && parseFloat(confVersion) < 2.6);

  return {
    confVersion,
    encryptionEngine,
    blockCipherMode: blockCipherMode || (isLegacyCbc ? 'CBC' : 'GCM'),
    kdfIterations,
    fullFileEncryption,
    protectedField,
    isLegacyCbc,
  };
}

function mapMRemoteResolution(
  raw: string | null
): 'fullscreen' | '1920x1080' | '1600x900' | '1366x768' | '1280x720' {
  const val = (raw || '').toLowerCase();
  if (val.includes('1920x1080')) return '1920x1080';
  if (val.includes('1600x900')) return '1600x900';
  if (val.includes('1366x768')) return '1366x768';
  if (val.includes('1280x720')) return '1280x720';
  return 'fullscreen';
}

function mapMRemoteColorDepth(raw: string | null): 32 | 24 | 16 {
  const val = (raw || '').toLowerCase();
  if (val.includes('24')) return 24;
  if (val.includes('16') || val.includes('15')) return 16;
  return 32;
}

interface InheritedAttrs {
  protocol: string;
  username: string;
  password: string;
  domain: string;
  port: number;
}

export async function parseAndDecryptMRemoteXml(
  xmlText: string,
  options: {
    password: string;
    includePasswords: boolean;
    rootFolderPrefix?: string;
    defaultKeyboardLayout?: TurkishKeyboardLayout;
  }
): Promise<MRemoteParseResult> {
  const meta = inspectMRemoteXml(xmlText);
  const effectivePassword = options.password || 'mR3m';

  if (meta.encryptionEngine !== 'AES' && meta.encryptionEngine !== 'RIJNDAEL') {
    throw new Error(
      `Bu yedek dosyası desteklenmeyen bir şifreleme motoru kullanıyor: ${meta.encryptionEngine}. Lütfen mRemoteNG ayarlarından AES-GCM olarak dışa aktarın.`
    );
  }

  let doc = parseXmlDocument(xmlText);
  let root = doc.documentElement;
  let passwordVerified = false;

  // Verify password using root Protected field when available
  if (meta.protectedField) {
    try {
      const check = await decryptMRemoteString(meta.protectedField, effectivePassword, meta);
      if (check === 'ThisIsProtected' || check === 'ThisIsNotProtected' || check.length > 0) {
        passwordVerified = true;
      }
    } catch {
      throw new Error(
        options.password
          ? 'Girilen mRemoteNG ana parolası hatalı veya dosya bozuk.'
          : 'Bu yedek özel bir ana parola ile korunuyor. Lütfen mRemoteNG ana parolasını girin.'
      );
    }
  }

  // Handle FullFileEncryption="True"
  if (meta.fullFileEncryption) {
    const encryptedXml = (root.textContent || '').trim();
    if (!encryptedXml) {
      throw new Error('Şifreli dosya içeriği boş.');
    }
    try {
      const decryptedInner = await decryptMRemoteString(encryptedXml, effectivePassword, meta);
      passwordVerified = true;
      const trimmedInner = decryptedInner.trim().replace(/^\uFEFF/, '');
      const hasRootConnections =
        /^<(mrng:)?Connections\b/i.test(trimmedInner) ||
        /^<\?xml\b/i.test(trimmedInner);
      const wrapped = hasRootConnections
        ? trimmedInner
        : `<Connections xmlns:mrng="http://mremoteng.org">${trimmedInner}</Connections>`;
      doc = parseXmlDocument(wrapped);
      root = doc.documentElement;
    } catch {
      throw new Error(
        options.password
          ? 'Dosya içeriği çözülemedi. mRemoteNG ana parolasını kontrol edin.'
          : 'Bu dosya tam dosya şifreleme ile korunuyor. Lütfen mRemoteNG ana parolasını girin.'
      );
    }
  }

  const now = new Date().toISOString();
  const connections: ConnectionProfile[] = [];
  const folderSet = new Set<string>();
  const skippedProtoSet = new Set<string>();
  const prefix = normalizeFolderPath(options.rootFolderPrefix || '');
  const defaultLayout: TurkishKeyboardLayout = options.defaultKeyboardLayout ?? 'tr-q';

  let totalNodes = 0;
  let rdpCount = 0;
  let sshCount = 0;
  let ftpCount = 0;
  let passwordsDecrypted = 0;
  let passwordsFailed = 0;
  let skippedUnsupported = 0;
  let skippedEmptyHost = 0;

  const walk = async (el: Element, currentPath: string, inherited: InheritedAttrs) => {
    const children =
      getLocalName(el) === 'node' ? [el] : Array.from(el.children);
    for (const child of children) {
      if (getLocalName(child) !== 'node') continue;
      totalNodes += 1;

      const nodeType = (child.getAttribute('Type') || 'Connection').toLowerCase();
      const rawName = (child.getAttribute('Name') || '').trim();
      const cleanName = rawName || 'Adsız';

      const useInheritProtocol = parseBoolAttr(child.getAttribute('InheritProtocol'));
      const useInheritUser = parseBoolAttr(child.getAttribute('InheritUsername'));
      const useInheritPass = parseBoolAttr(child.getAttribute('InheritPassword'));
      const useInheritDomain = parseBoolAttr(child.getAttribute('InheritDomain'));
      const useInheritPort = parseBoolAttr(child.getAttribute('InheritPort'));

      const rawProtocol = (child.getAttribute('Protocol') || '').toUpperCase();
      const resolvedProtocol = useInheritProtocol
        ? inherited.protocol
        : rawProtocol || inherited.protocol || 'RDP';

      const rawUser = child.getAttribute('Username') || '';
      const resolvedUser = useInheritUser ? inherited.username : rawUser;

      const rawDomain = child.getAttribute('Domain') || '';
      const resolvedDomain = useInheritDomain ? inherited.domain : rawDomain;

      const rawPort = Number(child.getAttribute('Port'));
      const resolvedPort = useInheritPort
        ? inherited.port
        : Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
          ? rawPort
          : resolvedProtocol.startsWith('SSH')
            ? 22
            : 3389;

      let resolvedPassword = '';
      const rawEncPass = child.getAttribute('Password') || '';
      if (useInheritPass) {
        resolvedPassword = inherited.password;
      } else if (options.includePasswords && rawEncPass) {
        try {
          resolvedPassword = await decryptMRemoteString(rawEncPass, effectivePassword, meta);
          if (resolvedPassword) {
            passwordsDecrypted += 1;
            passwordVerified = true;
          }
        } catch {
          passwordsFailed += 1;
          resolvedPassword = '';
        }
      }

      const nextInherited: InheritedAttrs = {
        protocol: resolvedProtocol,
        username: resolvedUser,
        password: resolvedPassword,
        domain: resolvedDomain,
        port: resolvedPort,
      };

      if (nodeType === 'container') {
        const segment = normalizeFolderPath(cleanName);
        const nextFolderPath = currentPath
          ? normalizeFolderPath(`${currentPath}/${segment}`)
          : segment;
        if (nextFolderPath) {
          for (const anc of expandFolderAncestors(nextFolderPath)) {
            folderSet.add(anc);
          }
        }
        // Container içindeki alt Node'ları doğrudan dolaş (root <Node> olduğunda sonsuz döngü önlenir)
        const subChildren = Array.from(child.children);
        for (const sub of subChildren) {
          if (getLocalName(sub) === 'node') {
            await walk(sub, nextFolderPath, nextInherited);
          }
        }
        continue;
      }

      const hostname = (child.getAttribute('Hostname') || '').trim();
      if (!hostname) {
        skippedEmptyHost += 1;
        continue;
      }

      let mappedProtocol: 'rdp' | 'ssh' | 'ftp' | null = null;
      if (resolvedProtocol === 'RDP') mappedProtocol = 'rdp';
      else if (resolvedProtocol === 'SSH1' || resolvedProtocol === 'SSH2' || resolvedProtocol === 'SSH') {
        mappedProtocol = 'ssh';
      } else if (resolvedProtocol === 'FTP' || resolvedProtocol === 'FTPS') {
        mappedProtocol = 'ftp';
      }

      if (!mappedProtocol) {
        skippedUnsupported += 1;
        skippedProtoSet.add(resolvedProtocol || 'Bilinmeyen');
        continue;
      }

      const finalGroup =
        normalizeFolderPath(currentPath || prefix || DEFAULT_ROOT_GROUP) || DEFAULT_ROOT_GROUP;
      for (const anc of expandFolderAncestors(finalGroup)) {
        folderSet.add(anc);
      }

      const description = (child.getAttribute('Descr') || '').trim();
      const portNum =
        Number.isInteger(resolvedPort) && resolvedPort >= 1 && resolvedPort <= 65535
          ? resolvedPort
          : mappedProtocol === 'ssh'
            ? 22
            : mappedProtocol === 'ftp'
              ? 21
              : 3389;

      const profile: ConnectionProfile = {
        id: crypto.randomUUID(),
        name: cleanName,
        protocol: mappedProtocol,
        group: finalGroup,
        host: hostname,
        port: portNum,
        username:
          resolvedUser.trim() ||
          (mappedProtocol === 'ssh' ? 'root' : mappedProtocol === 'ftp' ? 'anonymous' : 'Administrator'),
        password: options.includePasswords ? resolvedPassword : '',
        description: description || undefined,
        tags: [],
        createdAt: now,
        updatedAt: now,
        ssh:
          mappedProtocol === 'ssh'
            ? {
                authMethod: 'password',
                keepAliveSeconds: 30,
                fontSize: 13,
                locale: 'tr_TR.UTF-8',
              }
            : undefined,
        rdp:
          mappedProtocol === 'rdp'
            ? {
                domain: resolvedDomain.trim() || undefined,
                keyboardLayout: defaultLayout,
                resolution: mapMRemoteResolution(child.getAttribute('Resolution')),
                colorDepth: mapMRemoteColorDepth(child.getAttribute('Colors')),
                redirectClipboard: child.getAttribute('RedirectClipboard') !== 'False',
                redirectDrives: parseBoolAttr(child.getAttribute('RedirectDiskDrives')),
                redirectAudio:
                  (child.getAttribute('RedirectSound') || '').toLowerCase() === 'bringtolocal',
                hiDpiScaling: true,
              }
            : undefined,
        ftp:
          mappedProtocol === 'ftp'
            ? {
                secure: resolvedProtocol === 'FTPS' ? 'explicit' : 'none',
                rejectUnauthorized: false,
                initialPath: '/',
              }
            : undefined,
      };

      if (mappedProtocol === 'rdp') rdpCount += 1;
      else if (mappedProtocol === 'ftp') ftpCount += 1;
      else sshCount += 1;
      connections.push(profile);
    }
  };

  await walk(root, prefix, {
    protocol: 'RDP',
    username: '',
    password: '',
    domain: '',
    port: 3389,
  });

  if (prefix) {
    for (const anc of expandFolderAncestors(prefix)) {
      folderSet.add(anc);
    }
  }

  return {
    meta,
    usedPassword: effectivePassword,
    passwordVerified,
    connections,
    folders: Array.from(folderSet),
    stats: {
      totalNodes,
      rdpCount,
      sshCount,
      ftpCount,
      folderCount: folderSet.size,
      passwordsDecrypted,
      passwordsFailed,
      skippedUnsupported,
      skippedEmptyHost,
    },
    skippedProtocols: Array.from(skippedProtoSet),
  };
}
