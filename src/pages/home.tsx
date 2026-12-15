import { useEffect } from 'react';
import { Reveal, Marquee, TiltCard } from '@/components/motion';
import { ScrubbedPanelHero } from '@/components/scrubbed-panel-hero';
import { TaglineStrip } from '@/components/chrome/tagline-strip';
import {
  IconArrow,
  IconCheck,
  IconShield,
  IconClock,
  IconActivity,
  IconSpark,
  IconDiscord,
  IconInstagram,
} from '@/components/icons';
import { SERVICE_DEFINITIONS } from '@/lib/service-meta';
import { OFFICIAL_CHANNELS } from '@/lib/store';
import { useI18n } from '@/lib/i18n';

interface HomePageProps {
  navigate: (path: string) => void;
  initialSection?: string;
}

export function HomePage({ navigate, initialSection }: HomePageProps) {
  const { language, t } = useI18n();
  const isHi = language === 'hi';

  useEffect(() => {
    const target =
      initialSection ||
      (typeof window !== 'undefined' && window.location.hash
        ? window.location.hash.slice(1)
        : null);
    if (target === 'process' || target === 'community' || target === 'services') {
      const timer = setTimeout(() => {
        const el = document.getElementById(target);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth' });
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [initialSection]);

  const PILLARS = [
    {
      icon: IconClock,
      title: t('pillar1Title'),
      body: t('pillar1Desc'),
    },
    {
      icon: IconShield,
      title: t('pillar2Title'),
      body: t('pillar2Desc'),
    },
    {
      icon: IconActivity,
      title: t('pillar3Title'),
      body: t('pillar3Desc'),
    },
    {
      icon: IconSpark,
      title: t('pillar4Title'),
      body: t('pillar4Desc'),
    },
  ];

  const STEPS = [
    {
      n: '01',
      meta: isHi ? 'निःशुल्क अनुरोध' : 'Free Intake',
      title: t('step1Title'),
      body: t('step1Desc'),
    },
    {
      n: '02',
      meta: isHi ? '< 24 घंटे' : '< 24h SLA',
      title: t('step2Title'),
      body: t('step2Desc'),
    },
    {
      n: '03',
      meta: isHi ? 'लाइव डैशबोर्ड' : 'Live Dashboard',
      title: t('step3Title'),
      body: t('step3Desc'),
    },
    {
      n: '04',
      meta: isHi ? 'पूर्ण डिलीवरी' : 'Full Handover',
      title: t('step4Title'),
      body: t('step4Desc'),
    },
  ];

  return (
    <div className="relative overflow-x-clip">
      {/* ---------------- SCROLL-SCRUBBED 3-PANEL EDITORIAL HERO ---------------- */}
      <ScrubbedPanelHero navigate={navigate} />

      {/* ---------------- LOWER OPAQUE EDITORIAL STUDIO SECTIONS ---------------- */}
      <div className="relative z-30 border-t border-[var(--color-line)] bg-[var(--color-void)]">
        {/* Announcement & Services Marquee */}
        <TaglineStrip />
        <Marquee items={SERVICE_DEFINITIONS.map((s) => s.name)} />

        {/* 7 Disciplines (Original Content) */}
        <section id="services" className="relative mx-auto max-w-7xl px-4 sm:px-6 py-16 sm:py-24 lg:px-8 scroll-mt-20">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-[var(--color-line)] pb-8">
            <Reveal className="max-w-2xl">
              <span className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--color-orchid)]">
                {t('servicesHeadingKicker')} &middot; {t('tagline')}
              </span>
              <h2 className="mt-3 font-display text-3xl sm:text-5xl font-normal leading-[1.02] tracking-[-0.03em] text-[var(--color-ink)] text-balance">
                {t('servicesTitle')}
              </h2>
              <p className="mt-4 text-sm sm:text-base leading-relaxed text-[var(--color-muted)] max-w-xl">
                {t('servicesSubtitle')}
              </p>
            </Reveal>

            <Reveal delay={0.1}>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/project')}
                  className="btn-grad group inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 font-ui text-sm font-medium tracking-[-0.008em] text-white cursor-pointer"
                >
                  <span>{t('heroCtaPrimary')}</span>
                  <IconArrow className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/services')}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-panel)] px-6 py-3 font-ui text-sm font-medium tracking-[-0.008em] text-[var(--color-ink)] hover:border-[var(--color-ink)] transition cursor-pointer"
                >
                  <span>{t('heroCtaSecondary')}</span>
                </button>
              </div>
            </Reveal>
          </div>

          {/* Original Verifiable Metrics Strip */}
          <div className="mt-8 grid grid-cols-3 gap-4 border-b border-[var(--color-line)] pb-8">
            <div>
              <p className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-[var(--color-ink)]">
                {SERVICE_DEFINITIONS.length}
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-[var(--color-faint)]">
                {t('heroStat1Label')}
              </p>
            </div>
            <div>
              <p className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-[var(--color-ink)]">
                100%
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-[var(--color-faint)]">
                {t('heroStat2Label')}
              </p>
            </div>
            <div>
              <p className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-[var(--color-orchid)]">
                &lt; 24h
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-[var(--color-faint)]">
                {t('heroStat3Label')}
              </p>
            </div>
          </div>

          <div className="mt-10 sm:mt-14 grid gap-5 sm:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SERVICE_DEFINITIONS.map((service, i) => (
              <Reveal key={service.slug} delay={i * 0.04} className={i === 6 ? 'sm:col-span-2 lg:col-span-1' : ''}>
                <TiltCard
                  onClick={() => navigate(`/services/${service.slug}`)}
                  className="glass group relative flex h-full flex-col justify-between rounded-2xl p-6 sm:p-7 cursor-pointer hover:border-[var(--color-line-highlight)]"
                >
                  <div>
                    <div className="flex items-center justify-between border-b border-[var(--color-line-subtle)] pb-3">
                      <span className="font-mono text-xs font-medium tracking-[0.12em] text-[var(--color-orchid)]">
                        0{i + 1}
                      </span>
                      <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--color-faint)]">
                        {t('customScopeBadge')}
                      </span>
                    </div>

                    <h3 className="mt-5 font-display text-2xl font-medium tracking-[-0.02em] text-[var(--color-ink)] group-hover:text-[var(--color-orchid)] transition-colors">
                      {service.name}
                    </h3>
                    <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-muted)]">
                      {service.tagline}
                    </p>

                    <ul className="mt-5 space-y-1.5 border-t border-[var(--color-line-subtle)] pt-4 text-xs text-[var(--color-muted)]">
                      {service.features.slice(0, 3).map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <span className="text-[var(--color-orchid)] shrink-0">&middot;</span>
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-[var(--color-line)] pt-4 font-ui text-xs font-medium tracking-[0.04em] text-[var(--color-ink)] group-hover:text-[var(--color-orchid)] transition-colors">
                    <span>{t('viewService')}</span>
                    <IconArrow className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </div>
                </TiltCard>
              </Reveal>
            ))}
          </div>
        </section>

        {/* How We Work — Editorial Process Grid */}
        <section id="process" className="relative border-y border-[var(--color-line)] bg-[var(--color-abyss)] py-16 sm:py-24 scroll-mt-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_320px] items-end gap-8 pb-10 border-b border-[var(--color-line)]">
              <Reveal>
                <span className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--color-orchid)]">
                  {t('processKicker')}
                </span>
                <h2 className="mt-3 font-display text-3xl sm:text-5xl font-normal leading-[1.02] tracking-[-0.03em] text-[var(--color-ink)] text-balance">
                  {t('processTitle')}
                </h2>
              </Reveal>

              <Reveal delay={0.08}>
                <p className="text-sm leading-relaxed text-[var(--color-muted)]">
                  {t('taglineBanner')}
                </p>
              </Reveal>
            </div>

            <div className="divide-y divide-[var(--color-line)] border-b border-[var(--color-line)]">
              {STEPS.map((s) => (
                <div
                  key={s.n}
                  className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4 md:gap-10 py-8 sm:py-10 items-start"
                >
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs font-semibold tracking-[0.16em] text-[var(--color-orchid)]">
                        {s.n}
                      </span>
                      <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--color-faint)]">
                        {s.meta}
                      </span>
                    </div>
                    <h3 className="mt-2 font-display text-lg sm:text-xl font-medium tracking-[-0.015em] text-[var(--color-ink)]">
                      {s.title}
                    </h3>
                  </div>

                  <p className="font-ui text-base sm:text-lg leading-relaxed text-[var(--color-muted)] max-w-2xl">
                    {s.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Philosophy Pillars */}
        <section className="relative py-16 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 grid gap-10 sm:gap-12 lg:grid-cols-[0.9fr_1.1fr]">
            <Reveal>
              <span className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--color-orchid)]">
                {t('pillarsKicker')}
              </span>
              <h2 className="mt-3 font-display text-3xl sm:text-5xl font-normal leading-[1.02] tracking-[-0.03em] text-[var(--color-ink)] text-balance">
                {t('pillarsTitle')}
              </h2>
              <p className="mt-4 sm:mt-5 text-sm sm:text-base leading-relaxed text-[var(--color-muted)]">
                We operate as a compact, senior engineering team. No bureaucratic layers or outsourced handoffs — the experts you consult with are the engineers executing your build.
              </p>

              <div className="mt-6 sm:mt-8 rounded-2xl border border-[var(--color-line)] bg-[var(--color-panel)] p-5 sm:p-6 space-y-2.5">
                <div className="flex items-center gap-2 font-display text-lg font-medium tracking-[-0.015em] text-[var(--color-ink)]">
                  <IconCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Verified Direct Dialogue</span>
                </div>
                <p className="text-xs sm:text-sm text-[var(--color-muted)] leading-relaxed">
                  We evaluate timeline, technical feasibility, and production milestones before any contract is finalized.
                </p>
              </div>
            </Reveal>

            <div className="grid gap-4 sm:grid-cols-2">
              {PILLARS.map((p, i) => (
                <Reveal key={p.title} delay={i * 0.06}>
                  <div className="glass h-full rounded-2xl p-6">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--color-line)] bg-[var(--color-raise)] text-[var(--color-orchid)] mb-4">
                      <p.icon className="h-5 w-5" />
                    </span>
                    <h3 className="font-display text-lg font-medium tracking-[-0.015em] text-[var(--color-ink)]">
                      {p.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted)]">
                      {p.body}
                    </p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Community */}
        <section id="community" className="relative border-y border-[var(--color-line)] bg-[var(--color-abyss)] py-16 sm:py-20 scroll-mt-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex flex-col lg:flex-row items-center justify-between gap-8 sm:gap-10">
            <Reveal className="max-w-2xl">
              <span className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--color-orchid)]">
                {t('communityKicker')}
              </span>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl font-normal leading-[1.05] tracking-[-0.025em] text-[var(--color-ink)]">
                {t('communityTitle')}
              </h2>
              <p className="mt-3 sm:mt-4 text-sm sm:text-base text-[var(--color-muted)] leading-relaxed">
                {t('communityDesc')}
              </p>
            </Reveal>

            <Reveal delay={0.12} className="w-full lg:w-auto">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 sm:gap-4 w-full">
                <a
                  href={OFFICIAL_CHANNELS.discord}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center gap-3 rounded-full border border-[#5865F2]/35 bg-[#5865F2]/10 px-6 py-3.5 transition hover:-translate-y-0.5 hover:bg-[#5865F2]/18 w-full sm:w-auto"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#5865F2] text-white">
                    <IconDiscord className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-left min-w-0">
                    <span className="block font-ui text-sm font-medium text-[var(--color-ink)] truncate">
                      {t('joinDiscord')}
                    </span>
                  </span>
                </a>

                <a
                  href={OFFICIAL_CHANNELS.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center gap-3 rounded-full border border-rose-500/30 bg-rose-500/10 px-6 py-3.5 transition hover:-translate-y-0.5 hover:bg-rose-500/18 w-full sm:w-auto"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 text-white">
                    <IconInstagram className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-left min-w-0">
                    <span className="block font-ui text-sm font-medium text-[var(--color-ink)] truncate">
                      {t('followInstagram')}
                    </span>
                  </span>
                </a>
              </div>
            </Reveal>
          </div>
        </section>

        {/* CTA */}
        <section className="relative mx-auto max-w-7xl px-4 sm:px-6 py-16 sm:py-24 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl border border-[var(--color-line)] bg-[var(--color-panel)] px-6 sm:px-16 py-12 sm:py-16 text-center shadow-sm">
            <Reveal>
              <h2 className="mx-auto max-w-2xl font-display text-3xl sm:text-5xl font-normal leading-[1.02] tracking-[-0.03em] text-[var(--color-ink)] text-balance">
                {t('ctaTitle')}
              </h2>
              <p className="mx-auto mt-3 sm:mt-4 max-w-xl text-sm sm:text-base text-[var(--color-muted)]">
                {t('ctaSubtitle')}
              </p>

              <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3.5 sm:gap-4 max-w-md sm:max-w-none mx-auto">
                <button
                  type="button"
                  onClick={() => navigate('/project')}
                  className="btn-grad group inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 font-ui text-sm font-medium tracking-[-0.008em] text-white cursor-pointer w-full sm:w-auto"
                >
                  <span>{t('ctaButton')}</span>
                  <IconArrow className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/contact')}
                  className="inline-flex items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-raise)] px-7 py-3.5 font-ui text-sm font-medium tracking-[-0.008em] text-[var(--color-ink)] hover:border-[var(--color-ink)] transition cursor-pointer w-full sm:w-auto"
                >
                  <span>{t('navContact')}</span>
                </button>
              </div>

              <div className="mt-8 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3 sm:gap-6 font-mono text-[11px] sm:text-xs text-[var(--color-faint)]">
                <span className="inline-flex items-center gap-1.5">
                  <IconCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Zero Public Markup</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <IconCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Custom Negotiated Scope</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <IconCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Real-Time Milestone Tracking</span>
                </span>
              </div>
            </Reveal>
          </div>
        </section>
      </div>
    </div>
  );
}
