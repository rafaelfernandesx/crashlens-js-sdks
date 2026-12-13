import { describe, it, expect } from 'vitest';
import { CrashLens } from '../src/client/crashlens';
import type { CrashLensEvent } from '../src/event';
import type { ITransport, TResponse } from '../src/transport/transport';

const ok = { ok: true, status: 201 } as TResponse;
const transport: ITransport = {
  sendBatch: async () => ok,
  sendEvent: async () => ok,
  validateApiKey: async () => true,
  sendSessionStart: async () => ok,
  sendSessionEnd: async () => ok,
  sendHeartbeat: async () => ok,
} as unknown as ITransport;

function capture(opts: Record<string, unknown>, fn: (c: CrashLens) => void): CrashLensEvent {
  let seen!: CrashLensEvent;
  const c = new CrashLens({
    apiKey: 'k',
    transport,
    enableSessionTracking: false,
    beforeSend: (e) => {
      seen = e;
      return null;
    },
    ...opts,
  });
  fn(c);
  return seen;
}

describe('scrubbing de PII', () => {
  it('filtra chaves sensíveis em extra/tags/context (case-insensitive, aninhado)', () => {
    const e = capture({}, (c) =>
      c.captureMessage('x', {
        extra: { Password: 'p', ok: 1, request: { headers: { Authorization: 'Bearer a', 'Set-Cookie': 's', accept: 'j' }, data: { cpf: '1', list: [{ token: 't' }] } } },
        tags: { api_key: 'abc', env: 'x' },
        context: JSON.stringify({ secret: 's', a: 1 }),
      }),
    );
    const x = e.extra as any;
    expect(x.Password).toBe('[Filtered]');
    expect(x.ok).toBe(1);
    expect(x.request.headers.Authorization).toBe('[Filtered]');
    expect(x.request.headers['Set-Cookie']).toBe('[Filtered]');
    expect(x.request.headers.accept).toBe('j');
    expect(x.request.data.cpf).toBe('[Filtered]');
    expect(x.request.data.list[0].token).toBe('[Filtered]');
    expect((e.tags as any).api_key).toBe('[Filtered]');
    expect((e.tags as any).env).toBe('x');
    expect(JSON.parse(e.context!)).toEqual({ secret: '[Filtered]', a: 1 });
  });

  it('filtra breadcrumbs e query-string de URLs', () => {
    const e = capture({}, (c) => {
      c.addBreadcrumb({ message: 'GET https://a.com/x?token=abc&page=2', data: { url: 'https://a.com/x?api_key=k&q=1', password: 'p' } });
      c.captureMessage('x', { url: 'https://a.com/?access_token=zzz&ok=1' });
    });
    expect(e.url).toBe('https://a.com/?access_token=%5BFiltered%5D&ok=1');
    const b = e.breadcrumbs[0];
    expect(b.message).toContain('token=%5BFiltered%5D&page=2');
    expect(b.data!.url).toBe('https://a.com/x?api_key=%5BFiltered%5D&q=1');
    expect(b.data!.password).toBe('[Filtered]');
  });

  it('denyKeys estende a lista e não altera o objeto original', () => {
    const original = { minhaChave: 'v', password: 'p' };
    const e = capture({ denyKeys: ['MinhaChave'] }, (c) => c.captureMessage('x', { extra: original }));
    expect((e.extra as any).minhaChave).toBe('[Filtered]');
    expect(original.password).toBe('p');
  });

  it('sendDefaultPii=true desliga o filtro', () => {
    const e = capture({ sendDefaultPii: true }, (c) => c.captureMessage('x', { extra: { password: 'p' } }));
    expect((e.extra as any).password).toBe('p');
  });

  it('roda antes do beforeSend', () => {
    let beforeSendSaw: unknown;
    const c = new CrashLens({
      apiKey: 'k', transport, enableSessionTracking: false,
      beforeSend: (e) => { beforeSendSaw = (e.extra as any).token; return null; },
    });
    c.captureMessage('x', { extra: { token: 't' } });
    expect(beforeSendSaw).toBe('[Filtered]');
  });
});
