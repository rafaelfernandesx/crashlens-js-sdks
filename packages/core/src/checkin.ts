/**
 * Cron check-ins (heartbeat monitors): o job avisa o CrashLens quando começa, termina ou falha.
 * Os endpoints são públicos (`/checkins/:token`); o token é o segredo — nenhuma API key é enviada.
 */
export const DEFAULT_BASE_URL = 'https://apicrashlens.laziv.com/api';
const MAX_OUTPUT_BYTES = 10 * 1024;

export type CheckInStatus = 'start' | 'ok' | 'fail';

export interface CheckInOptions {
  /** Token de ping do monitor heartbeat (mostrado no painel). */
  token: string;
  status?: CheckInStatus;
  /** Saída/erro anexado em `fail` (truncado em 10 KB). */
  output?: string;
  /** URL base da API (padrão: a mesma do SDK). */
  baseUrl?: string;
  timeoutMs?: number;
  /** fetch customizado (testes). */
  fetch?: typeof fetch;
}

/** Envia um ping. Nunca lança: devolve true se a API respondeu 2xx. */
export async function checkIn(opts: CheckInOptions): Promise<boolean> {
  const status = opts.status ?? 'ok';
  const base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const url = `${base}/checkins/${encodeURIComponent(opts.token)}${status === 'ok' ? '' : `/${status}`}`;
  const doFetch = opts.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
  try {
    const hasBody = status === 'fail' && !!opts.output;
    const res = await doFetch(url, {
      method: hasBody ? 'POST' : 'GET',
      ...(hasBody && { body: truncate(opts.output!), headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
      signal: controller.signal,
    });
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function truncate(text: string): string {
  return text.length > MAX_OUTPUT_BYTES ? text.slice(0, MAX_OUTPUT_BYTES) : text;
}

export type WithCheckInOptions = Omit<CheckInOptions, 'token' | 'status' | 'output'>;

/**
 * Executa `fn` avisando start -> ok (ou fail, com a mensagem do erro, e relança o erro).
 * Falhas de rede nos pings nunca afetam o job.
 */
export async function withCheckIn<T>(token: string, fn: () => T | Promise<T>, opts: WithCheckInOptions = {}): Promise<T> {
  await checkIn({ ...opts, token, status: 'start' });
  try {
    const result = await fn();
    await checkIn({ ...opts, token, status: 'ok' });
    return result;
  } catch (err) {
    const output = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : String(err);
    await checkIn({ ...opts, token, status: 'fail', output });
    throw err;
  }
}
