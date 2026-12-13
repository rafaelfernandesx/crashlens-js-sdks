# Changelog

## 0.4.0 (2026-12-13)

- `@crashlensorg/core` e `@crashlensorg/node`: cron check-ins (heartbeat). Novos `checkIn({ token, status: 'start'|'ok'|'fail', output? })` e `withCheckIn(token, fn)` (start -> ok/fail, relança o erro) e os métodos `client.checkIn` / `client.withCheckIn`, que usam a baseUrl do SDK. Nunca lançam erro por falha de rede; saída de `fail` truncada em 10 KB.
- Novo pacote `@crashlensorg/cli` (bin `crashlens`): `crashlens sourcemaps upload --release --dir [--url-prefix] [--api-key] [--base-url] [--delete-after]`; também exporta `uploadSourcemaps()` como biblioteca.
- `@crashlensorg/nextjs`: `withCrashLens` agora ativa source maps (`productionBrowserSourceMaps` + `hidden-source-map` no cliente), envia `.next/static/**/*.map` após o build de produção e os remove (`deleteSourcemapsAfterUpload`, padrão `true`). Release via opção, `CRASHLENS_RELEASE` ou `VERCEL_GIT_COMMIT_SHA`.
- `@crashlensorg/core`: filtro de PII ativado por padrão. Valores de chaves sensíveis (password, token, authorization, cookie, api_key, cpf, cvv, session, ...) em `extra`, `tags`, `context` e breadcrumbs viram `[Filtered]`, assim como query-strings sensíveis em `url` e URLs de breadcrumbs. Roda antes do `beforeSend`.
- Novas opções `sendDefaultPii` (padrão `false`) e `denyKeys`.
- `@crashlensorg/browser`: testes para `window.onerror`, `unhandledrejection` e breadcrumb de `fetch` (happy-dom).
- `@crashlensorg/core`: interface `QueueStorage` (`load`/`save`, padrão sem persistência) para persistir a fila; `EventQueue` restaura eventos ao iniciar (descarta com mais de 24h, deduplica por `eventId`), grava o instantâneo (fila + em voo) a cada mudança e ganhou `flushKeepalive()` (lote único <= ~60 KB). Novas opções `queueStorage`, `maxStoredAgeMs` e `isOnline`; novo `client.flushOnExit()`. Node/servidor continuam em memória.
- `@crashlensorg/browser`: persistência offline em `localStorage` (opção `offlinePersistence`, padrão `true`). Chave `crashlens:queue:v1:<hash da apiKey>` (a apiKey nunca é gravada), teto ~1 MB descartando os mais antigos, erros de cota/Safari modo privado ignorados. Flush com `fetch` + `keepalive` em `pagehide` e `visibilitychange` (hidden); sem envio quando `navigator.onLine` é falso, com flush no evento `online`.
