import { sha256Hex, type QueueStorage, type StoredEvent } from '@crashlensorg/core';

/** Teto de bytes (aprox.) guardados no localStorage; ao exceder, descarta os mais antigos. */
export const MAX_STORED_BYTES = 1_000_000;
const KEY_PREFIX = 'crashlens:queue:v1:';

/** Chave por apiKey: usa apenas um hash truncado, nunca a chave em si. */
export function storageKeyFor(apiKey: string): string {
  return KEY_PREFIX + sha256Hex(apiKey).slice(0, 16);
}

function getLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined; // acesso bloqueado (cookies desativados, iframe sandbox)
  }
}

/**
 * Persistência da fila em localStorage. Síncrona e à prova de falhas: qualquer erro de acesso
 * ou de cota (Safari modo privado, storage cheio) é engolido — nunca lança.
 */
export class LocalStorageQueueStorage implements QueueStorage {
  private readonly key: string;

  constructor(apiKey: string, private readonly maxBytes = MAX_STORED_BYTES) {
    this.key = storageKeyFor(apiKey);
  }

  load(): StoredEvent[] {
    try {
      const raw = getLocalStorage()?.getItem(this.key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  save(events: StoredEvent[]): void {
    const ls = getLocalStorage();
    if (!ls) return;
    try {
      if (events.length === 0) {
        ls.removeItem(this.key);
        return;
      }
      let list = events;
      let json = JSON.stringify(list);
      // descarta os mais antigos até caber (comprimento de string ~ bytes; conservador p/ UTF-16)
      while (list.length > 1 && json.length > this.maxBytes) {
        list = list.slice(Math.max(1, Math.ceil(list.length * 0.1)));
        json = JSON.stringify(list);
      }
      try {
        ls.setItem(this.key, json);
      } catch {
        // cota excedida: tenta de novo com metade dos mais novos; se ainda falhar, desiste
        try {
          ls.setItem(this.key, JSON.stringify(list.slice(Math.floor(list.length / 2))));
        } catch {
          try {
            ls.removeItem(this.key);
          } catch {
            // ignora
          }
        }
      }
    } catch {
      // ignora
    }
  }
}
