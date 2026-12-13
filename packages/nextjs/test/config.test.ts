import { describe, it, expect, vi, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { withCrashLens, CrashLensSourcemapPlugin, resolveRelease } from '../src/config';

describe('withCrashLens', () => {
  it('liga productionBrowserSourceMaps e preserva a config', () => {
    const cfg = withCrashLens({ reactStrictMode: true });
    expect(cfg.productionBrowserSourceMaps).toBe(true);
    expect(cfg.reactStrictMode).toBe(true);
  });

  it('encadeia o webpack do usuário e só adiciona plugin no cliente em produção', () => {
    const userWebpack = vi.fn((c: any) => ({ ...c, touched: true }));
    const cfg = withCrashLens({ webpack: userWebpack });
    const client = cfg.webpack({ plugins: [] }, { dev: false, isServer: false, dir: '/app' });
    expect(userWebpack).toHaveBeenCalled();
    expect(client.touched).toBe(true);
    expect(client.devtool).toBe('hidden-source-map');
    expect(client.plugins).toHaveLength(1);

    const server = cfg.webpack({ plugins: [] }, { dev: false, isServer: true, dir: '/app' });
    expect(server.plugins).toHaveLength(0);
    const dev = cfg.webpack({ plugins: [] }, { dev: true, isServer: false, dir: '/app' });
    expect(dev.plugins).toHaveLength(0);
    const edge = cfg.webpack({ plugins: [] }, { dev: false, isServer: false, nextRuntime: 'edge', dir: '/app' });
    expect(edge.plugins).toHaveLength(0);
  });

  it('release: opção > CRASHLENS_RELEASE > VERCEL_GIT_COMMIT_SHA', () => {
    expect(resolveRelease({ release: 'a' }, { CRASHLENS_RELEASE: 'b' })).toBe('a');
    expect(resolveRelease({}, { CRASHLENS_RELEASE: 'b', VERCEL_GIT_COMMIT_SHA: 'c' })).toBe('b');
    expect(resolveRelease({}, { VERCEL_GIT_COMMIT_SHA: 'c' })).toBe('c');
  });
});

describe('CrashLensSourcemapPlugin', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('avisa e ignora sem API key', async () => {
    const warn = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await new CrashLensSourcemapPlugin({ release: 'r' }, '/x', {}, warn).upload();
    expect(warn).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('envia com urlPath /_next/static e apaga os .map', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cl-next-'));
    await fs.mkdir(path.join(dir, 'chunks'), { recursive: true });
    const map = path.join(dir, 'chunks', 'main-abc.js.map');
    await fs.writeFile(map, '{}');
    const fetchMock = vi.fn(async (_u: string, init: any) => {
      expect((init.body as FormData).getAll('urlPath')).toEqual(['/_next/static/chunks/main-abc.js']);
      return new Response(JSON.stringify({ uploaded: 1, files: [] }), { status: 201 });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await new CrashLensSourcemapPlugin({}, dir, { CRASHLENS_API_KEY: 'k', VERCEL_GIT_COMMIT_SHA: 'sha' }, vi.fn()).upload();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(fs.access(map)).rejects.toBeTruthy();
    await fs.rm(dir, { recursive: true, force: true });
  });
});
