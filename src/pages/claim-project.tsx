import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { TcMonogram } from '@/components/icons';
import { store } from '@/lib/store';

export function ClaimProjectPage({ token, navigate }: { token?: string; navigate: (path: string) => void }) {
  const [state, setState] = useState<'loading' | 'success' | 'error' | 'login'>('loading');
  const [message, setMessage] = useState('Checking your session and project claim…');

  useEffect(() => {
    let active = true;
    if (!token) {
      setState('error');
      setMessage('This project claim link is missing its token.');
      return () => { active = false; };
    }
    store.checkSession().then(async (user) => {
      if (!active) return;
      if (!user) {
        setState('login');
        setMessage('Sign in with the verified email address used for this project to claim it.');
        return;
      }
      const result = await store.claimProject(token);
      if (!active) return;
      setState(result.success ? 'success' : 'error');
      setMessage(result.success ? result.message || 'Project claimed successfully.' : result.error || 'Unable to claim this project.');
    });
    return () => { active = false; };
  }, [token]);

  const loginPath = token
    ? `/login?next=${encodeURIComponent(`/claim-project?token=${encodeURIComponent(token)}`)}`
    : '/login';

  return (
    <div className="flex min-h-[calc(100vh-76px)] items-center justify-center px-4 py-12">
      <div className="grad-border glass w-full max-w-md rounded-2xl p-8 text-center shadow-2xl">
        <TcMonogram className="mx-auto mb-6 h-12 w-12" />
        <h1 className="font-display text-2xl font-bold text-[var(--color-ink)]">Project claim</h1>
        <p className={`mt-4 text-sm leading-relaxed ${state === 'error' ? 'text-rose-400' : 'text-[var(--color-muted)]'}`}>
          {message}
        </p>
        {state === 'login' && <Button className="mt-6 w-full" onClick={() => navigate(loginPath)}>Sign in to claim</Button>}
        {(state === 'success' || state === 'error') && (
          <Button className="mt-6 w-full" onClick={() => navigate(state === 'success' ? '/dashboard' : '/login')}>
            {state === 'success' ? 'Open dashboard' : 'Continue to login'}
          </Button>
        )}
      </div>
    </div>
  );
}
