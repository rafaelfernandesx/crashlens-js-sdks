# CrashLens JS / TS SDKs

SDKs oficiais de monitoramento de erros para JavaScript e TypeScript, publicados no npm sob o escopo **`@crashlensorg`**.

## 📦 Pacotes

| Pacote | Descrição | Depende de |
| --- | --- | --- |
| [`@crashlensorg/core`](packages/core) | Núcleo compartilhado: tipos, transporte, fila, escopo e sessões | — |
| [`@crashlensorg/node`](packages/node) | SDK para Node.js: `uncaughtException`, `unhandledRejection`, middleware HTTP e contexto de requisição | `core` |
| [`@crashlensorg/browser`](packages/browser) | SDK para browser: `window.onerror`, `unhandledrejection`, fetch/XHR, breadcrumbs e info de dispositivo web | `core` |
| [`@crashlensorg/react`](packages/react) | Integração com React: `ErrorBoundary`, `withErrorBoundary`, `useErrorHandler` e `CrashLensProvider` | `browser` |
| [`@crashlensorg/nestjs`](packages/nestjs) | Integração com NestJS: módulo, filtro global de exceções e interceptor HTTP | `node` |
| [`@crashlensorg/cli`](packages/cli) | CLI `crashlens` para upload de source maps | — |
| [`@crashlensorg/nextjs`](packages/nextjs) | Integração com Next.js: instrumentação server/client, error boundaries, API routes e upload de source maps | `node`, `react`, `cli` |

> **Atenção:** os pacotes referenciam as dependências internas com **versões exatas** (ex.: `"@crashlensorg/core": "0.3.1"`; versões atuais: todos os pacotes em `0.3.1`). Por isso, a ordem de publicação **importa** — sempre publique as dependências antes dos dependentes.

---

## 🚀 Começando

A instalação depende do pacote que você quer usar:

```bash
# Node.js
npm install @crashlensorg/node

# Browser / React
npm install @crashlensorg/browser          # só browser
npm install @crashlensorg/react            # browser + React

# NestJS
npm install @crashlensorg/nestjs

# Next.js
npm install @crashlensorg/nextjs
```

### Node.js

```ts
import { initNode } from '@crashlensorg/node';

const crashlens = initNode({
  apiKey: 'cl_live_xxxxxxxx',
  baseUrl: 'https://apicrashlens.laziv.com/api',
  environment: 'production',
});

// captura automática de uncaughtException / unhandledRejection
```

### React (browser)

```tsx
import { CrashLensProvider, ErrorBoundary } from '@crashlensorg/react';

<CrashLensProvider apiKey="cl_live_xxxxxxxx" baseUrl="https://apicrashlens.laziv.com/api">
  <ErrorBoundary fallback={<h1>Erro</h1>}>
    <App />
  </ErrorBoundary>
</CrashLensProvider>
```

### NestJS

```ts
import { Module } from '@nestjs/common';
import { CrashLensModule } from '@crashlensorg/nestjs';

@Module({
  imports: [
    CrashLensModule.forRoot({
      apiKey: 'cl_live_xxxxxxxx',
      baseUrl: 'https://apicrashlens.laziv.com/api',
      globalFilter: true,
      globalInterceptor: true,
    }),
  ],
})
export class AppModule {}
```

**Opções (`CrashLensModule.forRoot`)**

| Opção | Padrão | Descrição |
| --- | --- | --- |
| `captureStatus` | `status >= 500` | `(status) => boolean`. HttpExceptions cujo status não passa **não** são capturadas (400/401/403/404 ficam de fora). Erros que não são `HttpException` contam como 500. |
| `resolveUser` | `req.user.id / userId / sub` | `(req) => { id, email?, username? } \| null`. Usuário anexado aos eventos. |
| `release` | `CRASHLENS_RELEASE`, depois `GIT_SHA` | |
| `environment` | `CRASHLENS_ENVIRONMENT`, depois `NODE_ENV` | |
| `enableGlobalHandlers` | `true` | `uncaughtException` / `unhandledRejection`. |
| `isolateRequestScope` | `true` | Cada request HTTP roda num escopo isolado (middleware registrado para todas as rotas). |

Cada evento capturado leva método, **padrão da rota** (ex.: `/users/:id`), request id (`x-request-id` ou `req.requestId`) e o usuário. Body, cookies e `Authorization` nunca são enviados.

