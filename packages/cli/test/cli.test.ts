import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeUrlPath, chunkFiles, uploadSourcemaps, run } from '../src';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cl-cli-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function write(rel: string, content = '{"version":3}') {
  const full = path.join(dir, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

function mockFetch(status = 201) {
  const calls: Array<{ url: string; init: any }> = [];
  const f: any = async (url: string, init: any) => {
    calls.push({ url, init });
    const n = (init.body as FormData).getAll('files').length;
    return new Response(JSON.stringify({ uploaded: n, files: [] }), { status });
  };
  return { f: f as typeof fetch, calls };
}

describe('urlPath', () => {
  it('computa com prefixo', () => {
    expect(computeUrlPath(String.raw`chunks\main-abc.js.map`, '/')).toBe('/chunks/main-abc.js');
    expect(computeUrlPath('a/b.js.map', '/_next/static/')).toBe('/_next/static/a/b.js');
    expect(computeUrlPath('a/b.js.map', 'assets')).toBe('/assets/a/b.js');
  });
});

describe('chunkFiles', () => {
  it('limita 20 arquivos e bytes', () => {
    const files = Array.from({ length: 45 }, () => ({ size: 1 }));
    expect(chunkFiles(files).map((b) => b.length)).toEqual([20, 20, 5]);
    expect(chunkFiles([{ size: 6 }, { size: 6 }], 20, 10).length).toBe(2);
  });
});

describe('uploadSourcemaps', () => {
  it('envia multipart com header, type, release e urlPath na ordem', async () => {
    await write('static/chunks/a.js.map');
    await write('static/b.js.map');
    const { f, calls } = mockFetch();
    const r = await uploadSourcemaps({ apiKey: 'secret', release: '1.0', dir, urlPrefix: '/_next', fetch: f });
    expect(r.uploaded).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://apicrashlens.laziv.com/api/symbols');
    expect(calls[0].init.headers['X-API-Key']).toBe('secret');
    const form = calls[0].init.body as FormData;
    expect(form.get('type')).toBe('sourcemap');
    expect(form.get('release')).toBe('1.0');
    expect(form.getAll('urlPath')).toEqual(['/_next/static/b.js', '/_next/static/chunks/a.js']);
    expect(form.getAll('files')).toHaveLength(2);
  });

  it('faz batching de 20 em 20', async () => {
    for (let i = 0; i < 25; i++) await write(`f${i}.js.map`);
    const { f, calls } = mockFetch();
    const r = await uploadSourcemaps({ apiKey: 'k', release: 'r', dir, fetch: f });
    expect(calls).toHaveLength(2);
    expect(r.uploaded).toBe(25);
  });

  it('delete-after remove apenas após sucesso', async () => {
    await write('a.js.map');
    const ok = mockFetch();
    await uploadSourcemaps({ apiKey: 'k', release: 'r', dir, fetch: ok.f, deleteAfter: true });
    await expect(fs.access(path.join(dir, 'a.js.map'))).rejects.toBeTruthy();

    await write('b.js.map');
    const bad = mockFetch(500);
    const r = await uploadSourcemaps({ apiKey: 'k', release: 'r', dir, fetch: bad.f, deleteAfter: true });
    expect(r.failed).toBe(1);
    await expect(fs.access(path.join(dir, 'b.js.map'))).resolves.toBeUndefined();
  });
});

describe('run (exit code)', () => {
  it('retorna 1 em erro HTTP e não imprime a API key', async () => {
    await write('a.js.map');
    const out: string[] = [];
    const bad = mockFetch(401);
    const code = await run(
      ['sourcemaps', 'upload', '--release', 'r', '--dir', dir, '--api-key', 'TOPSECRET'],
      {},
      (m) => out.push(m),
      (m) => out.push(m),
      bad.f,
    );
    expect(code).toBe(1);
    expect(out.join('\n')).not.toContain('TOPSECRET');
  });

  it('retorna 0 em sucesso, usando env', async () => {
    await write('a.js.map');
    const ok = mockFetch();
    const code = await run(
      ['sourcemaps', 'upload', '--release=r', `--dir=${dir}`],
      { CRASHLENS_API_KEY: 'k', CRASHLENS_BASE_URL: 'https://x.test/api/' },
      () => undefined,
      () => undefined,
      ok.f,
    );
    expect(code).toBe(0);
    expect(ok.calls[0].url).toBe('https://x.test/api/symbols');
  });

  it('retorna 1 sem api key / release', async () => {
    const noop = () => undefined;
    expect(await run(['sourcemaps', 'upload', '--dir', dir], {}, noop, noop)).toBe(1);
    expect(await run(['sourcemaps', 'upload', '--release', 'r', '--dir', dir], {}, noop, noop)).toBe(1);
  });
});
