import { decompressZstd } from './zstd';

export interface ClipboardLike {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}

export interface ClipboardState {
  pending: boolean;
  reason: string;
}

export interface ClipboardControllerDeps {
  sendClipboard(content: Uint8Array): void;
  clipboard?: ClipboardLike;
  onState?: (state: ClipboardState) => void;
  /** Whether this session is allowed to send local clipboard text. */
  isAllowed?: () => boolean;
  decompress?: (content: Uint8Array) => Promise<Uint8Array>;
}

function isPermissionError(error: unknown): boolean {
  const name = (error as any)?.name;
  return (
    name === 'NotAllowedError' ||
    name === 'SecurityError' ||
    name === 'ReadPermissionDenied' ||
    name === 'WritePermissionDenied'
  );
}

function defaultClipboard(): ClipboardLike | undefined {
  const nav = (globalThis as any).navigator;
  return nav?.clipboard;
}

export class ClipboardController {
  pendingText = '';
  private lastReason = '';

  constructor(private deps: ClipboardControllerDeps) {}

  private get clipboard(): ClipboardLike {
    const clipboard = this.deps.clipboard ?? defaultClipboard();
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      throw new DOMException('Clipboard API is unavailable', 'NotAllowedError');
    }
    return clipboard;
  }

  private notify(pending: boolean, reason: string): void {
    this.lastReason = reason;
    this.deps.onState?.({ pending, reason });
  }

  async receiveRemote(bytes: Uint8Array, compressed: boolean): Promise<void> {
    const decompress = this.deps.decompress ?? decompressZstd;
    const content = compressed ? await decompress(bytes) : bytes;
    const text = new TextDecoder().decode(content);
    this.pendingText = text;
    try {
      await this.clipboard.writeText(text);
      this.pendingText = '';
      this.notify(false, '');
    } catch (error) {
      if (!isPermissionError(error)) throw error;
      this.notify(true, 'permission');
    }
  }

  async copyPendingToLocal(): Promise<boolean> {
    try {
      await this.clipboard.writeText(this.pendingText);
      this.pendingText = '';
      this.notify(false, '');
      return true;
    } catch (error) {
      if (!isPermissionError(error)) throw error;
      this.notify(true, 'permission');
      return false;
    }
  }

  async sendLocal(): Promise<boolean> {
    if (this.deps.isAllowed && !this.deps.isAllowed()) {
      this.notify(this.pendingText !== '', 'permission');
      return false;
    }
    let text: string;
    try {
      text = await this.clipboard.readText();
    } catch (error) {
      if (!isPermissionError(error)) throw error;
      this.notify(this.pendingText !== '', 'permission');
      return false;
    }
    try {
      const content = new TextEncoder().encode(text);
      this.deps.sendClipboard(content);
      return true;
    } catch (error) {
      if (!isPermissionError(error)) throw error;
      this.notify(this.pendingText !== '', 'permission');
      return false;
    }
  }

  get state(): ClipboardState {
    return { pending: this.pendingText !== '', reason: this.lastReason };
  }

  clear(): void {
    this.pendingText = '';
    this.lastReason = '';
  }
}
