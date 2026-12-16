export interface ServerEndpoints {
  idWs: string;
  relayWs: string;
  key: string;
}

const SERVER_PUBLIC_KEY_BYTES = 32;

const SENSITIVE_OPTION_NAMES = new Set([
  'password',
  'os-password',
  'password-hash',
  'password_hash',
  'clipboard',
  'clipboard-text',
  '2fa',
  'otp',
  'secret',
]);

function assertNotSensitive(name: string): void {
  if (SENSITIVE_OPTION_NAMES.has(name.toLowerCase())) {
    throw new Error('Password persistence is disabled');
  }
}

function parseSetting(value: string): { name: string; value: unknown } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (_) {
    throw new Error('Invalid option payload');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as any).name !== 'string'
  ) {
    throw new Error('Invalid option payload');
  }
  return parsed as { name: string; value: unknown };
}

const SCOPE_STORAGE: Record<string, 'local' | 'session'> = {
  'option:local': 'local',
  'option:session': 'session',
  'option:flutter:local': 'local',
  'option:flutter:peer': 'local',
  'option:peer': 'local',
  'option:user:default': 'local',
  'option:toggle': 'local',
};

export class ConfigStore {
  constructor(private local: Storage, private session: Storage) {}

  private storageFor(name: string): Storage {
    const scope = SCOPE_STORAGE[name];
    if (!scope) throw new Error(`Unsupported config command: ${name}`);
    return scope === 'local' ? this.local : this.session;
  }

  get(name: string, arg = ''): string {
    if (name === 'option') return this.rawGet(arg);
    if (name === 'options') return this.serverSettingsJson();
    if (!(name in SCOPE_STORAGE)) return '';
    return this.storageFor(name).getItem(`${name}:${arg}`) ?? '';
  }

  set(name: string, value = ''): void {
    if (name === 'option' || name === 'options') {
      this.setLegacySetting(name, value);
      return;
    }
    const scope = this.storageFor(name);
    const setting = parseSetting(value);
    assertNotSensitive(setting.name);
    const storageValue =
      setting.value === undefined || setting.value === null
        ? ''
        : String(setting.value);
    scope.setItem(`${name}:${setting.name}`, storageValue);
  }

  rawGet(key: string): string {
    return this.local.getItem(key) ?? '';
  }

  rawSet(key: string, value: string): void {
    assertNotSensitive(key);
    this.local.setItem(key, value);
  }

  private setLegacySetting(name: 'option' | 'options', value: string): void {
    let data: unknown;
    try {
      data = JSON.parse(value);
    } catch (_) {
      throw new Error(`Invalid ${name} payload`);
    }
    if (name === 'option') {
      if (!data || typeof data !== 'object' || typeof (data as any).name !== 'string') {
        throw new Error('Invalid option payload');
      }
      this.rawSet((data as any).name, String((data as any).value ?? ''));
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid options payload');
    }
    for (const [key, item] of Object.entries(data as Record<string, unknown>)) {
      if (
        key === 'custom-rendezvous-server' ||
        key === 'relay-server' ||
        key === 'api-server' ||
        key === 'key'
      ) {
        this.rawSet(key, String(item ?? ''));
      }
    }
  }

  private serverSettingsJson(): string {
    const result: Record<string, string> = {};
    for (const key of [
      'custom-rendezvous-server',
      'relay-server',
      'api-server',
      'key',
    ]) {
      const value = this.rawGet(key);
      if (value) result[key] = value;
    }
    return JSON.stringify(result);
  }
}

function encodeBase64(bytes: Uint8Array): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    result += alphabet[a >> 2];
    result += alphabet[((a & 3) << 4) | (b >> 4)];
    result += i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
    result += i + 2 < bytes.length ? alphabet[c & 63] : '=';
  }
  return result;
}

/**
 * Normalize a configured server public key to canonical padded base64.
 *
 * hbbs/hbbr compare `licence_key` byte-for-byte against the server's base64
 * key, so the unpadded 43-character form some UIs store is rejected. The
 * decoded key must be a 32-byte Ed25519 public key.
 */
export function normalizeServerPublicKey(input: string): string {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error('Invalid RustDesk server public key');
  }
  const normalised = trimmed.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]+$/.test(normalised) || normalised.length % 4 === 1) {
    throw new Error('Invalid RustDesk server public key');
  }
  const padded = normalised + '='.repeat((4 - (normalised.length % 4)) % 4);
  let binary: string;
  try {
    const atobFn = (globalThis as any).atob;
    if (typeof atobFn !== 'function') {
      throw new Error('base64 decoder unavailable');
    }
    binary = atobFn(padded) as string;
  } catch (_) {
    throw new Error('Invalid RustDesk server public key');
  }
  if (binary.length !== SERVER_PUBLIC_KEY_BYTES) {
    throw new Error('Invalid RustDesk server public key');
  }
  const bytes = new Uint8Array(SERVER_PUBLIC_KEY_BYTES);
  for (let i = 0; i < SERVER_PUBLIC_KEY_BYTES; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return encodeBase64(bytes);
}

/**
 * Server settings can arrive through the Flutter settings dialog
 * (`mainSetOption` stores plain raw keys such as `custom-rendezvous-server`)
 * or through the scoped `option:local` config path. Prefer a non-empty scoped
 * value, then fall back to the legacy raw key.
 */
function readServerSetting(store: ConfigStore, name: string): string {
  const scoped = store.get('option:local', name).trim();
  if (scoped !== '') return scoped;
  return store.rawGet(name).trim();
}

export function serverEndpoints(store: ConfigStore): ServerEndpoints {
  const host = readServerSetting(store, 'custom-rendezvous-server');
  const rawKey = readServerSetting(store, 'key');
  if (!host || host.includes('://') || /\s/.test(host) || !rawKey) {
    throw new Error('RustDesk server and public key are required');
  }
  const key = normalizeServerPublicKey(rawKey);
  const normalisedHost = host.replace(/\/+$/, '');
  const idWs = readServerSetting(store, 'websocket-id-url');
  const relayWs = readServerSetting(store, 'websocket-relay-url');
  const result: ServerEndpoints = {
    idWs: idWs || `wss://${normalisedHost}/ws/id`,
    relayWs: relayWs || `wss://${normalisedHost}/ws/relay`,
    key,
  };
  for (const url of [result.idWs, result.relayWs]) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (_) {
      throw new Error(`Invalid WSS URL: ${url}`);
    }
    if (parsed.protocol !== 'wss:') throw new Error('WSS is required');
  }
  return result;
}
