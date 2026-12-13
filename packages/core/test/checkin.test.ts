import { describe, expect, it, vi } from 'vitest';
import { checkIn, withCheckIn, CrashLens } from '../src';

const okFetch = () => vi.fn(async (_url: string, _init?: any) => ({ status: 200 }) as Response);

describe('checkIn', () => {
  it('ok => GET /checkins/:token; start/fail => sufixo', async () => {
    const f = okFetch();
    expect(await checkIn({ token: 'tok', fetch: f as any, baseUrl: 'https://api.test/api/' })).toBe(true);
    await checkIn({ token: 'tok', status: 'start', fetch: f as any, baseUrl: 'https://api.test/api' });
    await checkIn({ token: 'tok', status: 'fail', fetch: f as any, baseUrl: 'https://api.test/api' });
    expect(f.mock.calls.map((c: any[]) => [c[0], c[1].method])).toEqual([
      ['https://api.test/api/checkins/tok', 'GET'],
      ['https://api.test/api/checkins/tok/start', 'GET'],
      ['https://api.test/api/checkins/tok/fail', 'GET'],
    ]);
  });

  it('fail com saída envia POST com corpo truncado em 10 KB', async () => {
    const f = okFetch();
    await checkIn({ token: 't', status: 'fail', output: 'x'.repeat(20_000), fetch: f as any });
    const init: any = f.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.body).toHaveLength(10 * 1024);
  });

  it('nunca lança: erro de rede e não-2xx viram false', async () => {
    expect(await checkIn({ token: 't', fetch: vi.fn(async () => { throw new Error('rede'); }) as any })).toBe(false);
    expect(await checkIn({ token: 't', fetch: vi.fn(async () => ({ status: 404 })) as any })).toBe(false);
  });
});

describe('withCheckIn', () => {
  it('sucesso: start -> fn -> ok e devolve o resultado', async () => {
    const f = okFetch();
    const r = await withCheckIn('tok', async () => 42, { fetch: f as any, baseUrl: 'https://a/api' });
    expect(r).toBe(42);
    expect(f.mock.calls.map((c: any[]) => c[0])).toEqual(['https://a/api/checkins/tok/start', 'https://a/api/checkins/tok']);
  });

  it('erro: start -> fail (com a mensagem) e relança', async () => {
    const f = okFetch();
    await expect(withCheckIn('tok', () => { throw new Error('quebrou'); }, { fetch: f as any, baseUrl: 'https://a/api' })).rejects.toThrow('quebrou');
    expect(f.mock.calls.map((c: any[]) => c[0])).toEqual(['https://a/api/checkins/tok/start', 'https://a/api/checkins/tok/fail']);
    expect((f.mock.calls[1][1] as any).body).toContain('quebrou');
  });

  it('falha de rede nos pings não afeta o job', async () => {
    const f = vi.fn(async () => { throw new Error('offline'); });
    expect(await withCheckIn('tok', () => 'ok', { fetch: f as any })).toBe('ok');
  });
});

describe('CrashLens#withCheckIn', () => {
  it('usa a baseUrl do cliente', async () => {
    const f = okFetch();
    const client = new CrashLens({ apiKey: 'k', baseUrl: 'https://meu.host/api' });
    await client.withCheckIn('tok', () => 1, { fetch: f as any });
    expect(f.mock.calls[0][0]).toBe('https://meu.host/api/checkins/tok/start');
  });
});