Só o **filtro** captura erros; o `CrashLensInterceptor` apenas adiciona o breadcrumb HTTP. Usando o interceptor sem o filtro, nada é enviado.

**Já tem um filtro global próprio?** Desligue o filtro do módulo e chame o helper dentro do seu `catch()` (mesmo filtro de status e mesmo contexto de request; nunca lança):

```ts
CrashLensModule.forRoot({ apiKey: '...', globalFilter: false });

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly crashLens: CrashLensService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    this.crashLens.captureHttpException(exception, host);
    // ... sua resposta de erro atual
  }
}
```

### Next.js

```ts
// instrumentation.ts
export async function register() {
  const { initNextServer } = await import('@crashlensorg/nextjs/server');
  initNextServer({ apiKey: process.env.CRASHLENS_API_KEY! });
}
```

```tsx
// app/layout.tsx
import { CrashLensProvider } from '@crashlensorg/nextjs/browser';
// <CrashLensProvider apiKey="...">…</CrashLensProvider>
```

```ts
// instrumentation.ts — erros de render/route handlers/server actions (Next 15/16)
export async function register() {
  const { initNextServer } = await import('@crashlensorg/nextjs/server');
  initNextServer({ apiKey: process.env.CRASHLENS_API_KEY! });
}

export { captureRequestError as onRequestError } from '@crashlensorg/nextjs/server';
```

`captureRequestError` envia tags `routePath`, `routeType`, `routerKind`, o método e o path (sem query); headers nunca, exceto o `x-request-id` se existir.

```tsx
// app/global-error.tsx (ou error.tsx)
'use client';
import { useEffect } from 'react';
import { captureBoundaryError } from '@crashlensorg/nextjs/browser';

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => captureBoundaryError(error), [error]); // registra também error.digest
  return <html><body><h1>Algo deu errado</h1></body></html>;
}
```

Variáveis de ambiente: `release` ← `CRASHLENS_RELEASE` / `NEXT_PUBLIC_CRASHLENS_RELEASE`; `environment` ← `CRASHLENS_ENVIRONMENT` / `NEXT_PUBLIC_CRASHLENS_ENVIRONMENT`, depois `NODE_ENV`.

### Source maps (stack traces desminificados)

O pacote `@crashlensorg/cli` envia os `.map` ao CrashLens (`POST /symbols`). A `release` deve ser **igual** à enviada pelo SDK nos eventos.

```bash
npx @crashlensorg/cli sourcemaps upload --release 1.4.2 --dir dist --url-prefix /assets   [--api-key ... | env CRASHLENS_API_KEY] [--base-url ... | env CRASHLENS_BASE_URL] [--delete-after]
```

O `urlPath` de cada mapa é o caminho relativo ao `--dir` (sem `.map`) com o `--url-prefix` (ex.: `dist/main-abc.js.map` com prefixo `/assets` -> `/assets/main-abc.js`). Envio em lotes (20 arquivos / ~90 MB); código de saída != 0 em falha. A API key nunca é impressa.

**Next.js:** `withCrashLens` faz tudo no `next build` (webpack, cliente, produção): liga `productionBrowserSourceMaps`, usa `hidden-source-map`, envia `.next/static/**/*.map` com urlPath `/_next/static/...` e apaga os `.map` (para não ficarem públicos).

```js
// next.config.js
const { withCrashLens } = require('@crashlensorg/nextjs');
module.exports = withCrashLens({ reactStrictMode: true }, {
  release: process.env.GITHUB_SHA,          // ou env CRASHLENS_RELEASE / VERCEL_GIT_COMMIT_SHA
  deleteSourcemapsAfterUpload: true,        // padrão
});
```

Sem `CRASHLENS_API_KEY` (ou em dev) o upload é ignorado com um aviso. O Turbopack não executa plugins webpack: nesse caso use um `postbuild`:
`crashlens sourcemaps upload --dir .next/static --url-prefix /_next/static --release $GITHUB_SHA --delete-after`.

GitHub Actions:

```yaml
- run: npm run build
  env:
    CRASHLENS_API_KEY: ${{ secrets.CRASHLENS_API_KEY }}
    CRASHLENS_RELEASE: ${{ github.sha }}
# ou, para apps não-Next:
- run: npx @crashlensorg/cli sourcemaps upload --release ${{ github.sha }} --dir dist --delete-after
  env:
    CRASHLENS_API_KEY: ${{ secrets.CRASHLENS_API_KEY }}
```

### Privacidade: filtro de dados sensíveis (PII)

