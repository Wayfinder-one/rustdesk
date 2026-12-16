import { ConfigStore } from './config';
import { DartEventDispatcher, installBridge } from './bridge';
import { WebRuntime } from './runtime';

const store = new ConfigStore(window.localStorage, window.sessionStorage);
const dispatcher = new DartEventDispatcher();
const runtime = new WebRuntime(
  store,
  () => {
    throw new Error('Web session core is not available');
  },
  dispatcher
);

installBridge(runtime, dispatcher);

window.addEventListener('blur', () => runtime.releaseAll());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') runtime.releaseAll();
});
window.addEventListener('beforeunload', () => {
  try {
    runtime.set('session_close');
  } catch (_) {
    // There may be no active session when the home page is closed.
  }
});

export {};
