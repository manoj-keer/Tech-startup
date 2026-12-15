import { useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';

// 1920x1080, 10.04s, 241 frames, all-intra — every frame is a keyframe,
// which is why a scroll scrub can land on an exact frame instantly.
const VIDEO_URL =
  'https://d2ol7oe51mr4n9.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/45567745-d826-44a2-a5ce-7ef670944e60.mp4';

// Each panel owns [fadeInStart, fadeInEnd, fadeOutStart, fadeOutEnd] in 0..1 hero progress.
// The gaps between fadeOutEnd and the next panel's fadeInStart are deliberate dead zones —
// video only — so two panels are never readable at once.
const CUES: readonly [number, number, number, number][] = [
  [0.0, 0.0, 0.15, 0.23],
  [0.35, 0.43, 0.57, 0.65],
  [0.77, 0.85, 1.1, 1.2],
];

const DRIFT = 22; // px of counter-scroll travel per panel

// Persist fetched blob URL across client-side route transitions during the same session
let cachedBlobUrl: string | null = null;

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function ramp(p: number, a: number, b: number): number {
  if (b <= a) return p >= b ? 1 : 0;
  return smooth(clamp((p - a) / (b - a), 0, 1));
}

interface ScrubbedPanelHeroProps {
  navigate: (path: string) => void;
}

export function ScrubbedPanelHero({ navigate }: ScrubbedPanelHeroProps) {
  const { language, t } = useI18n();
  const isHi = language === 'hi';

  const bootRef = useRef<HTMLDivElement>(null);
  const bootBarRef = useRef<HTMLElement>(null);
  const bootPctRef = useRef<HTMLParagraphElement>(null);
  const meterRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLElement>(null);
  const clipRef = useRef<HTMLVideoElement>(null);
  const panel0Ref = useRef<HTMLElement>(null);
  const panel1Ref = useRef<HTMLElement>(null);
  const panel2Ref = useRef<HTMLElement>(null);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    const boot = bootRef.current;
    const bootBar = bootBarRef.current;
    const bootPct = bootPctRef.current;
    const meter = meterRef.current;
    const track = trackRef.current;
    const clip = clipRef.current;
    const panels = [panel0Ref.current, panel1Ref.current, panel2Ref.current].filter(
      (p): p is HTMLElement => Boolean(p)
    );

    if (!boot || !bootBar || !bootPct || !meter || !track || !clip || panels.length === 0) {
      return;
    }

    let progress = 0; // 0..1 across hero scroll track
    let pageProgress = 0; // 0..1 down the entire page for the top hairline meter
    let seekTo = 0;
    let seekAt = 0;
    let duration = 0;
    let ready = false;
    let started = false;
    let attached = false;
    let destroyed = false;
    let rafId = 0;

    let bailTimer: ReturnType<typeof setTimeout> | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const readScroll = () => {
      const trackRect = track.getBoundingClientRect();
      const maxHero = Math.max(1, track.offsetHeight - window.innerHeight);
      const scrolledHero = clamp(-trackRect.top, 0, maxHero);
      progress = clamp(scrolledHero / maxHero, 0, 1);
      if (duration) seekTo = progress * duration;

      const maxPage = document.documentElement.scrollHeight - window.innerHeight;
      pageProgress = maxPage > 0 ? clamp(window.pageYOffset / maxPage, 0, 1) : 0;
    };

    const paint = () => {
      meter.style.transform = `scaleX(${pageProgress})`;
      for (let i = 0; i < panels.length; i++) {
        const el = panels[i];
        const c = CUES[i];
        const enter = ramp(progress, c[0], c[1]);
        const leave = ramp(progress, c[2], c[3]);
        const o = enter * (1 - leave);
        const y = (1 - enter) * DRIFT - leave * DRIFT;
        el.style.opacity = String(o);
        el.style.transform = `translate3d(0,${y}px,0)`;
        el.style.pointerEvents = o > 0.6 ? 'auto' : 'none';
      }
    };

    const frame = () => {
      if (destroyed) return;
      if (ready && duration) {
        const gap = seekTo - seekAt;
        if (Math.abs(gap) > 0.0008) {
          seekAt += gap * 0.115; // easing factor — turns jumpy scrub into smooth frame travel
          if (clip.readyState >= 2 && !clip.seeking) {
            try {
              clip.currentTime = seekAt;
            } catch {
              // Ignore seek errors prior to frame unlock
            }
          }
        }
      }
      paint();
      rafId = window.requestAnimationFrame(frame);
    };

    const setProgress = (f: number) => {
      const clamped = clamp(f, 0, 1);
      bootBar.style.transform = `scaleX(${clamped})`;
      bootPct.textContent = `LOADING ${Math.round(clamped * 100)}%`;
    };

    const start = () => {
      if (started || destroyed) return;
      started = true;
      ready = true;
      boot.classList.add('done');
      readScroll();
      seekAt = seekTo;
    };

    const onLoadedMetadata = () => {
      duration = clip.duration || 0;
      clip.pause();
      readScroll();
      seekAt = seekTo;
      try {
        clip.currentTime = seekAt;
      } catch {
        // Ignore initial seek rejection on locked devices
      }
    };

    const attach = (src: string) => {
      if (attached || destroyed) return;
      attached = true;

      clip.addEventListener('loadedmetadata', onLoadedMetadata);
      clip.addEventListener('loadeddata', start);
      clip.addEventListener('canplaythrough', start);
      clip.addEventListener('error', start);

      clip.src = src;
      clip.load();
      stallTimer = setTimeout(start, 12000);
    };

    // Fetch the MP4 as a fully buffered blob first, because seeking inside a buffered blob
    // is near-instant while HTTP range requests over the network behave like a slideshow.
    const preload = () => {
      if (cachedBlobUrl) {
        setProgress(1);
        attach(cachedBlobUrl);
        return;
      }

      bailTimer = setTimeout(() => {
        if (attached || destroyed) return;
        try {
          abortController?.abort();
        } catch {
          // Ignore abort errors
        }
        setProgress(1);
        attach(VIDEO_URL);
      }, 15000);

      fetch(VIDEO_URL, abortController ? { signal: abortController.signal } : undefined)
        .then((res) => {
          if (!res.ok || !res.body) {
            throw new Error('Failed to fetch stream body');
          }
          const headerLen = res.headers.get('content-length');
          const total = headerLen ? parseInt(headerLen, 10) : 0;
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let got = 0;

          const pump = (): Promise<Blob> =>
            reader.read().then((r) => {
              if (r.done) {
                return new Blob(chunks as unknown as BlobPart[], { type: 'video/mp4' });
              }
              if (r.value) {
                chunks.push(r.value);
                got += r.value.byteLength;
                // 11e6 fallback approximates byte size if server omits content-length
                setProgress(total ? got / total : Math.min(got / 11e6, 0.95));
              }
              return pump();
            });

          return pump();
        })
        .then((blob) => {
          if (bailTimer) clearTimeout(bailTimer);
          if (destroyed) return;
          setProgress(1);
          const url = URL.createObjectURL(blob);
          cachedBlobUrl = url;
          attach(url);
        })
        .catch(() => {
          if (bailTimer) clearTimeout(bailTimer);
          if (destroyed) return;
          setProgress(1);
          attach(VIDEO_URL);
        });
    };

    // iOS will not paint a frame from a video that has never been played,
    // so nudge it once on the first interaction and pause immediately.
    const unlock = () => {
      const p = clip.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          clip.pause();
        }).catch(() => {});
      } else {
        clip.pause();
      }
    };

    const unlockEvents = ['touchstart', 'pointerdown', 'wheel', 'keydown'] as const;
    unlockEvents.forEach((ev) => {
      window.addEventListener(ev, unlock, { once: true, passive: true });
    });

    window.addEventListener('scroll', readScroll, { passive: true });
    window.addEventListener('resize', readScroll);

    readScroll();
    paint();
    preload();
    rafId = window.requestAnimationFrame(frame);

    return () => {
      destroyed = true;
      window.cancelAnimationFrame(rafId);
      if (bailTimer) clearTimeout(bailTimer);
      if (stallTimer) clearTimeout(stallTimer);
      try {
        abortController?.abort();
      } catch {
        // Ignore
      }
      clip.removeEventListener('loadedmetadata', onLoadedMetadata);
      clip.removeEventListener('loadeddata', start);
      clip.removeEventListener('canplaythrough', start);
      clip.removeEventListener('error', start);
      window.removeEventListener('scroll', readScroll);
      window.removeEventListener('resize', readScroll);
      unlockEvents.forEach((ev) => {
        window.removeEventListener(ev, unlock);
      });
    };
  }, []);

  return (
    <>
      <div className="cr-boot" ref={bootRef} aria-live="polite">
        <div className="cr-bar">
          <i ref={bootBarRef} />
        </div>
        <p ref={bootPctRef}>LOADING 0%</p>
      </div>

      <i className="cr-meter" ref={meterRef} aria-hidden="true" />

      <section className="cr-hero-track" ref={trackRef} aria-label="THE CREATORS Hero Showcase">
        <div className="cr-hero-viewport">
          <div className="cr-stage">
            <video
              ref={clipRef}
              muted
              playsInline
              preload="auto"
              disablePictureInPicture
              aria-label="Scroll-scrubbed 3D and creative engineering showcase video"
            />
            <div className="cr-veil" aria-hidden="true" />
            <div className="cr-grain" aria-hidden="true" />
          </div>

          <div className="cr-panels">
            {/* Panel 1 */}
            <section className="cr-panel" ref={panel0Ref} data-panel>
              <div className="cr-eyebrow">
                {isHi ? (
                  <>
                    <span>{t('freelanceStudio')}</span>
                    <span aria-hidden="true">&middot;</span>
                    <span>{t('tagline')}</span>
                  </>
                ) : (
                  <>
                    <span>Creative engineering studio</span>
                    <span aria-hidden="true">&middot;</span>
                    <span>Build. Break. On Demand.</span>
                  </>
                )}
              </div>
              <h1>
                {isHi ? (
                  <>
                    सात विधाएं.
                    <br />
                    ऑन डिमांड निर्माण.
                  </>
                ) : (
                  <>
                    Seven crafts.
                    <br />
                    Out on demand.
                  </>
                )}
              </h1>
              <p className="cr-sub">
                {isHi
                  ? t('subTagline')
                  : 'Websites, applications, custom software, video post-production, game mods, and graphic design — one senior team.'}
              </p>
              <div className="cr-cta">
                <button
                  type="button"
                  onClick={() => scrollToSection('services')}
                  className="cr-pill"
                >
                  {isHi ? t('heroCtaSecondary') : 'Explore the disciplines'}
                </button>
              </div>
            </section>

            {/* Panel 2 */}
            <section className="cr-panel" ref={panel1Ref} data-panel>
              <div className="cr-eyebrow">
                {isHi ? 'हमारी कार्यप्रणाली' : 'Across the studio'}
              </div>
              <h1>
                {isHi ? (
                  <>
                    सीधा संवाद.
                    <br />
                    लाइव ट्रैकिंग.
                  </>
                ) : (
                  <>
                    Built to spec,
                    <br />
                    tracked live.
                  </>
                )}
              </h1>
              <p className="cr-sub">
                {isHi
                  ? t('pillar3Desc')
                  : 'Zero cookie-cutter templates. Watch milestone percentages and direct engineering notes update inside your client portal.'}
              </p>
              <div className="cr-cta">
                <button
                  type="button"
                  onClick={() => scrollToSection('process')}
                  className="cr-pill"
                >
                  {isHi ? t('processKicker') : 'See how we work'}
                </button>
              </div>
            </section>

            {/* Panel 3 */}
            <section className="cr-panel" ref={panel2Ref} data-panel>
              <div className="cr-eyebrow">
                {isHi ? 'सीधा परामर्श' : 'Verified direct dialogue'}
              </div>
              <h1>
                {isHi ? (
                  <>
                    24 घंटे में
                    <br />
                    सटीक प्रस्ताव.
                  </>
                ) : (
                  <>
                    Direct scope
                    <br />
                    under 24 hours.
                  </>
                )}
              </h1>
              <p className="cr-sub">
                {isHi
                  ? t('taglineBanner')
                  : 'No generic packages or hidden costs. Submit your requirements in minutes and talk directly with the senior engineers executing your build.'}
              </p>
              <div className="cr-cta">
                <button
                  type="button"
                  onClick={() => navigate('/project')}
                  className="cr-pill"
                >
                  {t('navStartProject')}
                </button>
              </div>
            </section>
          </div>

          <div className="cr-hero-foot">
            <span>
              THE CREATORS PVT. LTD. &nbsp;&middot;&nbsp; 7 Disciplines &nbsp;&middot;&nbsp; &lt; 24h Brief Evaluation
            </span>
          </div>
        </div>
      </section>
    </>
  );
}