Por padrão, o `core` filtra dados sensíveis **antes** do `beforeSend`: valores de chaves como `password`, `passwd`, `secret`, `token`, `access_token`, `refresh_token`, `authorization`, `cookie`, `set-cookie`, `api_key`, `apikey`, `cvv`, `card`, `cpf` e `session` (comparação case-insensitive, em qualquer nível) viram `"[Filtered]"` em `extra`, `tags`, `context` (quando JSON) e `data` dos breadcrumbs. Na query-string de `url` e das URLs em breadcrumbs, os valores dessas chaves também são substituídos.

| Opção | Padrão | Descrição |
| --- | --- | --- |
| `sendDefaultPii` | `false` | `true` desativa o filtro padrão. |
| `denyKeys` | `[]` | Chaves extras (case-insensitive) a filtrar, somadas à lista padrão. |

```ts
initNode({ apiKey: '...', denyKeys: ['ssn', 'x-internal-auth'] });
```

### Cron check-ins (heartbeat)

Crie um monitor do tipo "Cron / heartbeat" em Uptime no painel e copie o token de ping. O CrashLens abre um incidente (e alerta) se o job não rodar no prazo, falhar ou passar do tempo máximo.

```ts
import { withCheckIn, checkIn } from '@crashlensorg/node';

// start -> ok (ou fail com a mensagem do erro, que é relançado)
await withCheckIn(process.env.CRASHLENS_CHECKIN_TOKEN!, async () => {
  await runBackup();
});

// ou manualmente
await checkIn({ token, status: 'start' });
await checkIn({ token, status: 'fail', output: 'disco cheio' }); // 'ok' é o padrão
```

Com um cliente iniciado, `client.withCheckIn(token, fn)` e `client.checkIn({ token })` usam a mesma `baseUrl` do SDK. Os pings nunca lançam erro nem afetam o job. Sem SDK: `curl -fsS https://apicrashlens.laziv.com/api/checkins/<token>` (também `/start` e `/fail`).

### Persistência offline (browser)

No browser a fila é gravada em `localStorage` e reenviada no próximo carregamento, então eventos não se perdem ao fechar a aba ou ao ficar offline.

- Chave `crashlens:queue:v1:<hash da apiKey>` (a apiKey nunca é gravada); no máximo ~1 MB, descartando os mais antigos; eventos com mais de 24h são descartados ao carregar; duplicados por `eventId` são ignorados (o servidor também é idempotente por `eventId`). Erros de storage (cota, Safari modo privado) são silenciosos.
- Em `pagehide` e `visibilitychange` para `hidden`, envia um lote de até ~60 KB com `fetch(..., { keepalive: true })` (o header `x-api-key` é obrigatório, então não usa `sendBeacon`). O que não couber continua persistido.
- Com `navigator.onLine === false` nada é enviado; ao disparar `online`, faz flush.
- Os eventos persistidos já passaram pelo filtro de PII.

| Opção | Padrão | Descrição |
| --- | --- | --- |
| `offlinePersistence` | `true` (browser) | `false` desativa persistência, flush de saída e checagem de `navigator.onLine`. |
| `maxStoredAgeMs` | `86400000` | Idade máxima dos eventos restaurados. |
| `queueStorage` | `localStorage` (browser) / nenhum | Implementação própria de `QueueStorage { load(); save(events) }`. |

### Agrupamento (fingerprint) e escopo por request

- O SDK **não envia mais fingerprint automático**: o servidor agrupa pelo tipo da exceção + frames do app. Passe `fingerprint: 'minha-chave'` em `captureException/captureMessage/captureEvent` apenas para um agrupamento customizado. (`computeEventHash` continua exportado, mas está *deprecated*.)
- No Node, `runWithScope(fn)` / `withIsolationScope(fn)` (de `@crashlensorg/node`) roda `fn` com um escopo clonado do global, via `AsyncLocalStorage`: `setUser`, `setTag`, `setExtra` e `addBreadcrumb` afetam só esse escopo e as capturas leem o escopo corrente. `crashlensMiddleware` e o módulo NestJS já fazem isso por request. Fora de um escopo isolado, o escopo continua global. O browser mantém o escopo global.

---

## 🛠️ Desenvolvimento

O monorepo usa **npm workspaces**. Rode os comandos a partir da raiz (`js-sdks/`).

