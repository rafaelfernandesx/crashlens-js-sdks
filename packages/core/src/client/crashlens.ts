import { CrashLensEvent } from '../event';
import { EventQueue, type QueueStorage } from '../queue/event-queue';
import { Scope, ScopeProvider } from '../scope';
import { SessionTracker } from '../session';
import { ITransport } from '../transport/transport';
import { FetchTransport } from '../transport/fetch-transport';
import { checkIn as sendCheckIn, withCheckIn as runWithCheckIn, type CheckInOptions, type WithCheckInOptions } from '../checkin';
import { buildDenySet, scrubBreadcrumbs, scrubContext, scrubObject, scrubUrl } from '../utils/scrub';
import type { Breadcrumb, CrashLensUser, DeviceInfo, EventHandler, Severity } from '../types';

export interface CrashOptions {
  /** API Key da plataforma (obrigatória). */
  apiKey: string;
  /** URL base da API CrashLens. */
  baseUrl?: string;
  /** Versão da rewrite do app (ex.: "v0.4.0"). */
  release?: string;
  /** Ambiente: "production", "staging", etc. */
  environment?: string;
  /** Versão do runtime (ex.: "v20.11.0"). */
  runtimeVersion?: string;
  /** Nome do runtime: "node", "browser", "flutter". */
  runtime?: string;
  /** Amostragem 0.0–1.0. */
  sampleRate?: number;
  /**
   * Se true, desativa o filtro padrão de dados sensíveis (PII). Padrão: false
   * (valores de chaves como password, token, authorization, cookie... viram "[Filtered]").
   */
  sendDefaultPii?: boolean;
  /** Chaves adicionais (case-insensitive) a filtrar, além da lista padrão. */
  denyKeys?: string[];
  /** Callback para modificar/descartar eventos antes do envio. */
  beforeSend?: EventHandler;
  /** Máximo de breadcrumbs retidos. */
  maxBreadcrumbs?: number;
  /** Máximo de eventos retidos na fila (os mais antigos são descartados). */
  maxQueueSize?: number;
  /** Intervalo de envio (ms). */
  flushIntervalMs?: number;
  /** Máximo de tentativas de retry. */
  maxRetries?: number;
  /** Timeout HTTP (ms). */
  timeoutMs?: number;
  /** Habilita rastreio de sessões. */
  enableSessionTracking?: boolean;
  /** Intervalo do heartbeat (ms). */
  heartbeatIntervalMs?: number;
  /** Informações do dispositivo/host. */
  deviceInfo?: DeviceInfo;
  /** Transporte customizado. */
  transport?: ITransport;
  /**
   * Provedor do escopo "atual" (ex.: AsyncLocalStorage no Node, para isolar por request).
   * Padrão: o escopo global do cliente.
   */
  scopeProvider?: ScopeProvider;
  /** Persistência da fila (padrão: nenhuma; o pacote browser usa localStorage). */
  queueStorage?: QueueStorage;
  /** Idade máxima (ms) de eventos restaurados do storage. Padrão: 24h. */
  maxStoredAgeMs?: number;
  /** Quando retorna false (ex.: navigator.onLine), a fila não tenta enviar e mantém os eventos. */
  isOnline?: () => boolean;
}

export interface CaptureParams {
  message?: string;
  severity?: Severity;
  exceptionType?: string;
  exceptionMessage?: string;
  stackTrace?: string;
  fingerprint?: string;
  context?: string;
  url?: string;
  user?: CrashLensUser;
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  release?: string;
  environment?: string;
  handled?: boolean;
  runtime?: string;
  runtimeVersion?: string;
  error?: unknown;
}

export interface CaptureResult {
  ok: boolean;
  eventId?: string;
  reason?: string;
}

/**
 * Cliente principal do CrashLens SDK (runtime-agnóstico).
 * Espelha a API do SDK Flutter: capture*, breadcrumbs, user, tags, beforeSend,
 * fila com retry/batch, sessão e pausa por quota (402/429).
 */
