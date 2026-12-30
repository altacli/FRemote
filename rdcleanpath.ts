/**
 * Minimal, sıfır-bağımlılıklı ASN.1 DER kodlayıcı / çözücü.
 * Devolutions IronRDP RDCleanPath v1 (VERSION_1 = 3390) protokolünü
 * Node.js WebSocket -> TLS/TCP RDP köprüsü içinde uygular.
 */

export const RDCLEANPATH_VERSION_1 = 3390;

export const RDCLEANPATH_ERR_GENERAL = 1;
export const RDCLEANPATH_ERR_NEGOTIATION = 2;

export interface DerElement {
  tag: number;
  headerLength: number;
  contentStart: number;
  contentEnd: number;
  totalLength: number;
  value: Buffer;
}

export interface RDCleanPathRequest {
  version: number;
  destination: string;
  proxyAuth?: string;
  preconnectionBlob?: string;
  x224ConnectionPdu: Buffer;
}

export interface RDCleanPathError {
  errorCode: number;
  httpStatusCode?: number;
  wsaLastError?: number;
  tlsAlertCode?: number;
}

function encodeLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const bytes: number[] = [];
  let temp = len;
  while (temp > 0) {
    bytes.unshift(temp & 0xff);
    temp >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

function encodeInteger(value: number): Buffer {
  if (value === 0) return tlv(0x02, Buffer.from([0x00]));
  const bytes: number[] = [];
  let temp = value;
  while (temp > 0) {
    bytes.unshift(temp & 0xff);
    temp >>= 8;
  }
  // Pozitif sayı MSB 1 ise başına 0x00 ekle
  if (bytes[0] & 0x80) {
    bytes.unshift(0x00);
  }
  return tlv(0x02, Buffer.from(bytes));
}

function encodeUtf8String(value: string): Buffer {
  return tlv(0x0c, Buffer.from(value, 'utf8'));
}

function encodeOctetString(value: Buffer): Buffer {
  return tlv(0x04, value);
}

function encodeSequence(items: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(items));
}

function encodeContextExplicit(tagNum: number, inner: Buffer): Buffer {
  return tlv(0xa0 | (tagNum & 0x1f), inner);
}

function readDerElement(buf: Buffer, offset: number): DerElement {
  if (offset >= buf.length) {
    throw new Error('DER verisi beklenenden kısa.');
  }
  const tag = buf[offset];
  let cursor = offset + 1;
  if (cursor >= buf.length) {
    throw new Error('DER uzunluk baytı eksik.');
  }
  const firstLen = buf[cursor++];
  let length = 0;

  if (firstLen < 0x80) {
    length = firstLen;
  } else {
    const numOctets = firstLen & 0x7f;
    if (numOctets === 0 || numOctets > 4 || cursor + numOctets > buf.length) {
      throw new Error('Geçersiz DER uzunluk kodlaması.');
    }
    for (let i = 0; i < numOctets; i++) {
      length = (length << 8) | buf[cursor++];
    }
  }

  const contentStart = cursor;
  const contentEnd = contentStart + length;
  if (contentEnd > buf.length) {
    throw new Error('DER içerik uzunluğu tampon boyutunu aşıyor.');
  }

  return {
    tag,
    headerLength: contentStart - offset,
    contentStart,
    contentEnd,
    totalLength: contentEnd - offset,
    value: buf.subarray(contentStart, contentEnd),
  };
}

function decodeInteger(buf: Buffer): number {
  let result = 0;
  for (let i = 0; i < buf.length; i++) {
    result = (result << 8) | buf[i];
  }
  return result >>> 0;
}

/**
 * İstemciden (ironrdp-wasm) gelen ASN.1 DER RDCleanPath isteğini çözümler.
 */
