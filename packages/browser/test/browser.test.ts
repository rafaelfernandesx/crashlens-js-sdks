// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { ITransport, TResponse } from '@crashlensorg/core';
import { initBrowser, type BrowserInstance } from '../src/index';

const ok = { ok: true, status: 201 } as TResponse;
const transport = {
  sendBatch: async () => ok,
  sendEvent: async () => ok,
  validateApiKey: async () => true,
  sendSessionStart: async () => ok,
  sendSessionEnd: async () => ok,
  sendHeartbeat: async () => ok,
} as unknown as ITransport;

let instance: BrowserInstance | undefined;
const events: any[] = [];

function setup(extra: Record<string, unknown> = {}) {
  events.length = 0;
  instance = initBrowser({
    apiKey: 'k',
    transport,
    enableSessionTracking: false,
    enableConsoleBreadcrumbs: false,
    enableNavigationBreadcrumbs: false,
    beforeSend: (e) => {
      events.push(e);
      return null;
    },
    ...extra,
  });
  return instance;
}

afterEach(() => {
  instance?.cleanup();
  instance = undefined;
  vi.restoreAllMocks();
});

describe('@crashlensorg/browser', () => {
  it('captura window error como evento não tratado', () => {
    setup();
    const err = new Error('boom');
    window.dispatchEvent(new ErrorEvent('error', { error: err, message: 'boom', filename: 'a.js', lineno: 3, colno: 4 }));
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe('boom');
    expect(events[0].handled).toBe(false);
    expect(events[0].tags.source).toBe('window.onerror');
    expect(events[0].extra.line).toBe(3);
  });

  it('captura unhandledrejection', () => {
    setup();
    const ev = new Event('unhandledrejection');
    (ev as any).reason = new Error('rejected');
    window.dispatchEvent(ev);
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe('rejected');
    expect(events[0].tags.source).toBe('unhandledrejection');
  });

  it('adiciona breadcrumb de fetch (com query sensível filtrada)', async () => {
    window.fetch = (async () => ({ status: 200 })) as unknown as typeof fetch;
    const c = setup();
    await window.fetch('https://api.test/x?token=abc&p=1', { method: 'POST' });
    await new Promise((r) => setTimeout(r, 0));
    c.captureMessage('after');
    const crumb = events[0].breadcrumbs.find((b: any) => b.category === 'http');
    expect(crumb).toBeTruthy();
    expect(crumb.message).toMatch(/^POST https:\/\/api\.test\/x\?token=/);
    expect(crumb.message).not.toContain('abc');
    expect(crumb.data.status).toBe(200);
  });

  it('cleanup remove os handlers globais', () => {
    const c = setup();
    c.cleanup();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('x'), message: 'x' }));
    expect(events).toHaveLength(0);
  });
});