export class CrashLens {
  private readonly opts: CrashOptions;
  private readonly scope = new Scope({ maxBreadcrumbs: 100 });
  private _queue?: EventQueue;
  private _transport?: ITransport;
  private _session?: SessionTracker;
  private _initialized = false;
  /** Chave validada: só então a fila pode enviar (antes disso apenas armazena). */
  private _validated = false;
  private _validation?: Promise<boolean>;
  private _restoring?: Promise<void>;
  private _keyValid = true;
  private _paused = false;
  private deviceInfo?: DeviceInfo;
  private readonly denySet: Set<string>;

  constructor(options: CrashOptions) {
    if (!options.apiKey) {
      throw new Error('[CrashLens] apiKey é obrigatória.');
    }
    this.opts = {
      ...options,
      baseUrl: options.baseUrl ?? 'https://apicrashlens.laziv.com/api',
      sampleRate: options.sampleRate ?? 1,
      flushIntervalMs: options.flushIntervalMs ?? 5000,
      maxRetries: options.maxRetries ?? 3,
      timeoutMs: options.timeoutMs ?? 15000,
      enableSessionTracking: options.enableSessionTracking ?? true,
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 30000,
      maxBreadcrumbs: options.maxBreadcrumbs ?? 100,
    };
    this.scope.maxBreadcrumbs = this.opts.maxBreadcrumbs!;
    this.deviceInfo = options.deviceInfo;
    this.denySet = buildDenySet(options.denyKeys);

    // Fila criada já no construtor: eventos capturados antes do init() terminar ficam
    // em buffer e só são enviados depois da validação da chave.
    this._transport =
      this.opts.transport ??
      new FetchTransport({
        baseUrl: this.opts.baseUrl!,
        apiKey: this.opts.apiKey,
        timeoutMs: this.opts.timeoutMs,
      });
    this._queue = new EventQueue({
      transport: this._transport,
      maxRetries: this.opts.maxRetries,
      flushIntervalMs: this.opts.flushIntervalMs,
      maxQueueSize: this.opts.maxQueueSize,
      canSend: () => this._validated && this.isOnlineNow(),
      storage: this.opts.queueStorage,
      maxStoredAgeMs: this.opts.maxStoredAgeMs,
      apiKey: this.opts.apiKey,
      onQuotaExceeded: () => this.pause('limite de plano atingido'),
    });
    this._restoring = this._queue.restore();
  }

  private isOnlineNow(): boolean {
    try {
      return this.opts.isOnline ? this.opts.isOnline() : true;
    } catch {
      return true;
    }
  }

  /** Inicializa o SDK: valida a chave, configura fila e inicia a sessão. */
  async init(): Promise<void> {
    this._validation = this._transport!.validateApiKey();
    this._keyValid = await this._validation;
    if (!this._keyValid) {
      // chave inválida: descarta o que ficou em buffer
      await this._restoring;
      this._queue?.purge();
      this._initialized = true;
      return;
    }

    await this._restoring;
    this._validated = true;
    this._queue!.startAutoFlush();
    void this._queue!.flush();

    if (this.opts.enableSessionTracking) {
      await this._startSession();
    }

    this._initialized = true;
  }

  private async _startSession(): Promise<void> {
    this._session = new SessionTracker({
      transport: this._transport!,
      release: this.opts.release,
      platform: this.opts.runtime,
      environment: this.opts.environment,
      deviceId: this.deviceInfo?.deviceId,
      deviceModel: this.deviceInfo?.deviceModel,
      deviceManufacturer: this.deviceInfo?.deviceManufacturer,
      deviceOs: this.deviceInfo?.deviceOs,
      deviceOsVersion: this.deviceInfo?.osVersion,
      locale: this.deviceInfo?.locale,
      platformInfo: this.deviceInfo?.platformInfo,
    });
    await this._session.start();
    this._session.startHeartbeat(this.opts.heartbeatIntervalMs);
    this.scope.setSessionId(this._session.sessionId);
  }

  // ── Captura ──