export function decodeRDCleanPathRequest(raw: Buffer): RDCleanPathRequest {
  const outer = readDerElement(raw, 0);
  if (outer.tag !== 0x30) {
    throw new Error('RDCleanPath PDU SEQUENCE (0x30) ile başlamalıdır.');
  }

  let version = 0;
  let destination = '';
  let proxyAuth: string | undefined;
  let preconnectionBlob: string | undefined;
  let x224ConnectionPdu: Buffer | undefined;

  let pos = 0;
  const body = outer.value;

  while (pos < body.length) {
    const field = readDerElement(body, pos);
    pos += field.totalLength;

    if ((field.tag & 0xe0) !== 0xa0) continue;
    const tagNum = field.tag & 0x1f;
    const inner = readDerElement(field.value, 0);

    switch (tagNum) {
      case 0: // version [0] INTEGER
        version = decodeInteger(inner.value);
        break;
      case 2: // destination [2] UTF8String
        destination = inner.value.toString('utf8');
        break;
      case 3: // proxy_auth [3] UTF8String
        proxyAuth = inner.value.toString('utf8');
        break;
      case 5: // preconnection_blob [5] UTF8String
        preconnectionBlob = inner.value.toString('utf8');
        break;
      case 6: // x224_connection_pdu [6] OCTET STRING
        x224ConnectionPdu = Buffer.from(inner.value);
        break;
      default:
        break;
    }
  }

  if (version !== RDCLEANPATH_VERSION_1) {
    throw new Error(`Desteklenmeyen RDCleanPath sürümü: ${version}`);
  }
  if (!destination) {
    throw new Error('RDCleanPath isteğinde hedef adres (destination) eksik.');
  }
  if (!x224ConnectionPdu) {
    throw new Error('RDCleanPath isteğinde X.224 bağlantı PDU verisi eksik.');
  }

  return {
    version,
    destination,
    proxyAuth,
    preconnectionBlob,
    x224ConnectionPdu,
  };
}

/**
 * Başarılı RDCleanPathResponse PDU'sunu DER olarak kodlar.
 * ironrdp-rdcleanpath sırası:
 *   [0] version INTEGER
 *   [6] x224_connection_pdu OCTET STRING
 *   [7] server_cert_chain SEQUENCE OF OCTET STRING
 *   [9] server_addr UTF8String
 */
export function encodeRDCleanPathResponse(params: {
  x224ConnectionResponse: Buffer;
  serverCertChain: Buffer[];
  serverAddr: string;
}): Buffer {
  const fields: Buffer[] = [
    encodeContextExplicit(0, encodeInteger(RDCLEANPATH_VERSION_1)),
    encodeContextExplicit(6, encodeOctetString(params.x224ConnectionResponse)),
    encodeContextExplicit(
      7,
      encodeSequence(params.serverCertChain.map((cert) => encodeOctetString(cert)))
    ),
    encodeContextExplicit(9, encodeUtf8String(params.serverAddr)),
  ];

  return encodeSequence(fields);
}

/**
 * Hatalı durumda istemcinin (ironrdp-wasm) temiz Türkçe mesaj üretebilmesi için
 * RDCleanPathErr PDU'sunu DER olarak kodlar.
 */
export function encodeRDCleanPathError(err: RDCleanPathError): Buffer {
  const errFields: Buffer[] = [
    encodeContextExplicit(0, encodeInteger(err.errorCode)),
  ];
  if (typeof err.httpStatusCode === 'number') {
    errFields.push(encodeContextExplicit(1, encodeInteger(err.httpStatusCode)));
  }
  if (typeof err.wsaLastError === 'number') {
    errFields.push(encodeContextExplicit(2, encodeInteger(err.wsaLastError)));
  }
  if (typeof err.tlsAlertCode === 'number') {
    errFields.push(encodeContextExplicit(3, encodeInteger(err.tlsAlertCode)));
  }

  return encodeSequence([
    encodeContextExplicit(0, encodeInteger(RDCLEANPATH_VERSION_1)),
    encodeContextExplicit(1, encodeSequence(errFields)),
  ]);
}
