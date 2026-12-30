import type { ConnectionProfile, TurkishKeyboardLayout } from '../types/connection';
import {
  DEFAULT_ROOT_GROUP,
  expandFolderAncestors,
  normalizeFolderPath,
} from './folderTree';

export interface MobaXtermParseOptions {
  rootFolderPrefix?: string;
  defaultKeyboardLayout: TurkishKeyboardLayout;
}

export interface MobaXtermParseResult {
  connections: ConnectionProfile[];
  folders: string[];
  hasEncryptedPasswords: boolean;
  stats: {
    sectionCount: number;
    folderCount: number;
    rdpCount: number;
    sshCount: number;
    sftpCount: number;
    ftpCount: number;
    skippedUnsupported: number;
    skippedInvalid: number;
  };
  skippedProtocols: string[];
}

const UNSUPPORTED_TYPE_LABELS: Record<number, string> = {
  1: 'Telnet',
  2: 'Rsh',
  3: 'Xdmcp',
  5: 'VNC',
  8: 'Serial / Rlogin',
  9: 'Dosya',
  10: 'Shell',
  11: 'Web / Tarayıcı',
  12: 'Mosh',
  13: 'AWS S3',
  14: 'WSL',
  15: 'PowerShell',
};

const ICON_LABELS: Record<number, string> = {
  88: 'Xdmcp',
  98: 'Telnet',
  100: 'Rsh',
  128: 'VNC',
  131: 'Serial',
  145: 'Mosh',
  151: 'WSL',
};

/**
 * Decodes raw MobaXterm .mxtsessions or MobaXterm.ini bytes, supporting
 * UTF-16LE/BE BOM, UTF-8 (with optional BOM), and Windows-1254 Turkish ANSI fallback.
 */
export function decodeMobaXtermBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }

  const utf8Bytes =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  const utf8Text = new TextDecoder('utf-8').decode(utf8Bytes);
  if (utf8Text.includes('\uFFFD')) {
    try {
      return new TextDecoder('windows-1254').decode(utf8Bytes);
    } catch {
      return utf8Text;
    }
  }
  return utf8Text;
}

function splitHostAndOptionalPort(rawHost: string): { host: string; inlinePort: number | null } {
  const trimmed = rawHost.trim();
  if (!trimmed || trimmed.startsWith('[')) {
    return { host: trimmed, inlinePort: null };
  }
  const colonIdx = trimmed.lastIndexOf(':');
  // Avoid breaking bare IPv6 addresses containing multiple colons
  if (colonIdx > 0 && trimmed.indexOf(':') === colonIdx) {
    const maybePort = Number(trimmed.slice(colonIdx + 1));
    if (Number.isInteger(maybePort) && maybePort >= 1 && maybePort <= 65535) {
      return { host: trimmed.slice(0, colonIdx).trim(), inlinePort: maybePort };
    }
  }
  return { host: trimmed, inlinePort: null };
}

function splitRdpUserDomain(rawUser: string): { domain?: string; username: string } {
  const trimmed = rawUser.trim();
  if (!trimmed) return { username: 'Administrator' };
  const slashIdx = trimmed.indexOf('\\');
  if (slashIdx > 0) {
    const domain = trimmed.slice(0, slashIdx).trim();
    const user = trimmed.slice(slashIdx + 1).trim();
    return {
      domain: domain || undefined,
      username: user || 'Administrator',
    };
  }
  return { username: trimmed };
}

function joinFolderPath(prefix: string, subRep: string): string {
  const cleanedSub = subRep.replace(/\\/g, '/').trim();
  const combined = [prefix, cleanedSub].filter(Boolean).join('/');
  return normalizeFolderPath(combined || DEFAULT_ROOT_GROUP) || DEFAULT_ROOT_GROUP;
}

interface ParsedBookmarkSection {
  subRep: string;
  entries: Array<{ name: string; value: string }>;
}

/**
 * Parses MobaXterm .mxtsessions or MobaXterm.ini text into FRemote ConnectionProfiles
 * and normalized folder paths.
 */
