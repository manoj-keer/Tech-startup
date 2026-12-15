import { useState, useEffect } from 'react';
import { TcMonogram, IconArrow, IconCheck } from '@/components/icons';
import { Button, Field, Input } from '@/components/ui';
import { TurnstileWidget, type TurnstileConfigState } from '@/components/turnstile-widget';
import { InteractiveDotField } from '@/components/interactive-dot-field';
import { useToast } from '@/components/toast';
import { useI18n } from '@/lib/i18n';
import { store } from '@/lib/store';

interface ResetPasswordPageProps {
  tokenFromQuery?: string;
  navigate: (path: string) => void;
}

export function ResetPasswordPage({ tokenFromQuery = '', navigate }: ResetPasswordPageProps) {
  const { push } = useToast();
  const { t } = useI18n();

  const [token, setToken] = useState(tokenFromQuery);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [tokenInvalid, setTokenInvalid] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileConfig, setTurnstileConfig] = useState<TurnstileConfigState>({
    enabled: false,
    required: false,
    misconfigured: false,
    mode: 'development-bypass',
  });

  useEffect(() => {
    if (tokenFromQuery) {
      setToken(tokenFromQuery);
      setErrorBanner(null);
      setTokenInvalid(false);
      let cancelled = false;
      store.validateResetToken(tokenFromQuery).then((res) => {
        if (cancelled) return;
        if (!res.valid) {
          setTokenInvalid(true);
          setErrorBanner(res.error || 'This password reset link is invalid or has expired.');
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [tokenFromQuery]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorBanner(null);

    if (!token.trim()) {
      const msg = 'Reset token is required.';
      setErrorBanner(msg);
      return push('error', msg);
    }
    if (password !== confirm) {
      const msg = 'Passwords do not match.';
      setErrorBanner(msg);
      return push('error', msg);
    }
    if (password.length < 8) {
      const msg = 'Password must be at least 8 characters long.';
      setErrorBanner(msg);
      return push('error', msg);
    }
    if (turnstileConfig.misconfigured) {
      return push('error', 'Security verification is misconfigured on the server.');
    }
    if (turnstileConfig.required && !turnstileToken) {
      return push('error', 'Please complete the Cloudflare Turnstile security check.');
    }

    setBusy(true);
    try {
      const res = await store.completePasswordReset(token.trim(), password, turnstileToken);
      if (res.success) {
        setSuccess(true);
        push('success', 'Your password has been updated. You can now log in.');
      } else {
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        const errMsg = res.error || 'Password reset failed.';
        setErrorBanner(errMsg);
        if (
          errMsg.toLowerCase().includes('expired') ||
          errMsg.toLowerCase().includes('already been used') ||
          errMsg.toLowerCase().includes('invalid')
        ) {
          setTokenInvalid(true);
        }
        push('error', errMsg);
      }
    } catch {
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
      const fallbackErr = 'Failed to update password. Please try again.';
      setErrorBanner(fallbackErr);
      push('error', fallbackErr);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-[calc(100vh-76px)] items-center justify-center overflow-hidden px-5 py-16">
      <InteractiveDotField />
      <div className="pointer-events-none absolute top-10 left-1/2 h-[360px] w-[620px] -translate-x-1/2 rounded-full bg-violet-600/10 blur-[120px]" aria-hidden="true" />

      <div className="grad-border glass relative z-10 w-full max-w-md rounded-2xl p-8 sm:p-9 shadow-2xl">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="mb-7 flex items-center gap-3 cursor-pointer text-left"
          aria-label="THE CREATORS Home"
        >
          <TcMonogram className="h-9 w-9" />
          <div>
            <span className="font-display text-base font-bold tracking-[0.2em] text-[var(--color-ink)] block">
              THE CREATORS
            </span>
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-[var(--color-orchid)] block">
              Set New Password
            </span>
          </div>
        </button>

        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--color-ink)]">
          {t('updatePassword')}
        </h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">
          Must be at least 8 characters and unique to your account.
        </p>

        {success ? (
          <div className="mt-6 space-y-4 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <IconCheck className="h-6 w-6" />
            </span>
            <p className="text-sm font-semibold text-emerald-400">Password Updated Successfully</p>
            <Button
              type="button"
              className="w-full mt-4"
              onClick={() => navigate('/login')}
            >
              <span>Continue to Login</span>
              <IconArrow className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {errorBanner && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 space-y-2"
              >
                <p>{errorBanner}</p>
                {tokenInvalid && (
                  <button
                    type="button"
                    onClick={() => navigate('/forgot-password')}
                    className="inline-flex items-center gap-1 font-semibold text-[var(--color-orchid)] hover:underline cursor-pointer"
                  >
                    <span>Request a new reset link</span>
                    <IconArrow className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {!tokenFromQuery && (
              <Field label="Reset Token">
                <Input
                  type="text"
                  placeholder="Paste reset token"
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                    setTokenInvalid(false);
                  }}
                  required
                />
              </Field>
            )}

            <Field label={t('newPassword')} hint="min. 8 characters">
              <Input
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoFocus
                disabled={tokenInvalid && Boolean(tokenFromQuery)}
              />
            </Field>

            <Field label={t('confirmPassword')}>
              <Input
                type="password"
                placeholder="••••••••"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                minLength={8}
                disabled={tokenInvalid && Boolean(tokenFromQuery)}
              />
            </Field>

            <TurnstileWidget
              action="reset_password"
              resetKey={turnstileResetKey}
              onVerify={setTurnstileToken}
              onConfigChange={setTurnstileConfig}
            />

            <Button
              type="submit"
              size="lg"
              loading={busy}
              disabled={
                busy ||
                (tokenInvalid && Boolean(tokenFromQuery)) ||
                turnstileConfig.misconfigured ||
                (turnstileConfig.required && !turnstileToken)
              }
              className="w-full mt-2"
            >
              <span>{t('updatePassword')}</span>
              {!busy && <IconArrow className="h-4 w-4" />}
            </Button>
          </form>
        )}

        <div className="mt-6 border-t border-[var(--color-line)] pt-5 text-center">
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="text-xs text-[var(--color-muted)] hover:text-[var(--color-orchid)] transition cursor-pointer"
          >
            ← {t('backToLogin')}
          </button>
        </div>
      </div>
    </div>
  );
}
