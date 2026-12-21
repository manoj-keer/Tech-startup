import { useState } from 'react';
import { TcMonogram, IconMail, IconArrow, IconCheck } from '@/components/icons';
import { Button, Field, Input } from '@/components/ui';
import { TurnstileWidget, type TurnstileConfigState } from '@/components/turnstile-widget';
import { InteractiveDotField } from '@/components/interactive-dot-field';
import { useToast } from '@/components/toast';
import { useI18n } from '@/lib/i18n';
import { store } from '@/lib/store';

interface ForgotPasswordPageProps {
  navigate: (path: string) => void;
}

export function ForgotPasswordPage({ navigate }: ForgotPasswordPageProps) {
  const { push } = useToast();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileConfig, setTurnstileConfig] = useState<TurnstileConfigState>({
    enabled: false,
    required: false,
    misconfigured: false,
    mode: 'development-bypass',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorBanner(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return push('error', 'Please enter a valid email address.');
    }
    if (turnstileConfig.misconfigured) {
      return push('error', 'Security verification is misconfigured on the server.');
    }
    if (turnstileConfig.required && !turnstileToken) {
      return push('error', 'Please complete the Cloudflare Turnstile security check.');
    }

    setBusy(true);
    try {
      const res = await store.requestPasswordReset(cleanEmail, turnstileToken);
      if (!res.success) {
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        const errMsg = res.error || 'Unable to send password reset email.';
        setErrorBanner(errMsg);
        push('error', errMsg);
        return;
      }

      setEmailSent(true);
      setStatusMessage(
        res.message ||
          'If an account with that email exists, a password reset link has been sent to your inbox.'
      );
      push('success', 'Reset request received. If the address is registered, instructions may be sent.');
    } catch {
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
      const fallbackErr = 'Unable to send password reset email. Please try again later.';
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
              Password Recovery
            </span>
          </div>
        </button>

        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/15 text-[var(--color-orchid)] mb-4">
          <IconMail className="h-6 w-6" />
        </span>

        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--color-ink)]">
          {t('resetPasswordTitle')}
        </h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">
          {t('resetPasswordSubtitle')}
        </p>

        {emailSent ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
              <div className="flex items-center gap-2 font-semibold text-emerald-400">
                <IconCheck className="h-4 w-4 shrink-0" />
                <span>Reset Request Received</span>
              </div>
              <p className="mt-1.5 leading-relaxed text-[var(--color-muted)]">
                {statusMessage}
              </p>
              <p className="mt-2 text-[11px] text-[var(--color-muted)]">
                If the address is registered, check your inbox and spam folder. A single-use reset link expires in 1 hour; try again if it does not arrive.
              </p>
            </div>

            <Button
              type="button"
              className="w-full"
              onClick={() => navigate('/login')}
            >
              <span>Return to Login</span>
              <IconArrow className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {errorBanner && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {errorBanner}
              </div>
            )}

            <Field label={t('emailAddress')}>
              <Input
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>

            <TurnstileWidget
              action="forgot_password"
              resetKey={turnstileResetKey}
              onVerify={setTurnstileToken}
              onConfigChange={setTurnstileConfig}
            />

            <Button
              type="submit"
              size="lg"
              loading={busy}
              disabled={busy || turnstileConfig.misconfigured || (turnstileConfig.required && !turnstileToken)}
              className="w-full mt-2"
            >
              <span>{t('sendResetLink')}</span>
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
