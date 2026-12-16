import {
  BrowserFileSink,
  BrowserFileSource,
  readDirectoryHandle,
  safeRelativePath,
} from './browser_files';

test('safeRelativePath rejects traversal, separators, reserved names and invalid characters', () => {
  expect(safeRelativePath('sub/中文.txt')).toEqual(['sub', '中文.txt']);
  for (const invalid of [
    '',
    '../outside',
    'a/../b',
    'a//b',
    'CON',
    'aux.txt',
    'a.',
    'a ',
    'a:b',
    'C:/x',
    'a\0b',
    'a\nb',
  ]) {
    expect(() => safeRelativePath(invalid)).toThrow('Invalid file name');
  }
});

function makeWritable() {
  return {
    write: jest.fn(async () => {}),
    close: jest.fn(async () => {}),
    abort: jest.fn(async () => {}),
  };
}

function fakeDirectoryHandle(name: string) {
  const writable = makeWritable();
  const fileHandle = {
    kind: 'file' as const,
    name: '中文.txt',
    getFile: jest.fn(),
    createWritable: jest.fn(async () => writable),
  };
  const subDir = {
    kind: 'directory' as const,
    name: 'sub',
    getDirectoryHandle: jest.fn(),
    getFileHandle: jest.fn(async () => fileHandle),
    values: async function* () {},
  };
  const root = {
    kind: 'directory' as const,
    name,
    getDirectoryHandle: jest.fn(async (child: string) => {
      expect(child).toBe('sub');
      return subDir;
    }),
    getFileHandle: jest.fn(),
    values: async function* () {},
  };
  return { root, subDir, fileHandle, writable };
}

test('remote path traversal never reaches a local writable', async () => {
  const pickDirectory = jest.fn();
  const sink = new BrowserFileSink({ pickDirectory });
  await expect(
    sink.open({ id: 1, fileNum: 0, relativePath: '../outside' })
  ).rejects.toThrow('Invalid file name');
  expect(pickDirectory).not.toHaveBeenCalled();
});

test('BrowserFileSink creates nested folders and streams chunks through a writable', async () => {
  const fake = fakeDirectoryHandle('root');
  const sink = new BrowserFileSink({ pickDirectory: async () => fake.root as any });
  const writer = await sink.open({
    id: 7,
    fileNum: 0,
    relativePath: 'sub/中文.txt',
  });
  expect(fake.root.getDirectoryHandle).toHaveBeenCalledWith('sub', { create: true });
  expect(fake.subDir.getFileHandle).toHaveBeenCalledWith('中文.txt', { create: true });
  await writer.write(new Uint8Array([1, 2]));
  await writer.write(new Uint8Array([3]));
  await writer.close();
  await writer.close();
  expect(fake.writable.write).toHaveBeenCalledTimes(2);
  expect(fake.writable.close).toHaveBeenCalledTimes(1);
  await expect(writer.write(new Uint8Array([4]))).rejects.toThrow('file writer is closed');
  // A second file for the same job reuses the directory handle selected once.
  await sink.open({ id: 7, fileNum: 1, relativePath: 'sub/中文.txt' });
  expect(fake.root.getDirectoryHandle).toHaveBeenCalledTimes(2);
});

test('BrowserFileSink abort forwards to the writable exactly once', async () => {
  const fake = fakeDirectoryHandle('root');
  const sink = new BrowserFileSink({ pickDirectory: async () => fake.root as any });
  const writer = await sink.open({ id: 3, fileNum: 0, relativePath: 'sub/中文.txt' });
  await writer.abort();
  await writer.abort();
  expect(fake.writable.abort).toHaveBeenCalledTimes(1);
  expect(fake.writable.close).not.toHaveBeenCalled();
});

test('BrowserFileSource enumerates directory files with relative paths and empty directories', async () => {
  const file = new File([new Uint8Array([1, 2, 3])], '中文.txt');
  const fileHandle = {
    kind: 'file' as const,
    name: '中文.txt',
    getFile: async () => file,
  };
  const emptyDir = {
    kind: 'directory' as const,
    name: 'empty',
    values: async function* () {},
  };
  const subDir = {
    kind: 'directory' as const,
    name: 'sub',
    values: async function* () {
      yield fileHandle;
    },
  };
  const root = {
    kind: 'directory' as const,
    name: 'root',
    values: async function* () {
      yield subDir;
      yield emptyDir;
    },
  };
  const listing = await readDirectoryHandle(root as any);
  expect(listing.files.map((entry) => entry.relativePath)).toEqual(['sub/中文.txt']);
  expect(listing.emptyDirs).toEqual(['empty']);
  const source = await BrowserFileSource.fromDirectoryHandle(root as any);
  const names: string[] = [];
  for await (const entry of source.files()) names.push(entry.relativePath);
  expect(names).toEqual(['sub/中文.txt']);
});
