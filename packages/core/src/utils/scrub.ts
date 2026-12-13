import type { Breadcrumb } from '../types';

export const FILTERED = '[Filtered]';

/** Chaves sensíveis filtradas por padrão (comparação case-insensitive, igualdade exata). */
export const DEFAULT_DENY_KEYS: readonly string[] = [
  'password',
  'passwd',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'cookie',
  'set-cookie',
  'api_key',
  'apikey',
  'cvv',
  'card',
  'cpf',
  'session',
  'x-api-key',
  'auth_token',
  'id_token',
  'private_key',
  'client_secret',
  'card_number',
  'credit_card',
  'pin',
];

const MAX_DEPTH = 8;

/** Normaliza para comparação: minúsculas; "-" e "_" são equivalentes. */
function norm(key: string): string {
  return key.toLowerCase().replace(/-/g, '_');
}

export function buildDenySet(extra?: string[]): Set<string> {
  return new Set([...DEFAULT_DENY_KEYS, ...(extra ?? [])].map(norm));
}

export function isSensitiveKey(key: string, deny: Set<string>): boolean {
  return deny.has(norm(key));
}

/** Copia profunda substituindo valores de chaves sensíveis por "[Filtered]". */
export function scrubValue(value: unknown, deny: Set<string>, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return value;
  if (seen.has(value as object)) return '[Circular]';
  seen.add(value as object);
  let out: unknown;
  if (Array.isArray(value)) {
    out = value.map((v) => scrubValue(v, deny, depth + 1, seen));
  } else if (value instanceof Date || value instanceof Error) {
    out = value;
  } else {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      res[k] = isSensitiveKey(k, deny) ? FILTERED : scrubValue(v, deny, depth + 1, seen);
    }
    out = res;
  }
  seen.delete(value as object);
  return out;
}

export function scrubObject(
  value: Record<string, unknown> | undefined,
  deny: Set<string>,
): Record<string, unknown> | undefined {
  if (!value) return value;
  return scrubValue(value, deny) as Record<string, unknown>;
}

/** Substitui valores de query-string de chaves sensíveis em uma URL (ou texto contendo URLs). */
export function scrubUrl(url: string | undefined, deny: Set<string>): string | undefined {
  if (!url || url.indexOf('?') === -1) return url;
  return url.replace(/([?&;])([^=&#\s;]+)=([^&#\s;]*)/g, (m, sep: string, key: string) => {
    let decoded = key;
    try {
      decoded = decodeURIComponent(key);
    } catch {
      // mantém a chave crua
    }
    return isSensitiveKey(decoded, deny) ? `${sep}${key}=${encodeURIComponent(FILTERED)}` : m;
  });
}

/** `context` é uma string; se for JSON, filtra as chaves sensíveis. */
export function scrubContext(context: string | undefined, deny: Set<string>): string | undefined {
  if (!context) return context;
  const t = context.trim();
  if (t[0] !== '{' && t[0] !== '[') return context;
  try {
    return JSON.stringify(scrubValue(JSON.parse(t), deny));
  } catch {
    return context;
  }
}

export function scrubBreadcrumbs(list: Breadcrumb[], deny: Set<string>): Breadcrumb[] {
  return list.map((b) => {
    const out: Breadcrumb = { ...b, message: scrubUrl(b.message, deny) ?? b.message };
    if (b.data) {
      const data = scrubValue(b.data, deny) as Record<string, unknown>;
      for (const [k, v] of Object.entries(data)) {
        if (typeof v === 'string' && v.indexOf('?') !== -1 && /url|to|from/i.test(k)) data[k] = scrubUrl(v, deny);
      }
      out.data = data;
    }
    return out;
  });
}
