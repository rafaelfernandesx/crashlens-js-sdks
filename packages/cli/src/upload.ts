import { promises as fs } from 'node:fs';
import * as path from 'node:path';

/** Mesmo padrão usado pelo SDK core. */
export const DEFAULT_BASE_URL = 'https://apicrashlens.laziv.com/api';

/** Limites do backend: 20 arquivos e 100 MB por requisição. */
export const MAX_FILES_PER_REQUEST = 20;
export const MAX_BYTES_PER_REQUEST = 100 * 1024 * 1024;
/** Margem de segurança sobre o limite de 100 MB (overhead multipart). */
const BATCH_BYTES_BUDGET = 90 * 1024 * 1024;

export interface SourcemapFile {
  /** Caminho absoluto do `.map` em disco. */
  filePath: string;
  /** Path URL do JS minificado ao qual o mapa pertence (ex.: /_next/static/chunks/main-abc.js). */
  urlPath: string;
  size: number;
}

export interface UploadSourcemapsOptions {
  apiKey: string;
  release: string;
  /** Diretório de build onde procurar `*.map`. */
  dir: string;
  /** Prefixo da URL pública (padrão "/"). */
  urlPrefix?: string;
  baseUrl?: string;
  /** Remove os `.map` após upload bem-sucedido. */
  deleteAfter?: boolean;
  /** Implementação de fetch (testes). */
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

export interface UploadResult {
  uploaded: number;
  failed: number;
  files: Array<{ name: string; id?: string }>;
  errors: string[];
  deleted: number;
}

/** Normaliza o prefixo: sempre começa com "/" e não termina com "/" (exceto raiz vazia). */
export function normalizeUrlPrefix(prefix = '/'): string {
  let p = prefix.trim().replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  return p.replace(/\/+$/, '');
}

/** Calcula o urlPath do JS a partir do `.map` (caminho relativo ao dir + prefixo, sem `.map`). */
export function computeUrlPath(relativeMapPath: string, urlPrefix = '/'): string {
  const rel = relativeMapPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.map$/, '');
  return `${normalizeUrlPrefix(urlPrefix)}/${rel}`;
}

/** Busca recursiva por `*.map` (ignora node_modules). */
export async function findSourcemaps(dir: string, urlPrefix = '/'): Promise<SourcemapFile[]> {
  const root = path.resolve(dir);
  const out: SourcemapFile[] = [];
  async function walk(current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.map')) {
        const stat = await fs.stat(full);
        out.push({
          filePath: full,
          urlPath: computeUrlPath(path.relative(root, full), urlPrefix),
          size: stat.size,
        });
      }
    }
  }
  await walk(root);
  out.sort((a, b) => a.urlPath.localeCompare(b.urlPath));
  return out;
}

/** Divide em lotes respeitando 20 arquivos e ~90 MB por requisição. */
export function chunkFiles<T extends { size: number }>(
  files: T[],
  maxFiles = MAX_FILES_PER_REQUEST,
  maxBytes = BATCH_BYTES_BUDGET,
): T[][] {
  const batches: T[][] = [];
  let cur: T[] = [];
  let bytes = 0;
  for (const f of files) {
    if (cur.length > 0 && (cur.length >= maxFiles || bytes + f.size > maxBytes)) {
      batches.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(f);
    bytes += f.size;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

function errorFor(status: number, body: string): string {
  if (status === 401 || status === 403) return `API key inválida ou sem permissão (HTTP ${status})`;
  if (status === 413) return 'Lote grande demais (HTTP 413)';
  return `HTTP ${status}${body ? `: ${body.slice(0, 200)}` : ''}`;
}

/**
 * Envia os source maps para `POST {baseUrl}/symbols` (type=sourcemap).
 * Nunca lança por falha de rede/HTTP: retorna `failed`/`errors`. Lança só para argumentos inválidos.
 */
export async function uploadSourcemaps(options: UploadSourcemapsOptions): Promise<UploadResult> {
  if (!options.apiKey) throw new Error('apiKey é obrigatória');
  if (!options.release) throw new Error('release é obrigatório');
  const doFetch = options.fetch ?? fetch;
  const log = options.log ?? (() => undefined);
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const result: UploadResult = { uploaded: 0, failed: 0, files: [], errors: [], deleted: 0 };

  const found = await findSourcemaps(options.dir, options.urlPrefix);
  if (found.length === 0) {
    log(`Nenhum arquivo .map encontrado em ${options.dir}`);
    return result;
  }

  const batches = chunkFiles(found);
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const form = new FormData();
    form.append('type', 'sourcemap');
    form.append('release', options.release);
    for (const f of batch) {
      const buf = await fs.readFile(f.filePath);
      form.append('files', new Blob([buf], { type: 'application/json' }), path.basename(f.filePath));
    }
    for (const f of batch) form.append('urlPath', f.urlPath);

    try {
      const res = await doFetch(`${baseUrl}/symbols`, {
        method: 'POST',
        headers: { 'X-API-Key': options.apiKey },
        body: form,
      });
      if (res.status === 201 || res.ok) {
        let body: { uploaded?: number; files?: Array<{ name: string; id?: string }> } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          /* corpo opcional */
        }
        result.uploaded += body.uploaded ?? batch.length;
        if (body.files) result.files.push(...body.files);
        log(`Lote ${i + 1}/${batches.length}: ${batch.length} arquivo(s) enviado(s)`);
        if (options.deleteAfter) {
          for (const f of batch) {
            try {
              await fs.unlink(f.filePath);
              result.deleted++;
            } catch (e) {
              result.errors.push(`Falha ao remover ${f.filePath}: ${(e as Error).message}`);
            }
          }
        }
      } else {
        const text = await res.text().catch(() => '');
        const msg = `Lote ${i + 1}/${batches.length}: ${errorFor(res.status, text)}`;
        result.failed += batch.length;
        result.errors.push(msg);
        log(msg);
      }
    } catch (e) {
      const msg = `Lote ${i + 1}/${batches.length}: erro de rede (${(e as Error).message})`;
      result.failed += batch.length;
      result.errors.push(msg);
      log(msg);
    }
  }
  return result;
}
