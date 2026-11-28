type Listener = () => void;
const registrations = new WeakMap<Window, { listeners: Set<Listener>; cleanup: () => void }>();

/** Patch history once per window, even with multiple SDK instances. */
export function subscribeNavigation(win: Window, listener: Listener): () => void {
  let entry = registrations.get(win);
  if (!entry) {
    const listeners = new Set<Listener>();
    const notify = () => { for (const callback of listeners) callback(); };
    const push = win.history.pushState;
    const replace = win.history.replaceState;
    const wrappedPush: History['pushState'] = function (...args) {
      push.apply(win.history, args);
      notify();
    };
    const wrappedReplace: History['replaceState'] = function (...args) {
      replace.apply(win.history, args);
      notify();
    };
    win.history.pushState = wrappedPush;
    win.history.replaceState = wrappedReplace;
    win.addEventListener('popstate', notify);
    win.addEventListener('hashchange', notify);
    entry = { listeners, cleanup: () => {
      if (win.history.pushState === wrappedPush) win.history.pushState = push;
      if (win.history.replaceState === wrappedReplace) win.history.replaceState = replace;
      win.removeEventListener('popstate', notify);
      win.removeEventListener('hashchange', notify);
    } };
    registrations.set(win, entry);
  }
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size) {
      entry.cleanup();
      registrations.delete(win);
    }
  };
}
