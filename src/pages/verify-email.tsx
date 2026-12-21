import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { TcMonogram } from '@/components/icons';
import { store } from '@/lib/store';

export function VerifyEmailPage({ token, navigate }: { token?: string; navigate: (path: string) => void }) {
  const [state, setState] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email…');

  useEffect(() => {
    let active = true;
    if (!token) {
      setState('error');
      setMessage('This verification link is missing its token.');
      return () => { active = false; };
    }
    store.verifyEmail(token).then((result) => {
      if (!active) return;
      setState(result.success ? 'success' : 'error');
      setMessage(result.success ? result.message || 'Email verified. You can now sign in.' : result.error || 'This verification link is invalid or expired.');
    });
    return () => { active = false; };
  }, [token]);

  return (
    <div className="flex min-h-[calc(100vh-76px)] items-center justify-center px-4 py-12">
      <div className="grad-border glass w-full max-w-md rounded-2xl p-8 text-center shadow-2xl">
        <TcMonogram className="mx-auto mb-6 h-12 w-12" />
        <h1 className="font-display text-2xl font-bold text-[var(--color-ink)]">Email verification</h1>
        <p className={`mt-4 text-sm leading-relaxed ${state === 'error' ? 'text-rose-400' : 'text-[var(--color-muted)]'}`}>
          {message}
        </p>
        {state !== 'loading' && (
          <Button className="mt-6 w-full" onClick={() => navigate('/login')}>
            Continue to login
          </Button>
        )}
      </div>
    </div>
  );
}
