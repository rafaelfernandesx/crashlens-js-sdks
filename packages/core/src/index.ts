export { CrashLens } from './client/crashlens';
export { init, getDefaultClient } from './client/crashlens';
export type { CrashOptions, CaptureParams, CaptureResult } from './client/crashlens';
export { CrashLensEvent } from './event';
export { computeEventHash } from './fingerprint';
export { EventQueue, noopQueueStorage, DEFAULT_MAX_STORED_AGE_MS, KEEPALIVE_MAX_BYTES } from './queue/event-queue';
export type { QueueStorage, StoredEvent } from './queue/event-queue';
export { Scope } from './scope';
export type { ScopeProvider } from './scope';
export { SessionTracker } from './session';
export { FetchTransport } from './transport/fetch-transport';
export { BaseTransport, QUOTA_STATUS, isOk, parseRetryAfter } from './transport/transport';
export type { ITransport, TResponse, PostFn, PostFnOpts } from './transport/transport';
export { sha256Hex } from './utils/sha256';
export { uuidv4 } from './utils/nanoid';
export type {
  Severity,
  BreadcrumbType,
  CrashLensUser,
  Breadcrumb,
  WebDeviceInfo,
  DeviceInfo,
  IngestPayload,
  EventHandler,
} from './types';
export { DEFAULT_DENY_KEYS, FILTERED } from './utils/scrub';

export { checkIn, withCheckIn } from './checkin';
export type { CheckInOptions, CheckInStatus, WithCheckInOptions } from './checkin';
