import { uploadSourcemaps } from './upload';

export interface ParsedArgs {
  command: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set(['delete-after', 'help']);

export function parseArgs(argv: string[]): ParsedArgs {
  const command: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags[name] = a.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) flags[name] = true;
      else flags[name] = argv[++i] ?? '';
    } else {
      command.push(a);
    }
  }
  return { command, flags };
}

const HELP = `CrashLens CLI

Uso:
  crashlens sourcemaps upload --release <r> --dir <buildDir> [opções]

Opções:
  --release <r>       Release (igual ao enviado pelo SDK nos eventos)
  --dir <dir>         Diretório de build com os arquivos *.map
  --url-prefix <p>    Prefixo da URL pública dos JS (padrão "/")
  --api-key <key>     API key (ou env CRASHLENS_API_KEY)
  --base-url <url>    URL da API (ou env CRASHLENS_BASE_URL)
  --delete-after      Remove os .map após o upload
`;

/** Executa o CLI; retorna o exit code. */
export async function run(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
  out: (m: string) => void = (m) => console.log(m),
  err: (m: string) => void = (m) => console.error(m),
  fetchImpl?: typeof fetch,
): Promise<number> {
  const { command, flags } = parseArgs(argv);
  if (flags.help || command.length === 0) {
    out(HELP);
    return command.length === 0 && !flags.help ? 1 : 0;
  }
  if (command[0] !== 'sourcemaps' || command[1] !== 'upload') {
    err(`Comando desconhecido: ${command.join(' ')}\n${HELP}`);
    return 1;
  }
  const str = (v: string | boolean | undefined) => (typeof v === 'string' && v ? v : undefined);
  const release = str(flags.release);
  const dir = str(flags.dir);
  const apiKey = str(flags['api-key']) ?? env.CRASHLENS_API_KEY;
  const baseUrl = str(flags['base-url']) ?? env.CRASHLENS_BASE_URL;
  if (!release) return (err('Erro: --release é obrigatório'), 1);
  if (!dir) return (err('Erro: --dir é obrigatório'), 1);
  if (!apiKey) return (err('Erro: informe --api-key ou a env CRASHLENS_API_KEY'), 1);

  try {
    const r = await uploadSourcemaps({
      apiKey,
      release,
      dir,
      baseUrl,
      urlPrefix: str(flags['url-prefix']) ?? '/',
      deleteAfter: flags['delete-after'] === true,
      fetch: fetchImpl,
      log: out,
    });
    out(`Resumo: ${r.uploaded} enviado(s), ${r.failed} falha(s)${r.deleted ? `, ${r.deleted} removido(s)` : ''}`);
    for (const e of r.errors) err(e);
    return r.failed > 0 || r.errors.length > 0 ? 1 : 0;
  } catch (e) {
    err(`Erro: ${(e as Error).message}`);
    return 1;
  }
}

