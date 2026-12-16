import { ConfigStore, serverEndpoints } from './config';
import { MemoryStorage } from './test_storage';

test('persists server settings but never passwords or clipboard', () => {
  const store = new ConfigStore(new MemoryStorage(), new MemoryStorage());
  store.set(
    'option:local',
    JSON.stringify({ name: 'custom-rendezvous-server', value: 'rd.example.com' })
  );
  expect(store.get('option:local', 'custom-rendezvous-server')).toBe('rd.example.com');
  expect(() =>
    store.set(
      'option:peer',
      JSON.stringify({ id: 'p', name: 'password', value: 'secret' })
    )
  ).toThrow('Password persistence is disabled');
  expect(() =>
    store.set('option:session', JSON.stringify({ name: 'clipboard', value: 'secret' }))
  ).toThrow('Password persistence is disabled');
  expect(store.get('option:peer', 'password')).toBe('');
});

test('server endpoints default to WSS paths and allow explicit reverse-proxy URLs', () => {
  const store = new ConfigStore(new MemoryStorage(), new MemoryStorage());
  store.set(
    'option:local',
    JSON.stringify({ name: 'custom-rendezvous-server', value: 'rd.example.com' })
  );
  store.set('option:local', JSON.stringify({ name: 'key', value: 'public-key' }));
  expect(serverEndpoints(store)).toEqual({
    idWs: 'wss://rd.example.com/ws/id',
    relayWs: 'wss://rd.example.com/ws/relay',
    key: 'public-key',
  });
  store.set(
    'option:local',
    JSON.stringify({ name: 'websocket-relay-url', value: 'wss://relay.example.com/ws/relay' })
  );
  expect(serverEndpoints(store).relayWs).toBe('wss://relay.example.com/ws/relay');
  store.set(
    'option:local',
    JSON.stringify({ name: 'websocket-id-url', value: 'ws://insecure.example.com/ws/id' })
  );
  expect(() => serverEndpoints(store)).toThrow('WSS is required');
});

test('missing server or key is rejected and unknown config scopes fail', () => {
  const store = new ConfigStore(new MemoryStorage(), new MemoryStorage());
  expect(() => serverEndpoints(store)).toThrow(
    'RustDesk server and public key are required'
  );
  store.set('option:local', JSON.stringify({ name: 'custom-rendezvous-server', value: 'https://rd.example.com' }));
  store.set('option:local', JSON.stringify({ name: 'key', value: 'public-key' }));
  expect(() => serverEndpoints(store)).toThrow(
    'RustDesk server and public key are required'
  );
  expect(() => store.set('option:unknown', JSON.stringify({ name: 'x', value: 'y' }))).toThrow(
    'Unsupported config command: option:unknown'
  );
});
