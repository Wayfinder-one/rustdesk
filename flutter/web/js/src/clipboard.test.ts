import * as zlib from 'node:zlib';
import { ClipboardController, ClipboardLike } from './clipboard';

function makeClipboard(): jest.Mocked<ClipboardLike> {
  return {
    writeText: jest.fn().mockResolvedValue(undefined),
    readText: jest.fn().mockResolvedValue(''),
  };
}

test('remote clipboard remains pending when browser write needs a gesture', async () => {
  const clipboard = makeClipboard();
  clipboard.writeText.mockRejectedValueOnce(
    new DOMException('gesture required', 'NotAllowedError')
  );
  const onState = jest.fn();
  const controller = new ClipboardController({
    clipboard,
    sendClipboard: jest.fn(),
    onState,
  });
  await controller.receiveRemote(new TextEncoder().encode('远程 text'), false);
  expect(controller.pendingText).toBe('远程 text');
  expect(onState).toHaveBeenCalledWith({ pending: true, reason: 'permission' });
  clipboard.writeText.mockResolvedValue(undefined);
  await expect(controller.copyPendingToLocal()).resolves.toBe(true);
  expect(controller.pendingText).toBe('');
  expect(onState).toHaveBeenLastCalledWith({ pending: false, reason: '' });
});

test('local clipboard permission failure is not sent to peer', async () => {
  const clipboard = makeClipboard();
  clipboard.readText.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
  const sendClipboard = jest.fn();
  const controller = new ClipboardController({ clipboard, sendClipboard });
  await expect(controller.sendLocal()).resolves.toBe(false);
  expect(sendClipboard).not.toHaveBeenCalled();
});

test('successful clipboard exchange sends raw UTF-8 text and clears pending state', async () => {
  const clipboard = makeClipboard();
  clipboard.readText.mockResolvedValue('中文 clipboard');
  const sendClipboard = jest.fn();
  const onState = jest.fn();
  const controller = new ClipboardController({
    clipboard,
    sendClipboard,
    onState,
  });
  await expect(controller.sendLocal()).resolves.toBe(true);
  expect(sendClipboard).toHaveBeenCalledWith(
    new TextEncoder().encode('中文 clipboard')
  );
  await controller.receiveRemote(new TextEncoder().encode('new text'), false);
  expect(clipboard.writeText).toHaveBeenLastCalledWith('new text');
  expect(controller.pendingText).toBe('');
  expect(onState).toHaveBeenLastCalledWith({ pending: false, reason: '' });
});

test('compressed clipboard payloads are decompressed before UTF-8 decoding', async () => {
  const compress = (zlib as any).zstdCompressSync;
  if (typeof compress !== 'function') return;
  const clipboard = makeClipboard();
  const controller = new ClipboardController({ clipboard, sendClipboard: jest.fn() });
  const compressed = new Uint8Array(compress(new TextEncoder().encode('压缩 clipboard')));
  await controller.receiveRemote(compressed, true);
  expect(clipboard.writeText).toHaveBeenCalledWith('压缩 clipboard');
});

test('disabled clipboard does not read local text and no-history empty overwrite works', async () => {
  const clipboard = makeClipboard();
  const sendClipboard = jest.fn();
  const controller = new ClipboardController({
    clipboard,
    sendClipboard,
    isAllowed: () => false,
  });
  await expect(controller.sendLocal()).resolves.toBe(false);
  expect(clipboard.readText).not.toHaveBeenCalled();
  clipboard.writeText.mockRejectedValueOnce(
    new DOMException('gesture required', 'NotAllowedError')
  );
  await controller.receiveRemote(new TextEncoder().encode('first'), false);
  expect(controller.pendingText).toBe('first');
  await controller.receiveRemote(new TextEncoder().encode(''), false);
  expect(controller.pendingText).toBe('');
  controller.clear();
  expect(controller.pendingText).toBe('');
});

test('non-permission failures are surfaced instead of silently swallowed', async () => {
  const clipboard = makeClipboard();
  clipboard.writeText.mockRejectedValue(new Error('boom'));
  const controller = new ClipboardController({ clipboard, sendClipboard: jest.fn() });
  await expect(controller.receiveRemote(new TextEncoder().encode('x'), false)).rejects.toThrow(
    'boom'
  );
});
