import type { EncryptedVaultEnvelope, VaultPayload } from '../types/connection';

const KDF_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export const VAULT_STORAGE_KEY = 'uzakbag.encrypted_vault.v1';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(
  masterPassword: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(masterPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVault(
  payload: VaultPayload,
  masterPassword: string
): Promise<EncryptedVaultEnvelope> {
  const saltBuffer = new ArrayBuffer(SALT_BYTES);
  const salt = new Uint8Array(saltBuffer);
  crypto.getRandomValues(salt);

  const ivBuffer = new ArrayBuffer(IV_BYTES);
  const iv = new Uint8Array(ivBuffer);
  crypto.getRandomValues(iv);

  const key = await deriveKey(masterPassword, salt, KDF_ITERATIONS);
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(payload));

  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  return {
    format: 'uzakbag-vault',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: KDF_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    savedAt: new Date().toISOString(),
  };
}

export async function decryptVault(
  envelope: EncryptedVaultEnvelope,
  masterPassword: string
): Promise<VaultPayload> {
  if (
    !envelope ||
    envelope.format !== 'uzakbag-vault' ||
    envelope.cipher !== 'AES-256-GCM' ||
    envelope.kdf !== 'PBKDF2-SHA256'
  ) {
    throw new Error('Geçersiz kasa dosyası biçimi.');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const iterations = Math.max(100_000, envelope.iterations || KDF_ITERATIONS);

  const key = await deriveKey(masterPassword, salt, iterations);

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const decoder = new TextDecoder('utf-8');
    return JSON.parse(decoder.decode(decryptedBuffer)) as VaultPayload;
  } catch {
    throw new Error('Ana parola hatalı veya şifreli veri bozulmuş.');
  }
}

export function loadEnvelopeFromStorage(): EncryptedVaultEnvelope | null {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EncryptedVaultEnvelope;
    if (parsed && parsed.format === 'uzakbag-vault' && parsed.ciphertext) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveEnvelopeToStorage(envelope: EncryptedVaultEnvelope): void {
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(envelope));
}

export function clearVaultFromStorage(): void {
  localStorage.removeItem(VAULT_STORAGE_KEY);
}

export async function loadEnvelopeFromServer(): Promise<EncryptedVaultEnvelope | null> {
  try {
    const res = await fetch('/api/vault', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      exists?: boolean;
      envelope?: EncryptedVaultEnvelope | null;
    };
    if (data?.ok && data?.exists && data.envelope?.format === 'uzakbag-vault' && data.envelope?.ciphertext) {
      return data.envelope;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveEnvelopeToServer(envelope: EncryptedVaultEnvelope): Promise<boolean> {
  try {
    const res = await fetch('/api/vault', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearVaultFromServer(): Promise<boolean> {
  try {
    const res = await fetch('/api/vault', { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}

export function generateStrongPassword(length = 20): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+?';
  const all = upper + lower + digits + symbols;

  const array = new Uint32Array(length);
  crypto.getRandomValues(array);

  const chars: string[] = [
    upper[array[0] % upper.length],
    lower[array[1] % lower.length],
    digits[array[2] % digits.length],
    symbols[array[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[array[i] % all.length]);
  }

  // Fisher-Yates shuffle using crypto random values
  const shuffle = new Uint32Array(chars.length);
  crypto.getRandomValues(shuffle);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffle[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export function downloadEnvelopeJson(
  envelope: EncryptedVaultEnvelope,
  customFileName?: string
): void {
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  a.href = url;
  a.download = customFileName || `fremote-kasa-${dateStamp}.vault.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