| Comando | Descrição |
| --- | --- |
| `npm install` | Instala as dependências de todos os pacotes |
| `npm run build` | Compila todos os pacotes (CJS + ESM + tipos) com `tsup` |
| `npm run test` | Executa os testes com `vitest` |
| `npm run typecheck` | Roda `tsc --noEmit` em todos os pacotes |

> **⚠️ Ordem de build:** `npm run build` descoberta os workspaces em ordem. Se o DTS de `nestjs`/`nextjs` falhar, é porque `node` ainda não tinha sido compilado. Nesse caso, builda explicitamente em ordem:
>
> ```bash
> npm run build -w @crashlensorg/core
> npm run build -w @crashlensorg/node
> npm run build -w @crashlensorg/browser
> npm run build -w @crashlensorg/react
> npm run build -w @crashlensorg/nestjs
> npm run build -w @crashlensorg/nextjs
> ```

Cada pacote gera `dist/` com:

- `index.js` — CommonJS
- `index.mjs` — ESM
- `index.d.ts` / `index.d.mts` — tipos TypeScript

O `files` de cada `package.json` é `["dist"]`, então **apenas** o conteúdo de `dist/` é publicado.

---

## 📦 Publicando no npm

### Pré-requisitos

1. **Login** no npm:
   ```bash
   npm login
   ```
2. Confirme quem está logado:
   ```bash
   npm whoami
   ```
   > ⚠️ Você precisa ser membro da organização **`crashlensorg`** no npm para publicar no escopo `@crashlensorg`.

3. **Build** todos os pacotes antes de publicar:
   ```bash
   npm run build
   ```

### Publicação inicial (primeira vez)

Os pacotes já vêm com `"publishConfig": { "access": "public" }` em cada `package.json`, então a primeira publicação do escopo usa `--access public`:

```bash
# 1. core (não depende de ninguém)
npm publish -w @crashlensorg/core --access public

# 2. node e browser (dependem só do core)
npm publish -w @crashlensorg/node --access public
npm publish -w @crashlensorg/browser --access public

# 3. react (depende do browser)
npm publish -w @crashlensorg/react --access public

# 4. nestjs (depende do node)
npm publish -w @crashlensorg/nestjs --access public

# 5. cli (sem dependências)
npm publish -w @crashlensorg/cli

# 6. nextjs (depende de node + react + cli)
npm publish -w @crashlensorg/nextjs --access public
```

> **⚠️ Ordem é obrigatória:** como as dependências internas usam versões exatas, publicar um dependente antes da dependência quebra a instalação de quem consumir.

### Publicando uma nova versão (atualização)

1. **Bump de versão** nos pacotes afetados:
   ```bash
   # patch (0.3.1 → 0.3.2)
   npm version patch -w @crashlensorg/core

   # minor (0.3.1 → 0.4.0)
   npm version minor -w @crashlensorg/core

   # major (0.3.1 → 1.0.0)
   npm version major -w @crashlensorg/core
   ```

2. Se o pacote em questão é uma **dependência interna** (ex.: `core`), **atualize a versão exata** nos `package.json` dos dependentes e faça o bump deles também:
   ```bash
   # ex.: core subiu para 0.3.2 → atualize node/browser/react... e bumpeie-os
   npm version patch -w @crashlensorg/node -w @crashlensorg/browser
   ```

3. **Build** e **publique na ordem**:
   ```bash
   npm run build
   npm publish -w @crashlensorg/core
   npm publish -w @crashlensorg/node
   npm publish -w @crashlensorg/browser
   npm publish -w @crashlensorg/react
   npm publish -w @crashlensorg/nestjs
   npm publish -w @crashlensorg/nextjs
   ```

### Publicando prerelease (beta/rc)

```bash
# em cada pacote, ajuste a versão e o dist-tag
npm version 0.4.0-beta.0 -w @crashlensorg/core
npm publish -w @crashlensorg/core --tag beta
```

### Verificando o que foi publicado

```bash
npm view @crashlensorg/core version
npm view @crashlensorg/core versions
npm view @crashlensorg/core dist-tags
```

---

## 📁 Estrutura

```
js-sdks/
├── package.json            # workspaces raiz
├── package-lock.json
├── README.md
└── packages/
    ├── core/               # @crashlensorg/core
    ├── node/               # @crashlensorg/node
    ├── browser/            # @crashlensorg/browser
    ├── react/              # @crashlensorg/react
    ├── nestjs/             # @crashlensorg/nestjs
    └── nextjs/             # @crashlensorg/nextjs
```

## 📄 Licença

MIT