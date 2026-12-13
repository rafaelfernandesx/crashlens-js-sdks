import * as path from 'node:path';

/** Configuração do Next.js (type estrutural para não depender da versão do Next). */
export type NextConfigLike = Record<string, any>;

export interface WithCrashLensOptions {
  /** Desabilita a injeção automática de instrumentação (reservado). */
  disableInstrumentation?: boolean;
  /** API key para o upload (padrão: env CRASHLENS_API_KEY). */
  apiKey?: string;
  /** Release; deve ser igual ao `release` enviado nos eventos (padrão: env CRASHLENS_RELEASE ou VERCEL_GIT_COMMIT_SHA). */
  release?: string;
  /** URL base da API (padrão: env CRASHLENS_BASE_URL ou o default do SDK). */
  baseUrl?: string;
  /** Remove os `.map` de `.next/static` após o upload (padrão: true). */
  deleteSourcemapsAfterUpload?: boolean;
  /** Desliga o upload de source maps (a config de sourcemaps ainda é aplicada). */
  disableSourcemapUpload?: boolean;
}

type Env = Record<string, string | undefined>;

export function resolveRelease(options: WithCrashLensOptions, env: Env = process.env): string | undefined {
  return options.release ?? env.CRASHLENS_RELEASE ?? env.VERCEL_GIT_COMMIT_SHA ?? undefined;
}

/**
 * Envolve a configuração do Next.js.
 *
 * - Ativa `productionBrowserSourceMaps` e força `devtool: 'hidden-source-map'` nos bundles do cliente
 *   (gera os `.map` sem a referência `//# sourceMappingURL` nos JS).
 * - Após o build de produção do cliente, envia `.next/static/**\/*.map` ao CrashLens
 *   (urlPath `/_next/static/...`) e remove os `.map` (opção `deleteSourcemapsAfterUpload`).
 *
 * Por que um plugin webpack (hook `afterEmit` do compiler do cliente) e não só um `postbuild`:
 * funciona com `next build` sem passo extra no CI/Vercel e roda quando os arquivos já foram gravados.
 * Limitação: o Turbopack (`next build --turbopack`) não executa plugins webpack; nesse caso use
 * `crashlens sourcemaps upload --dir .next/static --url-prefix /_next/static --release $RELEASE --delete-after`
 * como script `postbuild`.
 *
 * Uso: module.exports = withCrashLens({ reactStrictMode: true }, { release: process.env.GIT_SHA });
 */
export function withCrashLens(config: NextConfigLike = {}, options: WithCrashLensOptions = {}): NextConfigLike {
  const userWebpack = config.webpack;
  return {
    ...config,
    productionBrowserSourceMaps: true,
    webpack(webpackConfig: any, ctx: any) {
      const result = typeof userWebpack === 'function' ? userWebpack(webpackConfig, ctx) ?? webpackConfig : webpackConfig;
      const isClient = ctx && !ctx.isServer && !ctx.nextRuntime;
      if (!ctx || ctx.dev || !isClient) return result;

      result.devtool = 'hidden-source-map';
      result.plugins = result.plugins ?? [];
      result.plugins.push(
        new CrashLensSourcemapPlugin(options, path.join(ctx.dir ?? process.cwd(), ctx.config?.distDir ?? config.distDir ?? '.next', 'static')),
      );
      return result;
    },
  };
}

/** Plugin webpack (compiler do cliente, somente produção). Exportado para testes. */
export class CrashLensSourcemapPlugin {
  constructor(
    private readonly options: WithCrashLensOptions,
    private readonly staticDir: string,
    private readonly env: Env = process.env,
    private readonly warn: (m: string) => void = (m) => console.warn(m),
  ) {}

  apply(compiler: any): void {
    compiler.hooks.afterEmit.tapPromise('CrashLensSourcemapPlugin', async () => {
      await this.upload();
    });
  }

  async upload(): Promise<void> {
    const o = this.options;
    if (o.disableSourcemapUpload) return;
    const apiKey = o.apiKey ?? this.env.CRASHLENS_API_KEY;
    const release = resolveRelease(o, this.env);
    if (!apiKey) {
      this.warn('[crashlens] CRASHLENS_API_KEY não definida: upload de source maps ignorado.');
      return;
    }
    if (!release) {
      this.warn('[crashlens] release não definida (opção release, CRASHLENS_RELEASE ou VERCEL_GIT_COMMIT_SHA): upload de source maps ignorado.');
      return;
    }
    try {
      const { uploadSourcemaps } = await import('@crashlensorg/cli');
      const r = await uploadSourcemaps({
        apiKey,
        release,
        dir: this.staticDir,
        urlPrefix: '/_next/static',
        baseUrl: o.baseUrl ?? this.env.CRASHLENS_BASE_URL,
        deleteAfter: o.deleteSourcemapsAfterUpload !== false,
      });
      if (r.failed > 0 || r.errors.length > 0) {
        // Não derruba o build; os .map que falharam permanecem em disco.
        this.warn(`[crashlens] upload de source maps com falhas: ${r.errors.join('; ')}`);
      } else {
        console.log(`[crashlens] ${r.uploaded} source map(s) enviado(s) (release ${release}).`);
      }
    } catch (e) {
      this.warn(`[crashlens] falha no upload de source maps: ${(e as Error).message}`);
    }
  }
}
