export { withCrashLens } from './config';
export type { NextConfigLike, WithCrashLensOptions } from './config';

export { initNextServer, captureRequestError } from './server';
export type { NextServerOptions, NextRequestErrorRequest, NextRequestErrorContext } from './server';

export {
  initNextBrowser,
  captureBoundaryError,
  CrashLensProvider,
  ErrorBoundary,
  withErrorBoundary,
  useErrorHandler,
} from './browser';
export type { BrowserInitOptions } from './browser';