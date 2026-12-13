// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { ITransport, TResponse } from '@crashlensorg/core';
import { initBrowser, type BrowserInstance } from '../src/index';
import { LocalStorageQueueStorage, storageKeyFor } from '../src/storage';

const ok = { ok: true, status: 201 } as TResponse;
const KEY = 'secret-api-key';
const STORE_KEY = storageKeyFor(KEY);

function makeTransport() {
  const batches: any[][] = [];
  const t = {
    sendBatch: async (evs: any[]) => {
      batches.push(evs.map((e) => e.eventId));
      return ok;
    },
    sendEvent: async () => ok,
    validateApiKey: async () => true,
    sendSessionStart: async () => ok,
    sendSessionEnd: async () => ok,
    sendHeartbeat: async () => ok,
  } as unknown as ITransport;
  return { t, batches };
}

let instance: BrowserInstance | undefined;
let online = true;

async function start(extra: Record<string, unknown> = {}) {
  instance = initBrowser({
    apiKey: KEY,
    enableSessionTracking: false,
    enableConsoleBreadcrumbs: false,
    enableNavigationBreadcrumbs: false,
    enableHttpBreadcrumbs: false,
    enableGlobalHandlers: false,
    flushIntervalMs: 3_600_000,
    ...extra,
  });
  await vi.waitFor(() => expect(instance!.isInitialized).toBe(true));
  return instance;
}

const stored = () => JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');

beforeEach(() => {
  localStorage.clear();
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});

afterEach(() => {
  instance?.cleanup();
  instance = undefined;
  vi.restoreAllMocks();
});

describe('persistência offline do browser', () => {
  it('reenvia eventos persistidos após "reload" (nova instância) e limpa o storage', async () => {
    online = false;
    const a = makeTransport();
    const c1 = await start({ transport: a.t });
    const id = c1.captureMessage('perdido?').eventId!;
    expect(a.batches).toHaveLength(0);
    expect(stored().map((e: any) => e.eventId)).toEqual([id]);
    expect(localStorage.getItem(STORE_KEY)).not.toContain(KEY); // apiKey nunca persistida
    expect(Object.keys(localStorage).join()).not.toContain(KEY);
    c1.cleanup(); // "fecha a aba" sem flush

    online = true;
    const b = makeTransport();
    const c2 = await start({ transport: b.t });
    await c2.flush();
    expect(b.batches).toEqual([[id]]);
    expect(stored()).toEqual([]);
  });

  it('erro de cota/acesso no localStorage não lança', async () => {
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const { t } = makeTransport();
    const c = await start({ transport: t });
    expect(() => c.captureMessage('x')).not.toThrow();
    expect(spy).toHaveBeenCalled();
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const s = new LocalStorageQueueStorage(KEY);
    expect(s.load()).toEqual([]);
    expect(() => s.save([{ eventId: 'a', message: 'm' }])).not.toThrow();
  });

  it('descarta eventos mais velhos que a idade máxima e deduplica por eventId', async () => {
    const old = new Date(Date.now() - 25 * 3600_000).toISOString();
    const fresh = new Date().toISOString();
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify([
        { eventId: 'old', message: 'old', timestamp: old },
        { eventId: 'new', message: 'new', timestamp: fresh },
        { eventId: 'new', message: 'new', timestamp: fresh },
        { nope: true },
      ]),
    );
    const { t, batches } = makeTransport();
    const c = await start({ transport: t });
    await c.flush();
    expect(batches).toEqual([['new']]);
  });

  it('limita o total armazenado descartando os mais antigos', () => {
    const s = new LocalStorageQueueStorage(KEY, 2000);
    const evs = Array.from({ length: 20 }, (_, i) => ({ eventId: `e${i}`, message: 'x'.repeat(300) }));
    s.save(evs);
    const out = s.load();
    expect(out.length).toBeLessThan(20);
    expect(out[out.length - 1].eventId).toBe('e19');
    expect(localStorage.getItem(STORE_KEY)!.length).toBeLessThanOrEqual(2000);
  });

  it('offline não envia; evento "online" faz flush', async () => {
    online = false;
    const { t, batches } = makeTransport();
    const c = await start({ transport: t });
    c.captureMessage('offline');
    await c.flush();
    expect(batches).toHaveLength(0);
    expect(c.pendingEvents).toBe(1);

    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(batches).toHaveLength(1));
    await vi.waitFor(() => expect(stored()).toEqual([]));
  });

  it('pagehide dispara fetch keepalive com x-api-key e corpo <= 64KB; o resto fica persistido', async () => {
    const calls: any[] = [];
    vi.stubGlobal('fetch', async (url: string, init: any) => {
      calls.push({ url, init });
      return new Response('{}', { status: 201 });
    });
    const c = await start({ baseUrl: 'https://api.test/api' });
    calls.length = 0;
    for (let i = 0; i < 5; i++) c.captureMessage(`m${i}`, { extra: { blob: 'x'.repeat(20_000) } });
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(c.pendingEvents).toBeLessThan(5));
    const batch = calls.find((x) => x.url.endsWith('/events/batch'))!;
    expect(batch.init.keepalive).toBe(true);
    expect(batch.init.headers['X-API-Key']).toBe(KEY);
    expect(new TextEncoder().encode(batch.init.body).length).toBeLessThanOrEqual(64 * 1024);
    expect(c.pendingEvents).toBeGreaterThan(0);
    await vi.waitFor(() => expect(stored().length).toBe(c.pendingEvents));
    vi.unstubAllGlobals();
  });

  it('visibilitychange para hidden também faz flush', async () => {
    const { t, batches } = makeTransport();
    const c = await start({ transport: t });
    c.captureMessage('bye');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(batches).toHaveLength(1));
  });

  it('offlinePersistence: false não persiste nada', async () => {
    const { t } = makeTransport();
    online = false;
    const c = await start({ transport: t, offlinePersistence: false, apiKey: 'other-key' });
    c.captureMessage('x');
    expect(c.pendingEvents).toBe(1);
    expect(localStorage.getItem(storageKeyFor('other-key'))).toBeNull();
  });
});
