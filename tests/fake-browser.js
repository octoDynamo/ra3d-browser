// A tiny in-memory stand-in for the parts of the WebExtension API we call.
import { vi } from 'vitest';

const area = () => {
  let data = {};
  return {
    get: vi.fn(async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {})),
    set: vi.fn(async (o) => void Object.assign(data, structuredClone(o))),
    clear: () => (data = {}),
  };
};

export function fakeBrowser(tabs = []) {
  const values = new Map(); // tabId -> cardId
  return (globalThis.browser = {
    _tabs: tabs,
    _values: values,
    storage: { local: area(), session: area() },
    runtime: { getURL: (p) => `moz-extension://id/${p}`, sendMessage: vi.fn(async () => undefined) },
    search: { query: vi.fn(async () => undefined) },
    sessions: {
      getTabValue: vi.fn(async (id) => {
        if (!tabs.some((t) => t.id === id)) throw new Error('Invalid tab ID');
        return values.get(id);
      }),
      setTabValue: vi.fn(async (id, _key, v) => void values.set(id, v)),
    },
    tabs: {
      query: vi.fn(async () => [...tabs]),
      get: vi.fn(async (id) => {
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error('Invalid tab ID');
        return t;
      }),
      create: vi.fn(async (o) => {
        const t = { id: 1000 + tabs.length, windowId: 1, title: '', ...o };
        tabs.push(t);
        return t;
      }),
      captureTab: vi.fn(),
    },
  });
}