export function parseMobaXtermSessions(
  rawText: string,
  options: MobaXtermParseOptions
): MobaXtermParseResult {
  const text = rawText.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);

  const bookmarkSections: ParsedBookmarkSection[] = [];
  let currentBookmark: ParsedBookmarkSection | null = null;
  let currentSectionName = '';
  let sawBookmarkHeader = false;
  let sawSessionLine = false;
  let hasEncryptedPasswords = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('//')) {
      continue;
    }

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch) {
      currentSectionName = sectionMatch[1].trim();
      if (/^Bookmarks(?:_\d+)?$/i.test(currentSectionName)) {
        sawBookmarkHeader = true;
        currentBookmark = { subRep: '', entries: [] };
        bookmarkSections.push(currentBookmark);
      } else {
        currentBookmark = null;
      }
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1).trim();

    if (/^(?:Passwords|Credentials)(?:_\d+)?$/i.test(currentSectionName)) {
      if (key && value) {
        hasEncryptedPasswords = true;
      }
      continue;
    }

    // Some standalone snippets omit the [Bookmarks] header
    if (!currentBookmark && !currentSectionName && /^#?(?:\d+#)?\d+%/.test(value)) {
      sawSessionLine = true;
      currentBookmark = { subRep: '', entries: [] };
      bookmarkSections.push(currentBookmark);
    }

    if (!currentBookmark) continue;

    const lowerKey = key.toLowerCase();
    if (lowerKey === 'subrep' || lowerKey === 'rep') {
      currentBookmark.subRep = value;
      continue;
    }
    if (lowerKey === 'imgnum') {
      continue;
    }

    if (/^#?(?:\d+#)?\d+%/.test(value)) {
      sawSessionLine = true;
    }
    currentBookmark.entries.push({ name: key, value });
  }

  if (!sawBookmarkHeader && !sawSessionLine) {
    throw new Error(
      'Seçilen dosya geçerli bir MobaXterm yedeği (.mxtsessions veya MobaXterm.ini) gibi görünmüyor.'
    );
  }

  const prefix = normalizeFolderPath(options.rootFolderPrefix || '');
  const now = new Date().toISOString();
  const folderSet = new Set<string>();
  const connections: ConnectionProfile[] = [];
  const skippedProtocolSet = new Set<string>();

  let rdpCount = 0;
  let sshCount = 0;
  let sftpCount = 0;
  let ftpCount = 0;
  let skippedUnsupported = 0;
  let skippedInvalid = 0;

  if (prefix) {
    for (const anc of expandFolderAncestors(prefix)) {
      folderSet.add(anc);
    }
  }

  for (const section of bookmarkSections) {
    const hasSubRep = section.subRep.replace(/\\/g, '/').trim().length > 0;
    const sectionFolder = joinFolderPath(prefix, section.subRep);

    if (hasSubRep) {
      for (const anc of expandFolderAncestors(sectionFolder)) {
        folderSet.add(anc);
      }
    }

    for (const entry of section.entries) {
      const match = /^#?(?:(\d+)#)?(\d+)%(.*)$/.exec(entry.value);
      if (!match) {
        skippedInvalid += 1;
        continue;
      }

      const iconNum = match[1] !== undefined ? Number(match[1]) : NaN;
      const typeNum = Number(match[2]);
      const primarySpec = match[3].split('#')[0];
      const parts = primarySpec.split('%');

      let protocol: 'ssh' | 'rdp' | 'ftp' | null = null;
      let isSftp = false;

      if (typeNum === 0) {
        protocol = 'ssh';
      } else if (typeNum === 7) {
        protocol = 'ssh';
        isSftp = true;
      } else if (typeNum === 4) {
        protocol = 'rdp';
      } else if (typeNum === 6) {
        protocol = 'ftp';
      } else {
        skippedUnsupported += 1;
        const label =
          UNSUPPORTED_TYPE_LABELS[typeNum] ||
          (Number.isFinite(iconNum) ? ICON_LABELS[iconNum] : undefined) ||
          `Tür #${typeNum}`;
        skippedProtocolSet.add(label);
        continue;
      }

      const { host, inlinePort } = splitHostAndOptionalPort(parts[0] || '');
      if (!host) {
        skippedInvalid += 1;
        continue;
      }

      const rawPort = (parts[1] || '').trim();
      const parsedPort = rawPort ? Number(rawPort) : inlinePort;
      const defaultPort = protocol === 'ssh' ? 22 : protocol === 'ftp' ? 21 : 3389;
      const port =
        parsedPort !== null &&
        Number.isInteger(parsedPort) &&
        parsedPort >= 1 &&
        parsedPort <= 65535
          ? parsedPort
          : defaultPort;

      const rawUser = (parts[2] || '').trim();
      const rdpIdentity = protocol === 'rdp' ? splitRdpUserDomain(rawUser) : null;
      const username =
        protocol === 'rdp'
          ? rdpIdentity!.username
          : rawUser || (protocol === 'ssh' ? 'root' : 'anonymous');

      for (const anc of expandFolderAncestors(sectionFolder)) {
        folderSet.add(anc);
      }

      const profile: ConnectionProfile = {
        id: crypto.randomUUID(),
        name: entry.name.trim() || host,
        protocol,
        group: sectionFolder,
        host,
        port,
        username,
        password: '',
        description: isSftp ? 'MobaXterm SFTP oturumundan aktarıldı.' : undefined,
        tags: isSftp ? ['SFTP'] : [],
        createdAt: now,
        updatedAt: now,
        ssh:
          protocol === 'ssh'
            ? {
                authMethod: 'password',
                keepAliveSeconds: 30,
                fontSize: 13,
                locale: 'tr_TR.UTF-8',
              }
            : undefined,
        rdp:
          protocol === 'rdp'
            ? {
                domain: rdpIdentity?.domain,
                keyboardLayout: options.defaultKeyboardLayout,
                resolution: 'fullscreen',
                colorDepth: 32,
                redirectClipboard: true,
                redirectDrives: false,
                redirectAudio: false,
                hiDpiScaling: true,
              }
            : undefined,
        ftp:
          protocol === 'ftp'
            ? {
                secure: 'none',
                rejectUnauthorized: false,
                initialPath: '/',
              }
            : undefined,
      };

      if (protocol === 'rdp') rdpCount += 1;
      else if (protocol === 'ftp') ftpCount += 1;
      else {
        sshCount += 1;
        if (isSftp) sftpCount += 1;
      }
      connections.push(profile);
    }
  }

  const folders = Array.from(folderSet).sort((a, b) => a.localeCompare(b, 'tr'));

  return {
    connections,
    folders,
    hasEncryptedPasswords,
    stats: {
      sectionCount: bookmarkSections.length,
      folderCount: folders.length,
      rdpCount,
      sshCount,
      sftpCount,
      ftpCount,
      skippedUnsupported,
      skippedInvalid,
    },
    skippedProtocols: Array.from(skippedProtocolSet),
  };
}
