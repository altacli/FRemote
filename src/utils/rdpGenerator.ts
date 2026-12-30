import type { ConnectionProfile } from '../types/connection';
import { getKeyboardLayoutOption } from './turkish';

/**
 * Windows mstsc.exe, macOS Windows App ve FreeRDP ile tam uyumlu .rdp dosyası üretir.
 * Şifre güvenlik nedeniyle düz metin olarak .rdp dosyasına yazılmaz; kullanıcı şifreli
 * kasadan tek tıkla kopyalar veya sistem kimlik bilgisi yöneticisini kullanır.
 */
export function generateRdpFileContent(profile: ConnectionProfile): string {
  const rdp = profile.rdp;
  const layout = getKeyboardLayoutOption(rdp?.keyboardLayout ?? 'tr-q');
  const isFullScreen = (rdp?.resolution ?? 'fullscreen') === 'fullscreen';

  let width = 1920;
  let height = 1080;
  if (!isFullScreen && rdp?.resolution) {
    const [w, h] = rdp.resolution.split('x').map(Number);
    if (w > 0 && h > 0) {
      width = w;
      height = h;
    }
  }

  const usernameLine = rdp?.domain
    ? `${rdp.domain}\\${profile.username}`
    : profile.username;

  const lines = [
    `full address:s:${profile.host}:${profile.port}`,
    `username:s:${usernameLine}`,
    `prompt for credentials:i:1`,
    `administrative session:i:0`,
    `screen mode id:i:${isFullScreen ? 2 : 1}`,
    `desktopwidth:i:${width}`,
    `desktopheight:i:${height}`,
    `session bpp:i:${rdp?.colorDepth ?? 32}`,
    `keyboardhook:i:2`,
    `audiomode:i:${rdp?.redirectAudio ? 0 : 2}`,
    `redirectclipboard:i:${rdp?.redirectClipboard !== false ? 1 : 0}`,
    `redirectprinters:i:0`,
    `redirectcomports:i:0`,
    `redirectsmartcards:i:0`,
    `redirectdrives:i:${rdp?.redirectDrives ? 1 : 0}`,
    `drivestoredirect:s:${rdp?.redirectDrives ? '*' : ''}`,
    `autoreconnection enabled:i:1`,
    `authentication level:i:2`,
    `enablecredsspsupport:i:1`,
    `smart sizing:i:${rdp?.hiDpiScaling !== false ? 1 : 0}`,
    `dynamic resolution:i:1`,
    `desktopscalefactor:i:${rdp?.hiDpiScaling !== false ? 125 : 100}`,
    `compression:i:1`,
    `keyboardlayout:s:${layout.rdpHex}`,
  ];

  return lines.join('\r\n') + '\r\n';
}

export function downloadRdpFile(profile: ConnectionProfile): void {
  const content = generateRdpFileContent(profile);
  const blob = new Blob([content], { type: 'application/x-rdp;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeName = profile.name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName || profile.host}.rdp`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Açık kaynak FreeRDP (xfreerdp) için kopyalanabilir terminal komutu üretir.
 * Türkçe Q/F klavye düzeni /kbd:lang parametresi ile eklenir.
 */
export function generateFreeRdpCommand(profile: ConnectionProfile): string {
  const rdp = profile.rdp;
  const layout = getKeyboardLayoutOption(rdp?.keyboardLayout ?? 'tr-q');
  const args: string[] = [
    'xfreerdp',
    `/v:${profile.host}:${profile.port}`,
    `/u:${shellQuote(profile.username)}`,
  ];

  if (rdp?.domain) {
    args.push(`/d:${shellQuote(rdp.domain)}`);
  }

  args.push(`/kbd:lang:${layout.freeRdpCode}`);

  if ((rdp?.resolution ?? 'fullscreen') === 'fullscreen') {
    args.push('/f');
  } else if (rdp?.resolution) {
    args.push(`/size:${rdp.resolution}`);
  }

  args.push(`/bpp:${rdp?.colorDepth ?? 32}`);

  if (rdp?.redirectClipboard !== false) {
    args.push('+clipboard');
  }
  if (rdp?.redirectDrives) {
    args.push('/drive:home,$HOME');
  }
  if (rdp?.redirectAudio) {
    args.push('/sound');
  }
  if (rdp?.hiDpiScaling !== false) {
    args.push('/dynamic-resolution');
  }

  args.push('/cert:tofu');
  return args.join(' ');
}

function shellQuote(val: string): string {
  if (!val) return "''";
  if (/^[a-zA-Z0-9._@-]+$/.test(val)) return val;
  return `'${val.replace(/'/g, `'\\''`)}'`;
}

export const GUACAMOLE_DOCKER_COMPOSE = `# Apache Guacamole (Apache 2.0) — Tarayıcı İçi Ücretsiz RDP/VNC/SSH Ağ Geçidi
# Kurulum: docker compose up -d
services:
  guacd:
    image: guacamole/guacd:latest
    container_name: fremote-guacd
    restart: unless-stopped
    networks:
      - fremote-net

  postgres:
    image: postgres:16-alpine
    container_name: fremote-guac-db
    restart: unless-stopped
    environment:
      POSTGRES_DB: guacamole_db
      POSTGRES_USER: guacamole_user
      POSTGRES_PASSWORD: GUCLU_BIR_PAROLA_GIRIN
    volumes:
      - guac_pgdata:/var/lib/postgresql/data
    networks:
      - fremote-net

  guacamole:
    image: guacamole/guacamole:latest
    container_name: fremote-guacamole
    restart: unless-stopped
    depends_on:
      - guacd
      - postgres
    environment:
      GUACD_HOSTNAME: guacd
      POSTGRESQL_HOSTNAME: postgres
      POSTGRESQL_DATABASE: guacamole_db
      POSTGRESQL_USER: guacamole_user
      POSTGRESQL_PASSWORD: GUCLU_BIR_PAROLA_GIRIN
    ports:
      - "127.0.0.1:8080:8080"
    networks:
      - fremote-net

volumes:
  guac_pgdata:

networks:
  fremote-net:
    driver: bridge
`;
