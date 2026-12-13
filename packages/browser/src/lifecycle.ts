import type { CrashLens } from '@crashlensorg/core';

/**
 * Flush de saída em pagehide / visibilitychange→hidden (fetch com keepalive, ≤ ~60 KB; o resto
 * fica persistido) e flush ao voltar a ficar online.
 */
export function instrumentLifecycleFlush(client: CrashLens): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const onExit = () => {
    void client.flushOnExit().catch(() => undefined);
  };
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onExit();
  };
  const onOnline = () => {
    void client.flush().catch(() => undefined);
  };

  window.addEventListener('pagehide', onExit);
  window.addEventListener('online', onOnline);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('pagehide', onExit);
    window.removeEventListener('online', onOnline);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
  };
}