  captureException(error: unknown, params: CaptureParams = {}): CaptureResult {
    const scope = this.currentScope;
    const isErr = error instanceof Error;
    const event = new CrashLensEvent({
      apiKey: this.opts.apiKey,
      message: params.message ?? (isErr ? error.message : String(error)),
      severity: params.severity ?? 'error',
      exceptionType: params.exceptionType ?? (isErr ? error.constructor.name : typeof error),
      exceptionMessage: params.exceptionMessage ?? (isErr ? error.message : String(error)),
      stackTrace: params.stackTrace ?? (isErr ? (error.stack ?? undefined) : undefined),
      fingerprint: params.fingerprint,
      release: params.release ?? this.opts.release,
      environment: params.environment ?? this.opts.environment,
      context: params.context,
      url: params.url,
      user: params.user ?? scope.user,
      tags: { ...scope.tags, ...params.tags },
      extra: { ...scope.extra, ...params.extra },
      breadcrumbs: [...scope.breadcrumbs],
      deviceInfo: this.deviceInfo,
      handled: params.handled ?? true,
      sessionId: this.scope.sessionId,
      runtime: params.runtime ?? this.opts.runtime,
      runtimeVersion: params.runtimeVersion ?? this.opts.runtimeVersion,
      error,
    });
    return this._capture(event);
  }

  captureMessage(message: string, params: CaptureParams = {}): CaptureResult {
    const scope = this.currentScope;
    return this._capture(
      new CrashLensEvent({
        apiKey: this.opts.apiKey,
        message,
        severity: params.severity ?? 'info',
        exceptionType: params.exceptionType,
        exceptionMessage: params.exceptionMessage,
        stackTrace: params.stackTrace,
        fingerprint: params.fingerprint,
        release: params.release ?? this.opts.release,
        environment: params.environment ?? this.opts.environment,
        context: params.context,
        url: params.url,
        user: params.user ?? scope.user,
        tags: { ...scope.tags, ...params.tags },
        extra: { ...scope.extra, ...params.extra },
        breadcrumbs: [...scope.breadcrumbs],
        deviceInfo: this.deviceInfo,
        handled: params.handled ?? true,
        sessionId: this.scope.sessionId,
        runtime: params.runtime ?? this.opts.runtime,
        runtimeVersion: params.runtimeVersion ?? this.opts.runtimeVersion,
      }),
    );
  }

  captureEvent(params: CaptureParams = {}): CaptureResult {
    const scope = this.currentScope;
    return this._capture(
      new CrashLensEvent({
        apiKey: this.opts.apiKey,
        message: params.message ?? 'crashlens event',
        severity: params.severity ?? 'info',
        exceptionType: params.exceptionType,
        exceptionMessage: params.exceptionMessage,
        stackTrace: params.stackTrace,
        fingerprint: params.fingerprint,
        release: params.release ?? this.opts.release,
        environment: params.environment ?? this.opts.environment,
        context: params.context,
        url: params.url,
        user: params.user ?? scope.user,
        tags: { ...scope.tags, ...params.tags },
        extra: { ...scope.extra, ...params.extra },
        breadcrumbs: [...scope.breadcrumbs],
        deviceInfo: this.deviceInfo,
        handled: params.handled ?? true,
        sessionId: this.scope.sessionId,
        runtime: params.runtime ?? this.opts.runtime,
        runtimeVersion: params.runtimeVersion ?? this.opts.runtimeVersion,
      }),
    );
  }

  private _capture(event: CrashLensEvent): CaptureResult {
    if (this._paused) return { ok: false, reason: 'paused' };
    if (this._keyValid === false) return { ok: false, reason: 'invalid-key' };
    if (Math.random() > (this.opts.sampleRate ?? 1)) return { ok: false, reason: 'sampled-out' };

    // Scrubbing de PII roda ANTES do beforeSend (que ainda pode ajustar o resultado).
    if (!this.opts.sendDefaultPii) event = this.scrubEvent(event);

    if (this.opts.beforeSend) {
      try {
        const result = this.opts.beforeSend(event);
        if (result === null) return { ok: false, reason: 'dropped-by-beforeSend' };
        event = result;
      } catch {
        // ignora erro do beforeSend
      }
    }

    // O fingerprint só é enviado quando definido explicitamente pelo chamador;
    // o agrupamento automático é feito pelo servidor.
    if (event.severity === 'fatal' || !event.handled) {
      this._session?.markCrashed();
    }

    const id = event.eventId;
    this._queue?.enqueue(event);
    return { ok: Boolean(this._queue), eventId: id };
  }

