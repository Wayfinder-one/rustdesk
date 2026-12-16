export interface ServerEndpoints {
  idWs: string;
  relayWs: string;
  key: string;
}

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

export function serverEndpoints(store: ConfigStore): ServerEndpoints {
  const host = store.get('option:local', 'custom-rendezvous-server').trim();
  const key = store.get('option:local', 'key').trim();
  if (!host || host.includes('://') || /\s/.test(host) || !key) {
    throw new Error('RustDesk server and public key are required');
  }
  const normalisedHost = host.replace(/\/+$/, '');
  const result: ServerEndpoints = {
    idWs:
      store.get('option:local', 'websocket-id-url') ||
      `wss://${normalisedHost}/ws/id`,
    relayWs:
      store.get('option:local', 'websocket-relay-url') ||
      `wss://${normalisedHost}/ws/relay`,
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
