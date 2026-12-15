import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from './theme-toggle';
import { IconShield } from './icons';
import { api } from '@/lib/api';

declare global {
  interface Window {
    __cfTurnstileOnLoad?: () => void;
    turnstile?: {
      render: (
        container: HTMLElement | string,
        options: {
          sitekey: string;
          action?: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          appearance?: 'always' | 'execute' | 'interaction-only';
          execution?: 'render' | 'execute';
          retry?: 'auto' | 'never';
          'retry-interval'?: number;
          'refresh-expired'?: 'auto' | 'manual' | 'never';
          'refresh-timeout'?: 'auto' | 'manual' | 'never';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'timeout-callback'?: () => void;
          'error-callback'?: (errorCode?: string | number) => boolean | void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
      getResponse: (widgetId?: string) => string | undefined;
    };
  }
}

export interface TurnstileConfigState {
  enabled: boolean;
  required: boolean;
  misconfigured: boolean;
  mode: 'enforced' | 'misconfigured' | 'unconfigured-production' | 'development-bypass';
  lastErrorCode?: string | null;
}

interface TurnstileWidgetProps {
  action?: string;
  resetKey?: number;
  onVerify: (token: string | null) => void;
  onConfigChange?: (config: TurnstileConfigState) => void;
}

const TURNSTILE_SCRIPT_ID = 'cloudflare-turnstile-api-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__cfTurnstileOnLoad';

// Maximum controlled automatic retries for transient 300xxx/600xxx challenge interruptions
const MAX_TRANSIENT_AUTO_RETRIES = 2;

const scriptLoadWaiters = new Set<() => void>();
const reportedErrorCodes = new Set<string>();

interface CachedTurnstileServerConfig {
  siteKey: string | null;
  configState: TurnstileConfigState;
}

let cachedServerConfig: CachedTurnstileServerConfig | null = null;
let inflightConfigPromise: Promise<CachedTurnstileServerConfig | null> | null = null;

function sanitizePublicKey(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  return cleaned || null;
}

function isTransientTurnstileError(errorCode: string): boolean {
  const code = errorCode.trim();
  return (
    code.startsWith('300') ||
    code.startsWith('600') ||
    code === '110600' ||
    code === '110620' ||
    code === '200010' ||
    code === '200100'
  );
}

export function describeTurnstileError(errorCode: string, hostname: string): {
  title: string;
  detail: string;
  isPermanentConfigError: boolean;
} {
  const code = errorCode.trim();

  if (code === '110200') {
    return {
      title: `Domain Not Authorized in Cloudflare Turnstile (Error ${code})`,
      detail: `The current hostname "${hostname}" is not authorized for this Turnstile widget. Add "${hostname}" under Cloudflare Dashboard → Turnstile → Widget Settings → Hostname Management.`,
      isPermanentConfigError: true,
    };
  }

  if (code === '110100' || code === '110110' || code === '400020' || code === '400070') {
    return {
      title: `Invalid or Inactive Turnstile Site Key (Error ${code})`,
      detail:
        'Verify that TURNSTILE_SITE_KEY / VITE_TURNSTILE_SITE_KEY matches an active Cloudflare Turnstile widget Site Key.',
      isPermanentConfigError: true,
    };
  }

  if (code === '110420' || code === '110430') {
    return {
      title: `Invalid Turnstile Challenge Parameter (Error ${code})`,
      detail: 'The widget action or challenge configuration format was rejected by Cloudflare.',
      isPermanentConfigError: true,
    };
  }

  if (code === '110500') {
    return {
      title: `Unsupported Browser Environment (Error ${code})`,
      detail: 'Please update your browser or disable strict script blockers for challenges.cloudflare.com.',
      isPermanentConfigError: false,
    };
  }

  if (code === '110600' || code === '110620') {
    return {
      title: `Security Verification Timed Out (Error ${code})`,
      detail: 'The verification challenge timed out. Please click Retry to complete the check.',
      isPermanentConfigError: false,
    };
  }

  if (code === '200010' || code === '200100' || code === '200500') {
    return {
      title: `Challenge Network or Cache Interruption (Error ${code})`,
      detail:
        'Could not load the challenge from challenges.cloudflare.com. Check your connection or disable script/privacy blockers and click Retry.',
      isPermanentConfigError: false,
    };
  }

  if (code.startsWith('300') || code.startsWith('600')) {
    return {
      title: `Security Challenge Interrupted (Error ${code})`,
      detail:
        'Cloudflare could not complete the browser security check after automatic retries. Please click Retry, or temporarily disable ad/privacy blockers (e.g. Brave Shields, uBlock) for challenges.cloudflare.com.',
      isPermanentConfigError: false,
    };
  }

  return {
    title: `Security Verification Error (Code: ${code || 'unknown'})`,
    detail: 'Security verification encountered an error. Please click Retry to try again.',
    isPermanentConfigError: false,
  };
}

function reportClientDiagnostic(errorCode: string, action: string, hostname: string) {
  const dedupeKey = `${errorCode}:${action}:${hostname}`;
  if (reportedErrorCodes.has(dedupeKey)) return;
  reportedErrorCodes.add(dedupeKey);

  // Never send or log tokens or secrets—only symbolic error code, action, and public hostname
  api('/api/auth/turnstile-diagnostic', {
    method: 'POST',
    body: JSON.stringify({ errorCode, action, hostname }),
  }).catch(() => {
    // Ignore diagnostic reporting network errors
  });
}

export function TurnstileWidget({
  action = 'auth',
  resetKey = 0,
  onVerify,
  onConfigChange,
}: TurnstileWidgetProps) {
  const { resolvedTheme } = useTheme();

  const envSiteKey = (() => {
    if (typeof import.meta === 'undefined' || !import.meta.env) return null;
    return (
      sanitizePublicKey(import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
      sanitizePublicKey(import.meta.env.TURNSTILE_SITE_KEY as string | undefined) ||
      null
    );
  })();

  const [siteKey, setSiteKey] = useState<string | null>(() => cachedServerConfig?.siteKey ?? envSiteKey);
  const [configChecked, setConfigChecked] = useState<boolean>(() => Boolean(cachedServerConfig));
  const [configState, setConfigState] = useState<TurnstileConfigState>(() =>
    cachedServerConfig
      ? cachedServerConfig.configState
      : {
          enabled: Boolean(envSiteKey),
          required: Boolean(envSiteKey),
          misconfigured: false,
          mode: envSiteKey ? 'enforced' : 'development-bypass',
          lastErrorCode: null,
        }
  );
  const [scriptLoaded, setScriptLoaded] = useState<boolean>(() =>
    typeof window !== 'undefined' && Boolean(window.turnstile?.render)
  );
  const [status, setStatus] = useState<'loading' | 'ready' | 'retrying' | 'verified' | 'expired' | 'error'>('loading');
  const [retryAttempt, setRetryAttempt] = useState<number>(0);
  const [compactMode, setCompactMode] = useState<boolean>(false);
  const [errorInfo, setErrorInfo] = useState<{
    code: string;
    title: string;
    detail: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const mountedKeyRef = useRef<string | null>(null);
  const autoRetryCountRef = useRef<number>(0);
  const autoRetryTimerRef = useRef<number | null>(null);
  const lastResetKeyRef = useRef<number>(resetKey);
  const initialThemeRef = useRef<'light' | 'dark'>(resolvedTheme === 'light' ? 'light' : 'dark');

  const onVerifyRef = useRef(onVerify);
  const onConfigChangeRef = useRef(onConfigChange);
  onVerifyRef.current = onVerify;
  onConfigChangeRef.current = onConfigChange;

  // 1. Fetch authoritative Turnstile configuration from backend (cached across SPA route transitions)
  useEffect(() => {
    let mounted = true;

    if (cachedServerConfig) {
      setSiteKey(cachedServerConfig.siteKey);
      setConfigState(cachedServerConfig.configState);
      setConfigChecked(true);
      onConfigChangeRef.current?.(cachedServerConfig.configState);
      return () => {
        mounted = false;
      };
    }

    async function fetchConfig() {
      try {
        if (!inflightConfigPromise) {
          inflightConfigPromise = api<{
            ok: boolean;
            turnstileSiteKey?: string | null;
            turnstileEnabled?: boolean;
            turnstileRequired?: boolean;
            turnstileMode?: TurnstileConfigState['mode'];
          }>('/api/auth/config')
            .then((res) => {
              const serverSiteKey = sanitizePublicKey(res?.turnstileSiteKey);
              const resolvedKey = serverSiteKey || envSiteKey || null;
              const mode: TurnstileConfigState['mode'] =
                res?.turnstileMode || (resolvedKey ? 'enforced' : 'development-bypass');
              const misconfigured = mode === 'misconfigured';
              const enabled = Boolean(resolvedKey) && !misconfigured;
              const required = Boolean(res?.turnstileRequired ?? enabled);

              const nextConfig: TurnstileConfigState = {
                enabled,
                required,
                misconfigured,
                mode,
                lastErrorCode: null,
              };

              const resolved: CachedTurnstileServerConfig = {
                siteKey: resolvedKey,
                configState: nextConfig,
              };
              cachedServerConfig = resolved;
              return resolved;
            })
            .finally(() => {
              inflightConfigPromise = null;
            });
        }

        const resolved = await inflightConfigPromise;
        if (!mounted || !resolved) return;

        setSiteKey(resolved.siteKey);
        setConfigState(resolved.configState);
        setConfigChecked(true);
        onConfigChangeRef.current?.(resolved.configState);
      } catch {
        if (!mounted) return;
        const nextConfig: TurnstileConfigState = {
          enabled: Boolean(envSiteKey),
          required: Boolean(envSiteKey),
          misconfigured: false,
          mode: envSiteKey ? 'enforced' : 'development-bypass',
          lastErrorCode: null,
        };
        setConfigState(nextConfig);
        setConfigChecked(true);
        onConfigChangeRef.current?.(nextConfig);
      }
    }

    fetchConfig();
    return () => {
      mounted = false;
    };
  }, [envSiteKey]);

  // 2. Load official Cloudflare Turnstile script when a siteKey is configured
  useEffect(() => {
    if (!siteKey || typeof window === 'undefined') return;

    if (window.turnstile?.render) {
      setScriptLoaded(true);
      return;
    }

    // Defer notification by 0ms macrotask so Turnstile's internal Li() queue initialization completes first
    const onReady = () => {
      window.setTimeout(() => {
        if (window.turnstile?.render) {
          setScriptLoaded(true);
        }
      }, 0);
    };

    scriptLoadWaiters.add(onReady);

    window.__cfTurnstileOnLoad = () => {
      scriptLoadWaiters.forEach((fn) => fn());
    };

    // Match either our script ID or an upgraded script tag created by Turnstile's internal reloadApiJsRequest
    const existing =
      (document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null) ||
      (document.querySelector(
        'script[src*="challenges.cloudflare.com/turnstile/v0"]'
      ) as HTMLScriptElement | null);

    const handleError = () => {
      setStatus('error');
      setErrorInfo({
        code: 'SCRIPT_BLOCKED',
        title: 'Unable to Load Cloudflare Turnstile Script',
        detail:
          'Could not load https://challenges.cloudflare.com/turnstile/v0/api.js. Please check your network connection or disable ad/script blockers.',
      });
      onVerifyRef.current(null);
    };

    if (existing) {
      if (window.turnstile?.render) {
        onReady();
        return () => {
          scriptLoadWaiters.delete(onReady);
        };
      }
      existing.addEventListener('load', onReady);
      existing.addEventListener('error', handleError);
      return () => {
        scriptLoadWaiters.delete(onReady);
        existing.removeEventListener('load', onReady);
        existing.removeEventListener('error', handleError);
      };
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onerror = handleError;
    document.head.appendChild(script);

    return () => {
      scriptLoadWaiters.delete(onReady);
    };
  }, [siteKey]);

  // 3. Render the Turnstile widget (guarded against duplicate initialization & zero-width flex collapse)
  const renderWidget = useCallback(
    (forceRecreate = false) => {
      if (
        !configChecked ||
        !siteKey ||
        !scriptLoaded ||
        typeof window === 'undefined' ||
        !window.turnstile?.render ||
        !containerRef.current
      ) {
        return;
      }

      const SafeAction = action.replace(/[^a-zA-Z0-9_-]/g, '') || 'auth';
      const targetMountKey = `${siteKey}:${SafeAction}`;
      if (!forceRecreate && widgetIdRef.current && mountedKeyRef.current === targetMountKey) {
        return;
      }

      if (autoRetryTimerRef.current) {
        window.clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }

      try {
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore cleanup errors on stale widget ID
          }
          widgetIdRef.current = null;
          mountedKeyRef.current = null;
        }

        containerRef.current.innerHTML = '';
        setStatus('ready');
        setErrorInfo(null);
        onVerifyRef.current(null);

        const availableWidth = wrapperRef.current?.clientWidth || 340;
        const isCompact = availableWidth < 310;
        setCompactMode(isCompact);
        const widgetSize: 'compact' | 'normal' = isCompact ? 'compact' : 'normal';

        const id = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action: SafeAction,
          theme: initialThemeRef.current,
          size: widgetSize,
          appearance: 'always',
          execution: 'render',
          retry: 'auto',
          'retry-interval': 800,
          'refresh-expired': 'auto',
          'refresh-timeout': 'auto',
          callback: (token: string) => {
            if (autoRetryTimerRef.current) {
              window.clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
            }
            if (token && token.trim()) {
              autoRetryCountRef.current = 0;
              setRetryAttempt(0);
              setStatus('verified');
              setErrorInfo(null);
              onVerifyRef.current(token.trim());
            }
          },
          'expired-callback': () => {
            if (autoRetryTimerRef.current) {
              window.clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
            }
            setStatus('expired');
            setErrorInfo({
              code: 'EXPIRED',
              title: 'Security Verification Expired',
              detail: 'Your security token expired. Please click Retry to verify again.',
            });
            onVerifyRef.current(null);
          },
          'timeout-callback': () => {
            if (autoRetryTimerRef.current) {
              window.clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
            }
            setStatus('expired');
            setErrorInfo({
              code: '110600',
              title: 'Security Verification Timed Out (Error 110600)',
              detail: 'The challenge timed out. Please click Retry to continue.',
            });
            onVerifyRef.current(null);
          },
          'error-callback': (rawErrorCode?: string | number) => {
            const code =
              rawErrorCode !== undefined && rawErrorCode !== null ? String(rawErrorCode).trim() : 'unknown';
            const hostname = typeof window !== 'undefined' ? window.location.hostname : 'unknown';
            const described = describeTurnstileError(code, hostname);

            onVerifyRef.current(null);

            if (autoRetryTimerRef.current) {
              window.clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
            }

            // Cooperative controlled retry for transient client/challenge interruptions (e.g. 300010, 600010)
            // Let Cloudflare's native retry: 'auto' execute its failure_retry with the rcV recovery token,
            // without interrupting it mid-flight with a premature manual reset.
            if (
              !described.isPermanentConfigError &&
              isTransientTurnstileError(code) &&
              autoRetryCountRef.current < MAX_TRANSIENT_AUTO_RETRIES
            ) {
              autoRetryCountRef.current += 1;
              const currentAttempt = autoRetryCountRef.current;
              setRetryAttempt(currentAttempt);
              setStatus('retrying');
              setErrorInfo(null);

              // Safety watchdog (18s): only if the iframe completely stalls without firing either
              // callback or error-callback after Cloudflare's native failure_retry window.
              autoRetryTimerRef.current = window.setTimeout(() => {
                autoRetryTimerRef.current = null;
                reportClientDiagnostic(code, SafeAction, hostname);
                setRetryAttempt(0);
                setStatus('error');
                setErrorInfo({
                  code,
                  title: described.title,
                  detail: described.detail,
                });
              }, 18000);

              // Returning true signals to Turnstile api.js that the callback handled logging
              // while allowing api.js's built-in retry='auto' (H('failure_retry')) to run with rcV.
              return true;
            }

            // Retries exhausted or permanent configuration error: record diagnostic and surface actionable message
            console.warn(
              `[Turnstile] Widget error code: ${code} (hostname: ${hostname}, action: ${SafeAction}, retriesExhausted: ${autoRetryCountRef.current})`
            );
            reportClientDiagnostic(code, SafeAction, hostname);
            setRetryAttempt(0);
            setStatus('error');
            setErrorInfo({
              code,
              title: described.title,
              detail: described.detail,
            });
            return true;
          },
        });

        widgetIdRef.current = id;
        mountedKeyRef.current = targetMountKey;
      } catch {
        setStatus('error');
        setErrorInfo({
          code: 'INIT_ERROR',
          title: 'Security Challenge Initialization Failed',
          detail: 'Could not initialize the Cloudflare Turnstile widget. Please click Retry.',
        });
        onVerifyRef.current(null);
      }
    },
    [configChecked, siteKey, scriptLoaded, action]
  );

  useEffect(() => {
    if (!configChecked || !siteKey || !scriptLoaded) return;
    renderWidget(false);
  }, [configChecked, siteKey, scriptLoaded, renderWidget]);

  // Clean up widget only on component unmount
  useEffect(() => {
    return () => {
      if (autoRetryTimerRef.current) {
        window.clearTimeout(autoRetryTimerRef.current);
      }
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount removal errors
        }
        widgetIdRef.current = null;
        mountedKeyRef.current = null;
      }
    };
  }, []);

  // 4. Reset widget only when parent actually increments resetKey (e.g., after failed submit)
  useEffect(() => {
    if (resetKey === 0 || resetKey === lastResetKeyRef.current) return;
    lastResetKeyRef.current = resetKey;
    autoRetryCountRef.current = 0;
    setRetryAttempt(0);
    onVerifyRef.current(null);
    setErrorInfo(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        return;
      } catch {
        // Fallback to full recreate
      }
    }
    renderWidget(true);
  }, [resetKey, renderWidget]);

  const handleRetry = () => {
    if (autoRetryTimerRef.current) {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    autoRetryCountRef.current = 0;
    setRetryAttempt(0);
    onVerifyRef.current(null);
    setErrorInfo(null);
    setStatus('ready');
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        return;
      } catch {
        // Fall through to full widget recreate
      }
    }
    renderWidget(true);
  };

  if (!configChecked && !siteKey) {
    return (
      <div className="flex w-full items-center justify-center rounded-xl border border-[var(--color-line)] bg-[var(--color-raise)]/40 px-3.5 py-2.5 text-xs text-[var(--color-muted)]">
        <span className="mr-2 inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--color-muted)] border-t-[var(--color-orchid)]" />
        <span>Initializing security verification...</span>
      </div>
    );
  }

  // Misconfigured state (only one of TURNSTILE_SITE_KEY or TURNSTILE_SECRET_KEY is set)
  if (configState.misconfigured) {
    return (
      <div
        role="alert"
        className="w-full rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300"
      >
        <div className="flex items-start gap-2">
          <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-semibold">Cloudflare Turnstile Misconfigured</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-amber-200/90">
              Both <code className="font-mono">TURNSTILE_SITE_KEY</code> and{' '}
              <code className="font-mono">TURNSTILE_SECRET_KEY</code> must be configured together on the server.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Unconfigured state (local development bypass or unconfigured environment)
  if (!siteKey) {
    if (configState.mode === 'unconfigured-production') {
      return (
        <div
          role="alert"
          className="w-full rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
        >
          <div className="flex items-start gap-2">
            <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <p className="font-semibold">Security Verification Unavailable</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-rose-200/90">
                Cloudflare Turnstile credentials are not configured for this environment.
              </p>
            </div>
          </div>
        </div>
      );
    }
    return null;
  }

  return (
    <div ref={wrapperRef} className="w-full space-y-2">
      <div className="relative flex w-full min-h-[76px] flex-col items-center justify-center overflow-x-auto rounded-xl border border-[var(--color-line)] bg-[var(--color-raise)]/40 p-2">
        {(!scriptLoaded || !configChecked) && status !== 'error' && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-[var(--color-raise)]/80 text-xs text-[var(--color-muted)]">
            <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--color-muted)] border-t-[var(--color-orchid)]" />
            <span>Loading Cloudflare Turnstile...</span>
          </div>
        )}
        {/* Explicit block dimensions prevent zero-width flex collapse (w:w:zs / unexpectedHidden) during Turnstile extraParams telemetry */}
        <div
          ref={containerRef}
          className={`mx-auto block ${
            compactMode ? 'w-[150px] min-h-[140px]' : 'w-[300px] max-w-full min-h-[65px]'
          }`}
        />
      </div>

      {status === 'retrying' && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-line)] bg-[var(--color-raise)]/60 px-3.5 py-2 text-[11px] text-[var(--color-muted)]">
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--color-muted)] border-t-[var(--color-orchid)]" />
            <span>
              Re-establishing security challenge (attempt {retryAttempt}/{MAX_TRANSIENT_AUTO_RETRIES})...
            </span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="shrink-0 font-semibold text-[var(--color-orchid)] hover:underline cursor-pointer"
          >
            Retry now
          </button>
        </div>
      )}

      {(status === 'expired' || status === 'error') && errorInfo && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold text-amber-300">{errorInfo.title}</p>
              <p className="text-[11px] leading-relaxed text-amber-200/90">{errorInfo.detail}</p>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="shrink-0 rounded-md border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 transition cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