  private scrubEvent(event: CrashLensEvent): CrashLensEvent {
    const d = this.denySet;
    event.extra = scrubObject(event.extra, d);
    event.tags = scrubObject(event.tags, d);
    event.context = scrubContext(event.context, d);
    event.url = scrubUrl(event.url, d);
    event.breadcrumbs = scrubBreadcrumbs(event.breadcrumbs, d);
    return event;
  }

  // ── Escopo ──

  /** Escopo atual: o fornecido pelo scopeProvider (se houver) ou o global. */
  get currentScope(): Scope {
    return this.opts.scopeProvider?.getScope(this.scope) ?? this.scope;
  }

  addBreadcrumb(breadcrumb: Breadcrumb): void {
    this.currentScope.addBreadcrumb(breadcrumb);
  }

  setUser(user: CrashLensUser | null): void {
    this.currentScope.setUser(user);
  }

  setTag(key: string, value: unknown): void {
    this.currentScope.setTag(key, value);
  }

  removeTag(key: string): void {
    this.currentScope.removeTag(key);
  }

  setExtra(key: string, value: unknown): void {
    this.currentScope.setExtra(key, value);
  }

  // ── Sessão ──

  get sessionId(): string | undefined {
    return this.scope.sessionId;
  }

  async endSession(): Promise<void> {
    await this._session?.end();
    this.scope.setSessionId(undefined);
  }

  markSessionCrashed(): void {
    this._session?.markCrashed();
  }

  // ── Controle ──

  pause(reason?: string): void {
    this._paused = true;
    this._queue?.pause();
    if (typeof console !== 'undefined') {
      console.debug('[CrashLens] SDK pausado' + (reason ? `: ${reason}` : ''));
    }
  }

  resume(): void {
    this._paused = false;
    this._queue?.resume();
  }

  setDeviceInfo(deviceInfo: DeviceInfo): void {
    this.deviceInfo = deviceInfo;
  }

  get isPaused(): boolean {
    return this._paused;
  }

  get isKeyValid(): boolean {
    return this._keyValid;
  }

  get isInitialized(): boolean {
    return this._initialized;
  }

  get pendingEvents(): number {
    return this._queue?.pendingCount ?? 0;
  }

  async flush(): Promise<void> {
    // se a validação da chave está em andamento, espera antes de enviar
    if (!this._validated && this._validation) await this._validation.catch(() => false);
    if (!this._validated) return;
    await this._queue?.flush();
  }

  /** Envio de saída (pagehide): um lote limitado a ~60 KB via fetch keepalive. */
  async flushOnExit(): Promise<void> {
    if (!this._validated) return;
    await this._queue?.flushKeepalive();
  }

  /** Ping de cron check-in usando a baseUrl deste cliente. Nunca lança. */
  checkIn(opts: Omit<CheckInOptions, 'baseUrl'> & { baseUrl?: string }): Promise<boolean> {
    return sendCheckIn({ baseUrl: this.opts.baseUrl, ...opts });
  }

  /** Roda `fn` avisando start/ok/fail do heartbeat `token`; relança o erro de `fn`. */
  withCheckIn<T>(token: string, fn: () => T | Promise<T>, opts: WithCheckInOptions = {}): Promise<T> {
    return runWithCheckIn(token, fn, { baseUrl: this.opts.baseUrl, ...opts });
  }

  async close(): Promise<void> {
    if (this._validated) await this._queue?.flush();
    this._queue?.dispose();
    await this._session?.end();
    this._initialized = false;
  }
}

/** Instância global única (padrão de uso estilo Flutter). */
let defaultClient: CrashLens | undefined;

export async function init(options: CrashOptions): Promise<CrashLens> {
  const client = new CrashLens(options);
  await client.init();
  defaultClient = client;
  return client;
}

export const getDefaultClient = (): CrashLens | undefined => defaultClient;
