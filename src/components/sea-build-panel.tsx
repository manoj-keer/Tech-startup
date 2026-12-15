import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BACK_PETALS,
  FRONT_PETALS,
  FRONT_PETAL_COLORS,
} from '@/lib/sea-ring-data';
import {
  PetalLayer,
  SeaSceneBackground,
  usePointerParallax,
} from '@/components/sea-layers';
import { OFFICIAL_CHANNELS } from '@/lib/store';
import { useToast } from './toast';

interface SeaBuildPanelProps {
  onApplyToIntake?: (draft: { what: string; who: string; when: string }) => void;
  active?: boolean;
}

const TIMELINES = ['in 6 weeks', 'by next month', "when it's ready"] as const;

export function SeaBuildPanel({ onApplyToIntake, active = true }: SeaBuildPanelProps) {
  const { push } = useToast();
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  });

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [entered, setEntered] = useState(false);
  const [what, setWhat] = useState('');
  const [who, setWho] = useState('');
  const [when, setWhen] = useState<string>(TIMELINES[0]);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [sendTransform, setSendTransform] = useState({ x: 0, y: 0 });

  const sceneRef = useRef<HTMLDivElement | null>(null);
  const petalsRef = useRef<HTMLDivElement | null>(null);

  const parallaxLayers = useMemo(
    () => [
      { ref: sceneRef, depth: 10 },
      { ref: petalsRef, depth: 22 },
    ],
    [],
  );
  usePointerParallax(parallaxLayers, !reducedMotion && active);

  useEffect(() => {
    const timer = window.setTimeout(() => setEntered(true), 60);
    return () => window.clearTimeout(timer);
  }, []);

  const whatPlaceholder = 'a custom web platform';
  const whoPlaceholder = 'startups & creators';

  const composedSentence = `Hi THE CREATORS, I'm creating ${what.trim() || whatPlaceholder} for ${who.trim() || whoPlaceholder}, and I want it ${when}. Could we talk?`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(composedSentence);
      setCopiedNotice(true);
      push('success', 'Brief copied to clipboard.');
      window.setTimeout(() => setCopiedNotice(false), 1600);
    } catch {
      push('error', 'Could not copy to clipboard.');
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'THE CREATORS — Project Brief',
          text: composedSentence,
        });
        return;
      } catch {
        // Fall through to copy
      }
    }
    await handleCopy();
  };

  const handleSend = () => {
    const draft = {
      what: what.trim() || whatPlaceholder,
      who: who.trim() || whoPlaceholder,
      when,
    };
    if (onApplyToIntake) {
      onApplyToIntake(draft);
      push('info', 'Quick brief loaded into the full project intake form below.');
      return;
    }
    const subject = encodeURIComponent('A new project brief');
    const body = encodeURIComponent(composedSentence);
    window.location.href = `mailto:${OFFICIAL_CHANNELS.email}?subject=${subject}&body=${body}`;
  };

  const renderHeadlineLine = (words: string[], startIndex: number) =>
    words.map((word, idx) => {
      const globalIdx = startIndex + idx;
      return (
        <span key={`${word}-${globalIdx}`}>
          <span
            className="inline-block overflow-hidden align-bottom"
            style={{ paddingBottom: '0.08em', marginBottom: '-0.08em' }}
          >
            <span
              className="inline-block transition-transform duration-800"
              style={{
                transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                transitionDelay: `${(0.15 + 0.06 * globalIdx).toFixed(2)}s`,
                transform: entered || reducedMotion ? 'translateY(0%)' : 'translateY(110%)',
              }}
            >
              {word}
            </span>
          </span>
          {idx < words.length - 1 ? ' ' : ''}
        </span>
      );
    });

  return (
    <div id="view-build" className="w-full">
      <div
        className="relative flex flex-col items-center mx-[10px] lg:mx-[calc(22*var(--u))] mt-2 lg:mt-0 pb-8 lg:pb-12 min-h-[520px] lg:min-h-[640px] rounded-[20px] lg:rounded-[24px] overflow-hidden bg-[var(--color-abyss)]"
      >
        <SeaSceneBackground
          sceneRef={sceneRef}
          active={active}
          revealed
          objectPosition="50% 70%"
          reducedMotion={reducedMotion}
        />

        {/* All 17 Petals in back layer */}
        <PetalLayer
          petals={[...BACK_PETALS, ...FRONT_PETALS]}
          colors={[
            ...BACK_PETALS.map((_, i) => (i % 2 === 0 ? '#FFFFFF' : '#D6EEF3')),
            ...FRONT_PETAL_COLORS,
          ]}
          layerRef={petalsRef}
          zIndex={1}
          reducedMotion={reducedMotion}
        />

        {/* Centred two-line dark navy headline sitting over the bright sunlit sky */}
        <h1
          className="relative z-[3] text-center font-serif-editorial font-[460] text-[#0E2A3B] mt-8 sm:mt-12 lg:mt-[calc(58*var(--u))] px-3 text-[40px] leading-[38px] sm:text-[60px] sm:leading-[56px] lg:text-[calc(78*var(--u))] lg:leading-[calc(70*var(--u))] tracking-[-0.015em]"
          style={{ textWrap: 'balance' }}
        >
          <span className="sr-only">THE CREATORS: Build, Break, On Demand.</span>
          {renderHeadlineLine(['We', 'take', 'ideas'], 0)}
          <br />
          {renderHeadlineLine(['from', 'sketch', 'to', 'ship.'], 3)}
        </h1>

        {/* Dark-glass fill-in-the-blanks Brief Card */}
        <div
          className="relative z-[3] mt-7 sm:mt-10 lg:mt-[calc(44*var(--u))] w-[calc(100%-24px)] max-w-[560px] rounded-[14px] lg:rounded-[16px] p-5 sm:p-7 flex flex-col gap-3.5 transition-all duration-900"
          style={{
            background: 'color-mix(in srgb, #141C22 86%, transparent)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            boxShadow: '0 40px 80px -40px rgba(0, 0, 0, 0.8), inset 0 0 0 1px rgba(238, 244, 246, 0.08)',
            opacity: entered || reducedMotion ? 1 : 0,
            transform: entered || reducedMotion ? 'translateY(0)' : 'translateY(16px)',
            transitionDelay: '0.35s',
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <p className="font-mono text-[10px] sm:text-[11px] tracking-[0.1em] uppercase text-[#9FB4BF]">
            SHARE WHAT YOU&apos;RE CREATING
          </p>

          <div className="font-serif-editorial text-[21px] leading-[34px] sm:text-[25.5px] sm:leading-[41px] text-[#EEF4F6]">
            <span>I&apos;m creating </span>
            <input
              type="text"
              value={what}
              onChange={(e) => setWhat(e.target.value)}
              placeholder={whatPlaceholder}
              aria-label="What are you creating"
              className="inline-block bg-transparent border-b-[1.5px] border-[#647C8A] focus:border-[#3AA8D0] outline-none text-[#EEF4F6] placeholder:text-[#647C8A] transition-colors max-w-full w-[11.5em] sm:w-[11.5em]"
            />
            <br className="hidden sm:inline" />{' '}
            <span>for </span>
            <input
              type="text"
              value={who}
              onChange={(e) => setWho(e.target.value)}
              placeholder={whoPlaceholder}
              aria-label="Who is it for"
              className="inline-block bg-transparent border-b-[1.5px] border-[#647C8A] focus:border-[#3AA8D0] outline-none text-[#EEF4F6] placeholder:text-[#647C8A] transition-colors max-w-full w-[8.5em] sm:w-[8.5em]"
            />
            <span>, and I want it </span>
            <br className="hidden sm:inline" />
            <span role="radiogroup" aria-label="Preferred timeline" className="inline">
              {TIMELINES.map((option, idx) => {
                const isSelected = when === option;
                return (
                  <span key={option}>
                    {idx === 1 && ' '}
                    {idx === 2 && ' / '}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setWhen(option)}
                      className="group relative inline-block cursor-pointer px-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3AA8D0] rounded"
                      style={{ color: isSelected ? '#FFFFFF' : '#9FB4BF' }}
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-[-0.08em] top-[0.12em] bottom-[0.04em] rounded-[0.22em] bg-[#1E86AC] transition-transform duration-500"
                        style={{
                          transformOrigin: 'left center',
                          transform: isSelected ? 'scaleX(1)' : 'scaleX(0)',
                          transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                      />
                      <span className="relative z-10">{option}</span>
                    </button>
                  </span>
                );
              })}
              <span>.</span>
            </span>
          </div>

          <p className="font-mono text-[10px] sm:text-[11px] tracking-[0.1em] uppercase text-[#9FB4BF]">
            GOES TO {OFFICIAL_CHANNELS.email.toUpperCase()}. SENIOR RESPONSE WITHIN 24H.
          </p>

          <div className="mt-1 flex flex-wrap items-center gap-3.5">
            {/* Asterisk Copy button */}
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy this brief"
              title="Copy this brief"
              className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-[rgba(238,244,246,0.16)] text-[#9FB4BF] hover:border-[#EEF4F6] hover:text-[#EEF4F6] transition cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] sm:h-5 sm:w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5L4.2 16.5" />
              </svg>
            </button>

            {/* Target/Orbit Share button */}
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share this brief"
              title="Share this brief"
              className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-[rgba(238,244,246,0.16)] text-[#9FB4BF] hover:border-[#EEF4F6] hover:text-[#EEF4F6] transition cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] sm:h-5 sm:w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <circle cx="12" cy="12" r="8" />
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v2M12 20v2M2 12h2M20 12h2" />
              </svg>
            </button>

            {copiedNotice && (
              <span className="font-mono text-[11px] text-[#3AA8D0] tracking-wider">
                Brief copied
              </span>
            )}

            {/* Magnetic primary CTA button */}
            <button
              type="button"
              onClick={handleSend}
              onMouseMove={(e) => {
                if (reducedMotion) return;
                const r = e.currentTarget.getBoundingClientRect();
                const dx = e.clientX - (r.left + r.width / 2);
                const dy = e.clientY - (r.top + r.height / 2);
                setSendTransform({ x: dx * 0.3, y: dy * 0.4 });
              }}
              onMouseLeave={() => setSendTransform({ x: 0, y: 0 })}
              className="ml-auto inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#1E86AC] hover:bg-[#2597C0] px-5 font-mono text-[12px] sm:text-[13px] font-medium text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              style={{
                transform: `translate3d(${sendTransform.x.toFixed(1)}px, ${sendTransform.y.toFixed(1)}px, 0)`,
                transition: sendTransform.x === 0 ? 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s' : 'background-color 0.2s',
              }}
            >
              <span>{onApplyToIntake ? 'Apply to Brief Form ↗' : 'Send to Studio ↗'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Under-panel studio signature strip */}
      <div
        className="mx-auto max-w-7xl px-6 sm:px-10 pt-5 pb-2 flex flex-wrap items-center justify-between gap-6 border-b border-[var(--color-line)] pb-6 transition-all duration-700"
        style={{
          opacity: entered || reducedMotion ? 1 : 0,
          transitionDelay: '0.55s',
        }}
      >
        <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--color-muted)]">
          SEVEN DISCIPLINES · CUSTOM SCOPED
        </span>
        <div className="flex flex-wrap items-center gap-8 sm:gap-12 font-serif-editorial text-[22px] sm:text-[26px] text-[var(--color-ink)]">
          <span className="inline-flex items-center gap-2.5">
            <svg viewBox="0 0 42 16" className="w-[36px] sm:w-[42px] text-[var(--color-muted)]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M2 10c5-8 9 4 14-2s9 6 14-2 6 4 10 0" />
            </svg>
            <span>Software &amp; Web</span>
          </span>
          <span className="inline-flex items-center gap-2.5">
            <svg viewBox="0 0 42 16" className="w-[36px] sm:w-[42px] text-[var(--color-muted)]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 13L13 3l8 7 8-6 11 9" />
            </svg>
            <span>Media &amp; Design</span>
          </span>
        </div>
      </div>
    </div>
  );
}
