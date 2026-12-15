import { useState, useEffect } from 'react';
import { TcMonogram, IconMenu, IconX, IconUser, IconShield, IconArrow, IconLogout } from '../icons';
import { ThemeToggle } from '../theme-toggle';
import { LangToggle } from '../lang-toggle';
import { useI18n } from '@/lib/i18n';
import { store } from '@/lib/store';
import { useToast } from '../toast';

interface NavbarProps {
  currentPath: string;
  navigate: (path: string) => void;
}

export function Navbar({ currentPath, navigate }: NavbarProps) {
  const { t } = useI18n();
  const { push } = useToast();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState(store.getSessionUser());
  const [sessionChecked, setSessionChecked] = useState(store.isSessionChecked());

  const isHomeHero = currentPath === '/' || currentPath === '/process' || currentPath === '/community';
  const transparentOverHero = isHomeHero && !scrolled && !mobileMenuOpen;

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setSessionUser(store.getSessionUser());
      setSessionChecked(store.isSessionChecked());
    });
    return unsub;
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await store.logout();
    push('info', 'Logged out. See you soon.');
    navigate('/');
  };

  const navLinks = [
    { path: '/services', label: t('navServices') },
    { path: '/#process', label: t('navProcess') },
    { path: '/refer-and-earn', label: 'Referral' },
    { path: '/#community', label: t('navCommunity') },
    { path: '/contact', label: t('navContact') },
  ];

  const handleLinkClick = (path: string) => {
    setMobileMenuOpen(false);
    if (path.startsWith('/#')) {
      if (currentPath !== '/') {
        navigate('/');
        setTimeout(() => {
          const el = document.getElementById(path.slice(2));
          el?.scrollIntoView({ behavior: 'smooth' });
        }, 150);
      } else {
        const el = document.getElementById(path.slice(2));
        el?.scrollIntoView({ behavior: 'smooth' });
      }
    } else {
      navigate(path);
    }
  };

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
        transparentOverHero
          ? 'cr-chrome-bar border-b border-transparent'
          : 'glass-strong border-b border-[var(--color-line)] shadow-sm'
      }`}
    >
      <div className={`mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 ${
        transparentOverHero ? 'h-12 lg:h-14' : 'h-16 lg:h-[76px]'
      }`}>
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleLinkClick('/')}
          className="group flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d0c0b] rounded-lg py-1 min-w-0 shrink"
          aria-label="THE CREATORS Homepage"
        >
          <span className="cr-mark-star opacity-85 text-sm leading-none shrink-0" aria-hidden="true">
            <TcMonogram className="h-7 w-7 sm:h-7 sm:w-7 transition-transform group-hover:scale-105 duration-200" />
          </span>
          <div className="flex flex-col min-w-0">
            <span
              className={`font-display text-[15px] sm:text-base font-medium tracking-[-0.012em] leading-none whitespace-nowrap ${
                transparentOverHero ? 'text-[#0d0c0b]' : 'text-[var(--color-ink)]'
              }`}
            >
              THE CREATORS
            </span>
          </div>
        </button>

        {/* Zone 2: Navigation Links */}
        <nav className="hidden lg:flex items-center gap-6">
          {navLinks.map((l) => {
            const isActive = currentPath === l.path;
            return (
              <button
                key={l.path}
                type="button"
                onClick={() => handleLinkClick(l.path)}
                aria-current={isActive ? 'page' : undefined}
                className={`font-ui text-[14.5px] tracking-[-0.008em] transition-opacity cursor-pointer whitespace-nowrap shrink-0 pb-0.5 border-b ${
                  isActive
                    ? transparentOverHero
                      ? 'border-[#0d0c0b] text-[#0d0c0b] font-medium opacity-100'
                      : 'border-[var(--color-ink)] text-[var(--color-ink)] font-medium opacity-100'
                    : transparentOverHero
                      ? 'border-transparent text-[#0d0c0b] opacity-75 hover:opacity-100'
                      : 'border-transparent text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {l.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Actions + Theme + Lang + Auth */}
        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          <LangToggle />
          <ThemeToggle />

          {sessionUser ? (
            <div className={`flex items-center gap-2 border-l pl-3 ${
              transparentOverHero ? 'border-[#0d0c0b]/15' : 'border-[var(--color-line)]'
            }`}>
              {sessionUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleLinkClick('/admin')}
                  className="flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <IconShield className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{t('navAdmin')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleLinkClick('/dashboard')}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition cursor-pointer whitespace-nowrap shrink-0 ${
                  transparentOverHero
                    ? 'border-[#0d0c0b]/25 bg-[#0d0c0b]/5 text-[#0d0c0b] hover:bg-[#0d0c0b]/10'
                    : 'border-[var(--color-line)] bg-[var(--color-raise)] text-[var(--color-ink)] hover:border-[var(--color-line-highlight)]'
                }`}
              >
                <IconUser className="h-3.5 w-3.5 text-[#D6523A]" />
                <span>{t('navDashboard')}</span>
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:text-rose-500 hover:border-rose-500/30 transition cursor-pointer whitespace-nowrap shrink-0 ${
                  transparentOverHero
                    ? 'border-[#0d0c0b]/15 bg-white/40 text-[#0d0c0b]/75'
                    : 'border-[var(--color-line)] bg-[var(--color-raise)]/60 text-[var(--color-muted)]'
                }`}
                title={t('navLogout')}
                aria-label={t('navLogout')}
              >
                <IconLogout className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{t('navLogout')}</span>
              </button>
            </div>
          ) : sessionChecked ? (
            <div className={`flex items-center gap-2 border-l pl-3 ${
              transparentOverHero ? 'border-[#0d0c0b]/15' : 'border-[var(--color-line)]'
            }`}>
              <button
                type="button"
                onClick={() => handleLinkClick('/login')}
                className={`px-2.5 py-1.5 font-ui text-[13.5px] font-medium tracking-[-0.008em] transition cursor-pointer whitespace-nowrap shrink-0 ${
                  transparentOverHero
                    ? 'text-[#0d0c0b]/80 hover:text-[#0d0c0b]'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {t('navLogin')}
              </button>
              <button
                type="button"
                onClick={() => handleLinkClick('/register')}
                className={`rounded-full border px-3.5 py-1.5 font-ui text-[13px] font-medium tracking-[-0.008em] transition cursor-pointer whitespace-nowrap shrink-0 ${
                  transparentOverHero
                    ? 'border-[#0d0c0b]/20 bg-white/55 text-[#0d0c0b] hover:border-[#0d0c0b]/50'
                    : 'border-[var(--color-line)] bg-[var(--color-raise)] text-[var(--color-ink)] hover:border-[var(--color-line-highlight)]'
                }`}
              >
                {t('navSignup')}
              </button>
            </div>
          ) : (
            <div className="h-8 w-28 border-l border-[var(--color-line)] pl-3" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => handleLinkClick('/project')}
            className="cr-pill cr-nav-pill ml-1"
          >
            <span>{t('navStartProject')}</span>
          </button>
        </div>

        {/* Mobile menu actions */}
        <div className="flex items-center gap-2 md:hidden">
          <button
            type="button"
            onClick={() => handleLinkClick('/project')}
            className="cr-pill cr-nav-pill"
          >
            <span>{t('navStartProject')}</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className={`rounded-full p-2 transition min-h-[38px] min-w-[38px] flex items-center justify-center ${
              transparentOverHero ? 'text-[#0d0c0b] hover:bg-[#0d0c0b]/10' : 'text-[var(--color-ink)] hover:bg-[var(--color-raise)]'
            }`}
            aria-label="Toggle mobile menu"
          >
            {mobileMenuOpen ? <IconX className="h-5 w-5" /> : <IconMenu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-b border-[var(--color-line)] bg-[var(--color-panel)] px-5 py-5 shadow-2xl md:hidden">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[var(--color-line)]">
            <div className="flex items-center gap-2">
              <LangToggle />
              <ThemeToggle />
            </div>
            {sessionUser && (
              <span className="font-mono text-xs text-[var(--color-orchid)] truncate max-w-[140px]">
                {sessionUser.name}
              </span>
            )}
          </div>

          <div className="space-y-1.5 py-4">
            {navLinks.map((l) => (
              <button
                key={l.path}
                type="button"
                onClick={() => handleLinkClick(l.path)}
                className="block w-full text-left rounded-lg px-3 py-2.5 font-ui text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-raise)]"
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="pt-3 border-t border-[var(--color-line)] space-y-2">
            <button
              type="button"
              onClick={() => handleLinkClick('/project')}
              className="btn-grad w-full py-3 rounded-lg text-center font-ui text-sm font-bold uppercase tracking-[0.14em] text-white shadow"
            >
              {t('navStartProject')}
            </button>

            {sessionUser ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  {sessionUser.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => handleLinkClick('/admin')}
                      className="flex-1 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-center font-mono text-xs text-amber-300"
                    >
                      {t('navAdmin')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleLinkClick('/dashboard')}
                    className="flex-1 py-2.5 rounded-xl border border-[#D6523A]/40 bg-[#D6523A]/15 text-center font-mono text-xs text-[var(--color-ink)]"
                  >
                    {t('navDashboard')}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full py-2.5 rounded-xl border border-[var(--color-line)] text-center font-mono text-xs text-[var(--color-muted)] hover:text-rose-400"
                >
                  {t('navLogout')}
                </button>
              </div>
            ) : sessionChecked ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleLinkClick('/login')}
                  className="flex-1 py-2.5 rounded-xl border border-[var(--color-line)] text-center font-ui text-xs font-bold uppercase tracking-wider text-[var(--color-ink)]"
                >
                  {t('navLogin')}
                </button>
                <button
                  type="button"
                  onClick={() => handleLinkClick('/register')}
                  className="flex-1 py-2.5 rounded-xl bg-[var(--color-raise)] text-center font-ui text-xs font-bold uppercase tracking-wider text-[#D6523A]"
                >
                  {t('navSignup')}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </header>
  );
}
