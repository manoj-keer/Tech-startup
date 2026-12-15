import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BACK_PETALS,
  FRONT_PETALS,
  FRONT_PETAL_COLORS,
  RING_SITES,
  WORLD_META,
  type ChoiceWorldKey,
  type RingSite,
} from '@/lib/sea-ring-data';
import {
  MoteLayer,
  PetalLayer,
  SeaMistLayer,
  SeaSceneBackground,
  usePointerParallax,
} from '@/components/sea-layers';
import { SERVICE_DEFINITIONS } from '@/lib/service-meta';
import { useI18n } from '@/lib/i18n';

const DEG2RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function mod(n: number, m: number) {
  return ((n % m) + m) % m;
}

// Track whether the opening intro has already played in this runtime session
let introHasPlayed = false;

interface SeaRingStageProps {
  navigate: (path: string) => void;
  navWordmarkSelector?: string;
}

export function SeaRingStage({ navigate }: SeaRingStageProps) {
  const { t, language } = useI18n();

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

  const skipInitialIntro = reducedMotion || introHasPlayed;

  // Intro phases: 'loading' -> 'revealing' -> 'done'
  const [phase, setPhase] = useState<'loading' | 'revealing' | 'done'>(
    skipInitialIntro ? 'done' : 'loading',
  );
  const [entered, setEntered] = useState<boolean>(skipInitialIntro);
  const [interactive, setInteractive] = useState<boolean>(skipInitialIntro);
  const [frameOpen, setFrameOpen] = useState<boolean>(!skipInitialIntro);

  // Loader caption typewriter + odometer
  const [captionLen, setCaptionLen] = useState(0);
  const [targetPct, setTargetPct] = useState(skipInitialIntro ? 100 : 0);
  const [displayPct, setDisplayPct] = useState(skipInitialIntro ? 100 : 0);
  const [postersReady, setPostersReady] = useState(skipInitialIntro);
  const [formationDone, setFormationDone] = useState(skipInitialIntro);

  // Hover state for sentence choices & floating preview card
  const [hoveredChoice, setHoveredChoice] = useState<ChoiceWorldKey | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Refs for DOM & animation loop
  const stageRef = useRef<HTMLElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const backPetalsRef = useRef<HTMLDivElement | null>(null);
  const mistRef = useRef<HTMLDivElement | null>(null);
  const motesRef = useRef<HTMLDivElement | null>(null);
  const frontPetalsRef = useRef<HTMLDivElement | null>(null);
  const previewAnchorRef = useRef<HTMLDivElement | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const loaderWordmarkRef = useRef<HTMLDivElement | null>(null);

  // Card element refs (16 slots)
  const cardElsRef = useRef<Array<HTMLAnchorElement | null>>([]);
  const tiltElsRef = useRef<Array<HTMLDivElement | null>>([]);
  const faceElsRef = useRef<Array<HTMLDivElement | null>>([]);
  const videoElsRef = useRef<Array<HTMLVideoElement | null>>([]);
  const slotSiteMapRef = useRef<number[]>(RING_SITES.map((_, i) => i));

  // Mutable animation state ref
  const animRef = useRef({
    targetRot: 0,
    displayRot: 0,
    rotVel: 0,
    easeFactor: 1,
    formation: skipInitialIntro ? 1 : 0,
    expansion: skipInitialIntro ? 1 : 0,
    expansionAnimating: false,
    expansionStartTime: 0,
    hoveredCardIdx: -1,
    dragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartRot: 0,
    lastDragEndTime: 0,
    focusedInWall: false,
    cardTilts: RING_SITES.map(() => ({
      tx: 0,
      ty: 0,
      tz: 0,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
    })),
    previewPos: {
      tx: 0,
      ty: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      flipX: false,
      flipY: false,
      visible: false,
    },
  });

  // Keep refs synced with React state for RAF loop
  const stateRef = useRef({
    phase,
    entered,
    interactive,
    reducedMotion,
    hoveredChoice,
  });
  stateRef.current = { phase, entered, interactive, reducedMotion, hoveredChoice };

  // Pointer parallax layers
  const parallaxLayers = useMemo(
    () => [
      { ref: sceneRef, depth: 10 },
      { ref: backPetalsRef, depth: 22 },
      { ref: mistRef, depth: 34 },
      { ref: motesRef, depth: 40 },
      { ref: frontPetalsRef, depth: 48 },
    ],
    [],
  );
  usePointerParallax(parallaxLayers, !reducedMotion && phase !== 'loading');

  // Compute negative insets for open frame clip-path during intro
  useEffect(() => {
    if (!frameOpen || !frameRef.current) return;
    const updateFrameOffsets = () => {
      const el = frameRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--ft', `${-r.top}px`);
      el.style.setProperty('--fl', `${-r.left}px`);
      el.style.setProperty('--fr', `${-(window.innerWidth - r.right)}px`);
      el.style.setProperty('--fb', `${-(window.innerHeight - r.bottom)}px`);
    };
    updateFrameOffsets();
    window.addEventListener('resize', updateFrameOffsets);
    return () => window.removeEventListener('resize', updateFrameOffsets);
  }, [frameOpen]);

  // Preload 16 card posters + loader caption + failsafe
  useEffect(() => {
    if (skipInitialIntro) return;

    const caption = 'LOADING STUDIO';
    let charTimer: number | undefined;
    const startDelay = window.setTimeout(() => {
      let c = 0;
      charTimer = window.setInterval(() => {
        c++;
        setCaptionLen(c);
        if (c >= caption.length && charTimer) {
          window.clearInterval(charTimer);
        }
      }, 45);
    }, 350);

    let loaded = 0;
    let cancelled = false;
    const imgs: HTMLImageElement[] = [];

    const markOne = () => {
      if (cancelled) return;
      loaded++;
      const pct = Math.round((loaded / RING_SITES.length) * 100);
      setTargetPct(pct);
      if (loaded >= RING_SITES.length) {
        setPostersReady(true);
      }
    };

    RING_SITES.forEach((site) => {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.onload = markOne;
      img.onerror = markOne;
      img.src = site.posterUrl;
      imgs.push(img);
    });

    // Formation timer (2.6s)
    const formStart = performance.now();
    let formRaf = 0;
    const tickForm = (now: number) => {
      if (cancelled) return;
      const elapsed = (now - formStart) / 2600;
      const f = clamp(elapsed, 0, 1);
      animRef.current.formation = f;
      if (f < 1) {
        formRaf = requestAnimationFrame(tickForm);
      } else {
        setFormationDone(true);
      }
    };
    formRaf = requestAnimationFrame(tickForm);

    // Failsafe 4.5s so slow networks never stall intro
    const failsafe = window.setTimeout(() => {
      if (cancelled) return;
      setTargetPct(100);
      setPostersReady(true);
      animRef.current.formation = 1;
      setFormationDone(true);
    }, 4500);

    return () => {
      cancelled = true;
      window.clearTimeout(startDelay);
      if (charTimer) window.clearInterval(charTimer);
      window.clearTimeout(failsafe);
      cancelAnimationFrame(formRaf);
      imgs.forEach((i) => {
        i.onload = null;
        i.onerror = null;
      });
    };
  }, [skipInitialIntro]);

  // Smooth odometer pct tween
  useEffect(() => {
    if (skipInitialIntro) return;
    let raf = 0;
    const startVal = displayPct;
    const delta = targetPct - startVal;
    if (delta === 0) return;
    const start = performance.now();
    const dur = 650;
    const step = (now: number) => {
      const p = clamp((now - start) / dur, 0, 1);
      // ease out
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayPct(Math.round(startVal + delta * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [targetPct, skipInitialIntro]);

  // Skip intro handler
  const jumpToFinal = () => {
    if (phase === 'done') return;
    introHasPlayed = true;
    animRef.current.formation = 1;
    animRef.current.expansion = 1;
    animRef.current.expansionAnimating = false;
    setDisplayPct(100);
    setTargetPct(100);
    setFrameOpen(false);
    setPhase('done');
    setEntered(true);
    setInteractive(true);
    const navTarget = document.getElementById('tc-nav-wordmark-target');
    if (navTarget) navTarget.style.opacity = '1';
    const navChrome = document.getElementById('tc-nav-chrome');
    if (navChrome) navChrome.style.opacity = '1';
  };

  // Trigger reveal once formation is done and posters are ready
  useEffect(() => {
    if (phase !== 'loading' || !formationDone || !postersReady) return;
    introHasPlayed = true;
    setPhase('revealing');
    setFrameOpen(false);
    animRef.current.expansionAnimating = true;
    animRef.current.expansionStartTime = performance.now();

    // Hide navbar wordmark target & chrome until fly-in lands
    const navTarget = document.getElementById('tc-nav-wordmark-target');
    const navChrome = document.getElementById('tc-nav-chrome');
    if (navTarget) navTarget.style.opacity = '0';
    if (navChrome) navChrome.style.opacity = '0';

    // Animate loader wordmark flying to navbar wordmark target
    const flyEl = loaderWordmarkRef.current;
    if (flyEl && navTarget) {
      const from = flyEl.getBoundingClientRect();
      const to = navTarget.getBoundingClientRect();
      if (from.width > 0 && to.width > 0) {
        const scale = to.height / from.height;
        const dx = to.left - from.left;
        const dy = to.top - from.top;
        flyEl.style.transformOrigin = 'top left';
        flyEl.style.transition = 'transform 1.25s cubic-bezier(0.65, 0, 0.35, 1), opacity 0.3s ease 1.05s';
        requestAnimationFrame(() => {
          flyEl.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
        });
      }
    }

    const enterTimer = window.setTimeout(() => {
      setEntered(true);
      if (navTarget) {
        navTarget.style.transition = 'opacity 0.45s ease';
        navTarget.style.opacity = '1';
      }
      if (navChrome) {
        navChrome.style.transition = 'opacity 0.9s cubic-bezier(0.22, 1, 0.36, 1)';
        navChrome.style.opacity = '1';
      }
    }, 1050);

    const interactiveTimer = window.setTimeout(() => {
      setInteractive(true);
      setPhase('done');
    }, 1900);

    return () => {
      window.clearTimeout(enterTimer);
      window.clearTimeout(interactiveTimer);
    };
  }, [phase, formationDone, postersReady]);

  // Escape / Tab skips intro
  useEffect(() => {
    if (phase !== 'loading') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        jumpToFinal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  // Ensure nav is visible on unmount or when skipped
  useEffect(() => {
    if (phase === 'done') {
      const navTarget = document.getElementById('tc-nav-wordmark-target');
      const navChrome = document.getElementById('tc-nav-chrome');
      if (navTarget) navTarget.style.opacity = '1';
      if (navChrome) navChrome.style.opacity = '1';
    }
  }, [phase]);

  // Main 3D Ring + Spring + Video playback RAF Loop
  useEffect(() => {
    let raf = 0;
    let lastTime = performance.now();
    let frameCount = 0;
    let pointerX = -9999;
    let pointerY = -9999;

    const onPointerMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const tick = (now: number) => {
      const dtMs = Math.min(50, now - lastTime);
      const dt = dtMs / 1000;
      const k = Math.min(3, dtMs / 16.67);
      lastTime = now;
      frameCount++;

      const anim = animRef.current;
      const st = stateRef.current;

      // 1. Expansion curve during reveal (cubic-bezier(.5, 0, .15, 1) approx)
      if (anim.expansionAnimating) {
        const elapsed = clamp((now - anim.expansionStartTime) / 1900, 0, 1);
        // Smooth ease-in-out cubic approximation matching (.5, 0, .15, 1)
        const e =
          elapsed < 0.5
            ? 4 * elapsed * elapsed * elapsed
            : 1 - Math.pow(-2 * elapsed + 2, 3) / 2;
        anim.expansion = e;
        if (elapsed >= 1) {
          anim.expansion = 1;
          anim.expansionAnimating = false;
        }
      }

      const e = anim.expansion;
      const f = anim.formation;

      // 2. Check card hover every 3rd frame
      if (frameCount % 3 === 0 && st.interactive && pointerX > 0) {
        const hit = document.elementFromPoint(pointerX, pointerY);
        const cardAnchor = hit?.closest?.('[data-ring-slot]') as HTMLElement | null;
        anim.hoveredCardIdx = cardAnchor ? Number(cardAnchor.dataset.ringSlot) : -1;
      } else if (!st.interactive) {
        anim.hoveredCardIdx = -1;
      }

      // 3. Rotation ease factor & auto-spin
      const targetEase = anim.hoveredCardIdx >= 0 ? 0.2 : 1;
      anim.easeFactor += (targetEase - anim.easeFactor) * Math.min(1, 0.08 * k);

      if (!anim.dragging && !anim.focusedInWall && !st.reducedMotion) {
        if (st.interactive) {
          anim.targetRot += 0.3 * anim.easeFactor * k;
        } else {
          const introFade = clamp((78 - anim.targetRot) / 20, 0, 1);
          anim.targetRot += 0.3 * (0.5 + 0.5 * e) * introFade * anim.easeFactor * k;
        }
      }

      // 4. Rotation spring (stiffness 150, damping 27, mass 1)
      if (st.reducedMotion) {
        anim.displayRot = anim.targetRot;
        anim.rotVel = 0;
      } else {
        const force = 150 * (anim.targetRot - anim.displayRot) - 27 * anim.rotVel;
        anim.rotVel += force * dt;
        anim.displayRot += anim.rotVel * dt;
      }

      // 5. Ring geometry
      const winW = window.innerWidth || 1440;
      const winH = window.innerHeight || 900;
      const wallScale = winW <= 820 ? 0.8 : winH <= 760 ? 0.9 : 1.1;
      const fit = Math.min(1.05, (winW - 32) / 1240, (0.66 * winH) / 800) / wallScale;
      const A = wallScale * (fit + (1 - fit) * e);

      const frameEl = frameRef.current;
      const frameRect = frameEl ? frameEl.getBoundingClientRect() : null;
      const frameCenterY = frameRect ? frameRect.top + frameRect.height / 2 : winH * 0.62;
      const introOff = 0.44 * winH - frameCenterY;

      const tiltDeg = -22 * (1 - e);
      const tiltRad = tiltDeg * DEG2RAD;
      const radius = 460 + 1340 * e;
      const anchor = -radius * Math.sin(tiltRad) + 460 * Math.sin(-22 * DEG2RAD) * (1 - e);
      const perspective = 1000 + (760 - 1000) * e;
      const rollDeg = -20 * (1 - e);
      const rollRad = rollDeg * DEG2RAD;
      const cardScale = 0.52 + (2.3 - 0.52) * (e * e);

      const lensEl = lensRef.current;
      const centerEl = centerRef.current;
      if (lensEl && centerEl) {
        lensEl.style.perspective = `${(perspective * A).toFixed(2)}px`;
        lensEl.style.perspectiveOrigin = `50% calc(50% + ${(introOff * (1 - e)).toFixed(2)}px)`;

        const introX = 160 * Math.sin(rollRad) * A;
        const introOffset = introOff * (1 - e) + anchor * A;
        const s = wallScale * (fit + (1 - fit) * e);

        centerEl.style.transform = `translate3d(${introX.toFixed(2)}px, ${introOffset.toFixed(2)}px, 0) rotateZ(${rollDeg.toFixed(3)}deg) rotateX(${tiltDeg.toFixed(3)}deg) scale3d(${s.toFixed(4)}, ${s.toFixed(4)}, ${A.toFixed(4)})`;
      }

      // 6. Place 16 cards & update hover tilts & video playback
      const N = RING_SITES.length;
      const rotForMap = st.interactive ? anim.displayRot : 0;
      const tabVisible = document.visibilityState !== 'hidden';

      for (let slot = 0; slot < 16; slot++) {
        const cardEl = cardElsRef.current[slot];
        if (!cardEl) continue;

        const r = mod((360 * slot) / 16 + anim.displayRot + 180, 360) - 180;
        const n = mod(r + 180, 360);
        const aNorm = n / 360;
        const iForm = clamp((f - 0.7 * aNorm) / 0.3, 0, 1);
        const sEase = 1 - Math.pow(1 - iForm, 3);
        const yawDeg = -180 + n * sEase;
        const yawRad = yawDeg * DEG2RAD;
        const cRadius = radius - (1 - sEase) * aNorm * 24;
        const x = -Math.sin(yawRad) * cRadius;
        const z = -Math.cos(yawRad) * cRadius;
        const appear = Math.min(1, 2.5 * iForm);

        const hiddenByCamera = z * Math.cos(tiltRad) >= perspective - 70;
        const hiddenByAngle = st.interactive && Math.abs(r) > 96;

        if (hiddenByCamera || hiddenByAngle || appear <= 0.01) {
          cardEl.style.opacity = '0';
          cardEl.style.pointerEvents = 'none';
        } else {
          cardEl.style.opacity = appear.toFixed(3);
          cardEl.style.pointerEvents = st.interactive ? 'auto' : 'none';
          cardEl.style.transform = `translate3d(${x.toFixed(2)}px, 0px, ${z.toFixed(2)}px) rotateY(${yawDeg.toFixed(3)}deg) scale(${cardScale.toFixed(4)})`;
        }

        // Flip face if behind focal plane
        const faceEl = faceElsRef.current[slot];
        if (faceEl) {
          const flip = z > (radius * radius) / perspective;
          faceEl.style.transform = flip ? 'rotateY(180deg)' : '';
        }

        // Card hover tilt spring (stiffness 180, damping 24)
        const tilt = anim.cardTilts[slot];
        const tiltEl = tiltElsRef.current[slot];
        if (tiltEl && tilt) {
          if (st.reducedMotion) {
            tilt.x = tilt.tx;
            tilt.y = tilt.ty;
            tilt.z = tilt.tz;
          } else {
            tilt.vx += (180 * (tilt.tx - tilt.x) - 24 * tilt.vx) * dt;
            tilt.vy += (180 * (tilt.ty - tilt.y) - 24 * tilt.vy) * dt;
            tilt.vz += (180 * (tilt.tz - tilt.z) - 24 * tilt.vz) * dt;
            tilt.x += tilt.vx * dt;
            tilt.y += tilt.vy * dt;
            tilt.z += tilt.vz * dt;
          }
          tiltEl.style.transform = `translateZ(${tilt.z.toFixed(2)}px) rotateX(${tilt.x.toFixed(2)}deg) rotateY(${tilt.y.toFixed(2)}deg)`;
        }

        // Slot -> site mapping
        const aWrap = Math.floor(((360 * slot) / 16 + rotForMap + 180) / 360);
        const mappedIdx = mod(slot - aWrap * 16 + Math.min(3, N - 1), N);
        if (slotSiteMapRef.current[slot] !== mappedIdx) {
          slotSiteMapRef.current[slot] = mappedIdx;
          const site = RING_SITES[mappedIdx];
          const wMeta = WORLD_META[site.world];
          cardEl.style.setProperty('--world', wMeta.color);
          cardEl.style.setProperty('--on', wMeta.onColor);
          cardEl.dataset.world = site.world;
          cardEl.dataset.serviceSlug = site.serviceSlug;
          cardEl.style.width = `${site.width}px`;
          cardEl.style.left = `${-site.width / 2}px`;

          const imgEl = cardEl.querySelector('img') as HTMLImageElement | null;
          if (imgEl && imgEl.src !== site.posterUrl) {
            imgEl.src = site.posterUrl;
          }
          const chipNumEl = cardEl.querySelector('[data-chip-num]') as HTMLElement | null;
          if (chipNumEl) chipNumEl.textContent = `No. ${site.num}`;
          const worldLabelEl = cardEl.querySelector('[data-world-label]') as HTMLElement | null;
          if (worldLabelEl) worldLabelEl.textContent = site.disciplineLabel;
          const titleEl = cardEl.querySelector('[data-site-title]') as HTMLElement | null;
          if (titleEl) titleEl.textContent = site.title;

          const vid = videoElsRef.current[slot];
          if (vid) {
            vid.pause();
            vid.removeAttribute('src');
            vid.load();
            vid.style.opacity = '0';
          }
        }

        // Video playback check
        const vid = videoElsRef.current[slot];
        if (vid) {
          const shouldPlay =
            f > 0.5 &&
            Math.abs(r) <= 78 &&
            tabVisible &&
            !st.reducedMotion &&
            !hiddenByCamera;

          const currentSite = RING_SITES[slotSiteMapRef.current[slot]];
          if (shouldPlay && currentSite) {
            if (!vid.getAttribute('src')) {
              vid.setAttribute('src', currentSite.videoUrl);
            }
            if (vid.paused) {
              const p = vid.play();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            }
          } else if (!vid.paused) {
            vid.pause();
          }
        }
      }

      // 7. Floating preview card spring (stiffness 260, damping 28, mass 0.6)
      const pv = anim.previewPos;
      if (pv.visible && previewAnchorRef.current) {
        const kStiff = 260 / 0.6;
        const kDamp = 28 / 0.6;
        if (st.reducedMotion) {
          pv.x = pv.tx;
          pv.y = pv.ty;
        } else {
          pv.vx += (kStiff * (pv.tx - pv.x) - kDamp * pv.vx) * dt;
          pv.vy += (kStiff * (pv.ty - pv.y) - kDamp * pv.vy) * dt;
          pv.x += pv.vx * dt;
          pv.y += pv.vy * dt;
        }
        previewAnchorRef.current.style.transform = `translate3d(${pv.x.toFixed(1)}px, ${pv.y.toFixed(1)}px, 0)`;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Horizontal wheel + Shift+Wheel spins the ring without hijacking vertical page scroll
  useEffect(() => {
    const wall = wallRef.current;
    if (!wall) return;
    const onWheel = (e: WheelEvent) => {
      if (!interactive) return;
      if (e.ctrlKey || e.metaKey) return;
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!isHorizontal && !e.shiftKey) return;
      e.preventDefault();
      let delta = isHorizontal ? e.deltaX : e.deltaY;
      if (e.deltaMode === 1) delta *= 16;
      else if (e.deltaMode === 2) delta *= window.innerHeight;
      animRef.current.targetRot += 0.5 * clamp(delta, -480, 480);
    };
    wall.addEventListener('wheel', onWheel, { passive: false });
    return () => wall.removeEventListener('wheel', onWheel);
  }, [interactive]);

  // Drag & touch handlers on the ring wall
  const onWallPointerDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || e.button !== 0) return;
    const anim = animRef.current;
    anim.dragging = true;
    anim.dragMoved = false;
    anim.dragStartX = e.clientX;
    anim.dragStartY = e.clientY;
    anim.dragStartRot = anim.targetRot;
    setIsDragging(true);
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const anim = animRef.current;
      if (!anim.dragging) return;
      const dx = e.clientX - anim.dragStartX;
      const dy = e.clientY - anim.dragStartY;
      if (Math.hypot(dx, dy) > 4) anim.dragMoved = true;
      const dominant = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      anim.targetRot = anim.dragStartRot + 0.2 * dominant;
    };
    const onUp = () => {
      const anim = animRef.current;
      if (!anim.dragging) return;
      anim.dragging = false;
      if (anim.dragMoved) anim.lastDragEndTime = performance.now();
      setIsDragging(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const onWallTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!interactive || e.touches.length !== 1) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, select')) return;
    const touch = e.touches[0];
    const anim = animRef.current;
    anim.dragging = true;
    anim.dragMoved = false;
    anim.dragStartX = touch.clientX;
    anim.dragStartY = touch.clientY;
    anim.dragStartRot = anim.targetRot;
  };

  const onWallTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const anim = animRef.current;
    if (!anim.dragging || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - anim.dragStartX;
    const dy = touch.clientY - anim.dragStartY;
    if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
      anim.dragMoved = true;
      anim.targetRot = anim.dragStartRot + 0.2 * dx;
    }
  };

  const onWallTouchEnd = () => {
    const anim = animRef.current;
    if (!anim.dragging) return;
    anim.dragging = false;
    if (anim.dragMoved) anim.lastDragEndTime = performance.now();
  };

  // Sentence hover preview card positioning
  const updatePreviewPosition = (clientX: number, clientY: number) => {
    const pv = animRef.current.previewPos;
    const cardW = 260;
    const cardH = hoveredChoice === 'ai' ? 148 : 238;
    const pad = 12;
    const gapX = 18;
    const gapY = 22;
    const hyst = 24;

    // Default: bottom-left corner 18px right of and 22px above pointer
    if (!pv.flipX && clientX + gapX + cardW > window.innerWidth - pad) pv.flipX = true;
    else if (pv.flipX && clientX + gapX + cardW < window.innerWidth - pad - hyst) pv.flipX = false;

    if (!pv.flipY && clientY - gapY - cardH < pad) pv.flipY = true;
    else if (pv.flipY && clientY - gapY - cardH > pad + hyst) pv.flipY = false;

    let tx = pv.flipX ? clientX - gapX - cardW : clientX + gapX;
    let ty = pv.flipY ? clientY + gapY : clientY - gapY - cardH;

    tx = clamp(tx, pad, window.innerWidth - cardW - pad);
    ty = clamp(ty, pad, window.innerHeight - cardH - pad);

    if (!pv.visible) {
      pv.x = tx;
      pv.y = ty;
    }
    pv.tx = tx;
    pv.ty = ty;
    pv.visible = true;

    if (previewCardRef.current) {
      const origX = pv.flipX ? 'right' : 'left';
      const origY = pv.flipY ? 'top' : 'bottom';
      previewCardRef.current.style.transformOrigin = `${origX} ${origY}`;
    }
  };

  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid) return;
    if (!hoveredChoice || hoveredChoice === 'ai' || reducedMotion) {
      vid.pause();
      return;
    }
    const meta = WORLD_META[hoveredChoice];
    const site = typeof meta.previewSiteIndex === 'number' ? RING_SITES[meta.previewSiteIndex] : null;
    if (!site) return;
    if (vid.getAttribute('src') !== site.videoUrl) {
      vid.setAttribute('src', site.videoUrl);
      vid.poster = site.posterUrl;
    }
    const p = vid.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }, [hoveredChoice, reducedMotion]);

  const activeWorldMeta = hoveredChoice ? WORLD_META[hoveredChoice] : null;
  const activePreviewSite: RingSite | null =
    activeWorldMeta && typeof activeWorldMeta.previewSiteIndex === 'number'
      ? RING_SITES[activeWorldMeta.previewSiteIndex]
      : null;

  // Render masked animated words for the editorial sentence
  const renderMaskedWords = (text: string, startIdx: number, immediate = false) => {
    const tokens = text.split(' ');
    return tokens.map((word, idx) => {
      const globalIdx = startIdx + idx;
      const delay = 0.05 + 0.035 * globalIdx;
      return (
        <span key={`${word}-${globalIdx}`}>
          <span
            className="inline-block overflow-hidden align-bottom"
            style={{ paddingBottom: '0.08em', marginBottom: '-0.08em' }}
          >
            <span
              className="inline-block transition-transform duration-700"
              style={{
                transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                transitionDelay: immediate ? '0s' : `${delay.toFixed(3)}s`,
                transform: entered ? 'translateY(0%)' : 'translateY(110%)',
              }}
            >
              {word}
            </span>
          </span>
          {idx < tokens.length - 1 ? ' ' : ''}
        </span>
      );
    });
  };

  const renderChoice = ({
    world,
    label,
    trailing = '',
    sup,
    wordIdx,
    path,
  }: {
    world: ChoiceWorldKey;
    label: string;
    trailing?: string;
    sup: string;
    wordIdx: number;
    path: string;
  }) => {
    const meta = WORLD_META[world];
    const isActive = hoveredChoice === world;
    const isDimmed = hoveredChoice !== null && hoveredChoice !== world;
    const delay = 0.05 + 0.035 * wordIdx;

    return (
      <button
        type="button"
        onMouseEnter={(e) => {
          if (!entered) return;
          setHoveredChoice(world);
          updatePreviewPosition(e.clientX, e.clientY);
        }}
        onMouseMove={(e) => {
          if (!entered) return;
          updatePreviewPosition(e.clientX, e.clientY);
        }}
        onMouseLeave={() => {
          setHoveredChoice(null);
          animRef.current.previewPos.visible = false;
        }}
        onClick={() => navigate(path)}
        className="relative inline-block whitespace-nowrap text-left font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3AA8D0] rounded-sm transition-opacity duration-300"
        style={{
          opacity: isDimmed ? 0.28 : 1,
          color: isActive ? meta.onColor : undefined,
        }}
      >
        {/* Colored marker sweep */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute z-0 transition-transform duration-500"
          style={{
            inset: '0.1em -0.12em -0.02em',
            backgroundColor: meta.color,
            borderRadius: '0.12em',
            transformOrigin: 'left center',
            transform: isActive ? 'scaleX(1)' : 'scaleX(0)',
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
        <span className="relative z-10">{renderMaskedWords(label, wordIdx)}</span>
        <sup
          className="relative z-10 inline-block font-serif-editorial transition-opacity duration-700"
          style={{
            fontSize: 'max(10px, 0.34em)',
            verticalAlign: 'top',
            transform: 'translateY(-0.05em)',
            marginLeft: '0.1em',
            color: isActive ? meta.onColor : 'var(--color-ink)',
            opacity: entered ? 1 : 0,
            transitionDelay: `${(delay + 0.25).toFixed(3)}s`,
          }}
        >
          {sup}
        </sup>
        {trailing && <span className="relative z-10 text-[var(--color-ink)]">{trailing}</span>}

        {/* Underline bar */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0 right-0 z-10 transition-transform duration-1000"
          style={{
            bottom: '0.02em',
            height: 'max(2px, 0.05em)',
            backgroundColor: '#3AA8D0',
            transformOrigin: 'left center',
            transform: entered ? 'scaleX(1)' : 'scaleX(0)',
            opacity: isActive ? 0 : 1,
            transitionDelay: `${(delay + 0.35).toFixed(3)}s`,
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      </button>
    );
  };

  // Odometer digits
  const pctStr = String(clamp(displayPct, 0, 100)).padStart(3, '0');
  const d0 = Number(pctStr[0]);
  const d1 = Number(pctStr[1]);
  const d2 = Number(pctStr[2]);

  const loaderLetters = 'THE CREATORS.'.split('');

  return (
    <section
      ref={stageRef}
      id="view-home"
      className="relative flex flex-col w-full min-h-[calc(100svh-92px)] lg:h-[calc(100svh-92px)]"
      data-focus-world={hoveredChoice && hoveredChoice !== 'ai' ? hoveredChoice : undefined}
    >
      {/* ---------------- OPENING LOADER OVERLAY ---------------- */}
      {phase !== 'done' && (
        <div
          className="fixed inset-0 z-[100] bg-[#0A0E11] text-[#EEF4F6] select-none transition-opacity duration-900"
          style={{
            opacity: phase === 'revealing' ? 0 : 1,
            pointerEvents: phase === 'revealing' ? 'none' : 'auto',
          }}
          aria-hidden={phase === 'revealing'}
        >
          {/* Top-left rising wordmark */}
          <div
            ref={loaderWordmarkRef}
            className="fixed font-serif-editorial tracking-[-0.03em] leading-[0.95] text-[#EEF4F6]"
            style={{
              top: '3.2vh',
              left: '4vw',
              fontSize: 'clamp(36px, 6.2vw, 108px)',
            }}
          >
            {loaderLetters.map((ch, idx) => (
              <span
                key={idx}
                className="inline-block overflow-hidden align-bottom"
                style={{ paddingBottom: '0.08em', marginBottom: '-0.08em' }}
              >
                <span
                  className="inline-block transition-all duration-1000"
                  style={{
                    transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                    transitionDelay: `${(0.1 + idx * 0.045).toFixed(3)}s`,
                    opacity: ch === '.' && phase === 'revealing' ? 0 : 1,
                    transform: 'translateY(0%) rotate(0deg)',
                  }}
                >
                  {ch === ' ' ? '\u00A0' : ch}
                </span>
              </span>
            ))}
          </div>

          {/* Bottom-left skip button */}
          <button
            type="button"
            onClick={jumpToFinal}
            aria-label="Skip opening sequence"
            title="Skip intro (Esc)"
            className="fixed flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(238,244,246,0.16)] bg-[#141C22]/70 font-mono text-base text-[#EEF4F6] hover:border-[#3AA8D0] hover:text-[#9ED8E4] transition cursor-pointer"
            style={{ bottom: '4vh', left: '4vw' }}
          >
            ↗
          </button>

          {/* Bottom-right caption + 3-digit odometer */}
          <div
            className="fixed text-right"
            style={{ bottom: '4vh', right: '5vw' }}
          >
            <p className="font-mono text-[12px] tracking-[0.14em] uppercase text-[#9FB4BF] mb-1 min-h-[18px]">
              {'LOADING STUDIO'.slice(0, captionLen)}
            </p>
            <div className="overflow-hidden">
              <div
                className="inline-flex items-baseline font-mono tracking-[-0.09em] leading-none text-[#EEF4F6] transition-transform duration-500"
                style={{
                  fontSize: 'clamp(64px, 11vw, 160px)',
                  transform: phase === 'revealing' ? 'translateY(-110%)' : 'translateY(0%)',
                  transitionTimingFunction: 'cubic-bezier(0.6, 0, 0.8, 0.4)',
                }}
              >
                {[
                  { digit: d0, hidden: displayPct < 100 },
                  { digit: d1, hidden: displayPct < 10 },
                  { digit: d2, hidden: false },
                ].map((col, idx) => (
                  <span
                    key={idx}
                    className="relative inline-block overflow-hidden"
                    style={{
                      height: '1em',
                      width: col.hidden ? '0px' : '0.62em',
                      opacity: col.hidden ? 0 : 1,
                      transition: 'width 0.3s ease, opacity 0.3s ease',
                    }}
                  >
                    <span
                      className="flex flex-col transition-transform duration-700"
                      style={{
                        transform: `translateY(${-col.digit * 10}%)`,
                        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    >
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                        <span key={n} className="block h-[1em] leading-[1em]">
                          {n}
                        </span>
                      ))}
                    </span>
                  </span>
                ))}
                <span className="ml-1 text-[0.28em] tracking-normal text-[#9FB4BF]">%</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- 6a. TOP ROW (EDITORIAL SENTENCE + STATS) ---------------- */}
      <div
        className="relative z-[4] grid grid-cols-1 lg:grid-cols-[1fr_auto] items-end gap-y-3.5 lg:gap-x-[calc(40*var(--u))] px-4 pt-3 pb-4 lg:px-[calc(46*var(--u))] lg:pt-[calc(8*var(--u))] lg:pb-[calc(22*var(--u))]"
      >
        {/* Left: Editorial Sentence */}
        <div
          className={`font-serif-editorial font-normal text-[var(--color-ink)] transition-opacity duration-300 ${
            language === 'hi'
              ? 'text-[clamp(22px,5.2vw,30px)] lg:text-[calc(34*var(--u))] leading-[1.28]'
              : 'text-[clamp(25px,7vw,32px)] lg:text-[calc(42*var(--u))] lg:leading-[calc(48*var(--u))] leading-[1.14] tracking-[-0.005em]'
          } max-w-[820px]`}
        >
          {language === 'hi' ? (
            <p className="leading-[1.35]">
              <span className={hoveredChoice ? 'opacity-30 transition-opacity duration-300' : ''}>
                हम बनाते हैं{' '}
              </span>
              {renderChoice({
                world: 'build',
                label: 'वेबसाइट्स व ऐप्स',
                trailing: ',',
                sup: '01',
                wordIdx: 2,
                path: '/services/website-development',
              })}{' '}
              {renderChoice({
                world: 'brand',
                label: 'सॉफ्टवेयर व मॉड्स',
                trailing: '',
                sup: '02',
                wordIdx: 5,
                path: '/services/software-development',
              })}{' '}
              <span className={hoveredChoice ? 'opacity-30 transition-opacity duration-300' : ''}>
                और{' '}
              </span>
              {renderChoice({
                world: 'learn',
                label: 'वीडियो व डिज़ाइन',
                trailing: '।',
                sup: '03',
                wordIdx: 8,
                path: '/services/video-editing',
              })}{' '}
              {renderChoice({
                world: 'ai',
                label: 'प्रोजेक्ट शुरू करें',
                trailing: '।',
                sup: '04',
                wordIdx: 11,
                path: '/project',
              })}
            </p>
          ) : (
            <p>
              <span
                className="transition-opacity duration-300"
                style={{ opacity: hoveredChoice ? 0.28 : 1 }}
              >
                {renderMaskedWords('We craft', 0)}{' '}
              </span>
              {renderChoice({
                world: 'build',
                label: 'websites & apps',
                trailing: ',',
                sup: '01',
                wordIdx: 2,
                path: '/services/website-development',
              })}
              <br className="hidden lg:inline" />{' '}
              <span
                className="transition-opacity duration-300"
                style={{ opacity: hoveredChoice ? 0.28 : 1 }}
              >
                {renderMaskedWords('custom', 5)}{' '}
              </span>
              {renderChoice({
                world: 'brand',
                label: 'software & mods',
                sup: '02',
                wordIdx: 6,
                path: '/services/software-development',
              })}{' '}
              <span
                className="transition-opacity duration-300"
                style={{ opacity: hoveredChoice ? 0.28 : 1 }}
              >
                {renderMaskedWords('and cinematic', 9)}
              </span>
              <br className="hidden lg:inline" />{' '}
              {renderChoice({
                world: 'learn',
                label: 'video & design',
                trailing: '.',
                sup: '03',
                wordIdx: 11,
                path: '/services/video-editing',
              })}{' '}
              <span
                className="transition-opacity duration-300"
                style={{ opacity: hoveredChoice ? 0.28 : 1 }}
              >
                {renderMaskedWords('Or', 14)}{' '}
              </span>
              {renderChoice({
                world: 'ai',
                label: 'start a project',
                trailing: '.',
                sup: '04',
                wordIdx: 15,
                path: '/project',
              })}
            </p>
          )}
        </div>

        {/* Right: Verifiable THE CREATORS Stats */}
        <dl className="grid grid-cols-3 border-t lg:border-t-0 lg:border-l border-[var(--color-line)] pt-3 lg:pt-0 lg:pl-[calc(39*var(--u))]">
          {[
            { value: String(SERVICE_DEFINITIONS.length), label: t('heroStat1Label'), delay: '0.35s' },
            { value: '100%', label: t('heroStat2Label'), delay: '0.45s' },
            { value: '< 24h', label: t('heroStat3Label'), delay: '0.55s' },
          ].map((stat, idx) => (
            <div
              key={stat.label}
              className={`flex flex-col justify-end transition-all duration-900 ${
                idx === 0
                  ? 'pr-3 lg:pr-[calc(28*var(--u))]'
                  : idx === 1
                    ? 'border-l border-[var(--color-line)] px-3 lg:px-[calc(28*var(--u))]'
                    : 'border-l border-[var(--color-line)] pl-3 lg:pl-[calc(28*var(--u))]'
              }`}
              style={{
                transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                transitionDelay: stat.delay,
                opacity: entered ? 1 : 0,
                transform: entered ? 'translateY(0)' : 'translateY(14px)',
              }}
            >
              <dt className="order-2 mt-1.5 lg:mt-[calc(12*var(--u))] font-mono text-[10px] lg:text-[calc(12*var(--u))] uppercase tracking-[0.14em] text-[var(--color-muted)] whitespace-nowrap">
                {stat.label}
              </dt>
              <dd className="order-1 font-serif-editorial text-[26px] lg:text-[calc(38*var(--u))] leading-none tracking-[-0.02em] tabular-nums text-[var(--color-ink)] whitespace-nowrap">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* ---------------- 6b. WORLD FRAME (ROUNDED SEA PANEL + 3D RING) ---------------- */}
      <div
        ref={frameRef}
        className="relative flex-1 min-h-[380px] sm:min-h-[430px] mx-[10px] mb-[12px] lg:mx-[calc(16*var(--u))] lg:mb-[calc(18*var(--u))] rounded-[20px] lg:rounded-[calc(22*var(--u))] isolate"
        style={{
          zIndex: frameOpen ? 101 : 1,
          backgroundColor: frameOpen ? 'transparent' : 'var(--color-abyss)',
          overflow: frameOpen ? 'visible' : 'hidden',
          clipPath: frameOpen
            ? 'inset(var(--ft, -260px) var(--fr, -20px) var(--fb, -20px) var(--fl, -20px) round 0px)'
            : 'inset(0 round 22px)',
          transition: 'clip-path 1.1s cubic-bezier(0.5, 0, 0.1, 1)',
        }}
      >
        {/* Layer 1: Sea Still + Looping Video + Grain */}
        <SeaSceneBackground
          sceneRef={sceneRef}
          active={phase !== 'loading'}
          revealed={phase !== 'loading'}
          objectPosition="50% 62%"
          reducedMotion={reducedMotion}
        />

        {/* Layer 2: Back Petals */}
        <PetalLayer
          petals={BACK_PETALS}
          layerRef={backPetalsRef}
          zIndex={1}
          opacity={phase === 'loading' ? 0 : 1}
          reducedMotion={reducedMotion}
        />

        {/* Layer 3: 3D Cylindrical Ring Wall */}
        <div
          ref={wallRef}
          onMouseDown={onWallPointerDown}
          onTouchStart={onWallTouchStart}
          onTouchMove={onWallTouchMove}
          onTouchEnd={onWallTouchEnd}
          onFocusCapture={() => {
            animRef.current.focusedInWall = true;
          }}
          onBlurCapture={() => {
            animRef.current.focusedInWall = false;
          }}
          className="absolute inset-0 select-none"
          style={{
            zIndex: 2,
            cursor: isDragging ? 'grabbing' : 'grab',
            touchAction: 'pinch-zoom pan-y',
          }}
        >
          <div
            ref={lensRef}
            className="pointer-events-none absolute inset-x-0"
            style={{ top: '-100vh', bottom: '-100vh' }}
          >
            <div
              ref={centerRef}
              className="absolute left-1/2 top-1/2 h-0 w-0"
              style={{ transformStyle: 'preserve-3d' }}
            >
              {RING_SITES.map((site, slot) => {
                const wMeta = WORLD_META[site.world];
                const isOtherWorld =
                  hoveredChoice !== null && hoveredChoice !== 'ai' && site.world !== hoveredChoice;

                return (
                  <a
                    key={slot}
                    ref={(el) => {
                      cardElsRef.current[slot] = el;
                    }}
                    data-ring-slot={slot}
                    data-world={site.world}
                    data-service-slug={site.serviceSlug}
                    href={`/services/${site.serviceSlug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      if (performance.now() - animRef.current.lastDragEndTime < 80) return;
                      const slug = e.currentTarget.dataset.serviceSlug || site.serviceSlug;
                      navigate(`/services/${slug}`);
                    }}
                    onMouseMove={(e) => {
                      if (!interactive || reducedMotion) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const nx = (e.clientX - rect.left) / rect.width - 0.5;
                      const ny = (e.clientY - rect.top) / rect.height - 0.5;
                      const tObj = animRef.current.cardTilts[slot];
                      tObj.tx = -20 * ny;
                      tObj.ty = 24 * nx;
                      tObj.tz = 45;
                    }}
                    onMouseLeave={() => {
                      const tObj = animRef.current.cardTilts[slot];
                      tObj.tx = 0;
                      tObj.ty = 0;
                      tObj.tz = 0;
                    }}
                    className="ring-card"
                    style={
                      {
                        height: '160px',
                        width: `${site.width}px`,
                        left: `${-site.width / 2}px`,
                        '--world': wMeta.color,
                        '--on': wMeta.onColor,
                        opacity: 0,
                      } as React.CSSProperties
                    }
                  >
                    <div
                      ref={(el) => {
                        tiltElsRef.current[slot] = el;
                      }}
                      className="ring-card-tilt"
                    >
                      <div className="ring-card-frame" />
                      <div
                        ref={(el) => {
                          faceElsRef.current[slot] = el;
                        }}
                        className="ring-card-face"
                      >
                        <img
                          src={site.posterUrl}
                          alt={`${site.title} — ${site.disciplineLabel}`}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                        {!reducedMotion && (
                          <video
                            ref={(el) => {
                              videoElsRef.current[slot] = el;
                            }}
                            muted
                            loop
                            playsInline
                            preload="none"
                            onPlaying={(e) => {
                              e.currentTarget.style.opacity = '1';
                            }}
                            className="absolute inset-0 h-full w-full object-cover transition-opacity duration-400"
                            style={{ opacity: 0 }}
                          />
                        )}

                        {/* World dim overlay when hovering sentence choice */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 bg-[#0A0E11] transition-opacity duration-300 z-[2]"
                          style={{ opacity: isOtherWorld ? 0.6 : 0 }}
                        />

                        {/* Bottom-left chip */}
                        <span className="ring-card-chip">
                          <span
                            className="h-[6px] w-[6px] rounded-full shrink-0"
                            style={{ backgroundColor: wMeta.color }}
                          />
                          <span data-chip-num>No. {site.num}</span>
                        </span>

                        {/* Bottom reveal label bar */}
                        <div className="ring-card-label">
                          <div className="min-w-0">
                            <span
                              data-world-label
                              className="block font-mono text-[12px] font-medium tracking-[0.12em] uppercase"
                            >
                              {site.disciplineLabel}
                            </span>
                            <span
                              data-site-title
                              className="block font-serif-editorial text-[22px] leading-tight truncate"
                            >
                              {site.title}
                            </span>
                          </div>
                          <span className="ring-card-arrow font-mono text-lg shrink-0">↗</span>
                        </div>
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Subtle Ring Spin Controls + Explore Cue (bottom corners inside frame) */}
          {interactive && (
            <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-10 flex items-center justify-between">
              <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[rgba(238,244,246,0.22)] bg-[#0A0E11]/65 backdrop-blur-md px-3 py-1.5 text-[11px] font-mono tracking-wider text-[#EEF4F6]">
                <button
                  type="button"
                  onClick={() => {
                    animRef.current.targetRot -= 32;
                  }}
                  aria-label="Rotate ring left"
                  className="px-1.5 hover:text-[#9ED8E4] transition cursor-pointer"
                >
                  ‹
                </button>
                <span className="text-[#9FB4BF] select-none hidden sm:inline">DRAG OR SWIPE RING</span>
                <span className="text-[#9FB4BF] select-none sm:hidden">SWIPE</span>
                <button
                  type="button"
                  onClick={() => {
                    animRef.current.targetRot += 32;
                  }}
                  aria-label="Rotate ring right"
                  className="px-1.5 hover:text-[#9ED8E4] transition cursor-pointer"
                >
                  ›
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  document.getElementById('services')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[rgba(238,244,246,0.22)] bg-[#0A0E11]/65 backdrop-blur-md px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-[#EEF4F6] hover:border-[#3AA8D0] hover:text-[#9ED8E4] transition cursor-pointer"
              >
                <span>7 Disciplines</span>
                <span>↓</span>
              </button>
            </div>
          )}
        </div>

        {/* Layer 4: Mist */}
        <SeaMistLayer layerRef={mistRef} revealed={phase !== 'loading'} />

        {/* Layer 5: Front Petals & Light Motes */}
        <PetalLayer
          petals={FRONT_PETALS}
          colors={FRONT_PETAL_COLORS}
          layerRef={frontPetalsRef}
          zIndex={3}
          opacity={phase === 'loading' ? 0 : 1}
          reducedMotion={reducedMotion}
        />
        <MoteLayer
          layerRef={motesRef}
          opacity={phase === 'loading' ? 0 : 1}
          reducedMotion={reducedMotion}
        />
      </div>

      {/* ---------------- 6d. POINTER-FOLLOWING PREVIEW CARD ---------------- */}
      <div
        ref={previewAnchorRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[80]"
      >
        <div
          ref={previewCardRef}
          className="w-[260px] overflow-hidden rounded-[16px] transition-all"
          style={{
            backgroundColor: hoveredChoice === 'ai' ? '#05090C' : '#141C22',
            boxShadow: '0 30px 60px -28px #000000, 0 0 0 1px rgba(238, 244, 246, 0.1)',
            opacity: hoveredChoice ? 1 : 0,
            transform: hoveredChoice ? 'scale(1)' : 'scale(0.85)',
            transitionDuration: hoveredChoice ? '0.25s, 0.35s' : '0.2s, 0.25s',
            transitionProperty: 'opacity, transform',
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {hoveredChoice === 'ai' ? (
            <div className="px-4 pt-5 pb-1">
              <p className="font-serif-editorial text-[26px] leading-tight text-white">
                Tell us your brief<span className="sea-caret" />
              </p>
            </div>
          ) : (
            <div
              className="relative h-[146px] w-full bg-cover bg-center"
              style={{
                backgroundImage: activePreviewSite ? `url(${activePreviewSite.posterUrl})` : undefined,
              }}
            >
              {!reducedMotion && (
                <video
                  ref={previewVideoRef}
                  muted
                  loop
                  playsInline
                  preload="none"
                  className="h-full w-full object-cover"
                />
              )}
            </div>
          )}

          {activeWorldMeta && (
            <div className="px-[14px] py-[12px] text-[12px] leading-[1.5]">
              <div className="mb-1.5 flex items-center gap-2 font-mono text-[11px] font-medium tracking-[0.1em] uppercase text-[#EEF4F6]">
                <span
                  className="h-2 w-2 shrink-0"
                  style={{ backgroundColor: activeWorldMeta.color }}
                />
                <span>{activeWorldMeta.label}</span>
              </div>
              <p
                className="text-[12px] leading-[1.45]"
                style={{ color: hoveredChoice === 'ai' ? '#9FB4BF' : '#9FB4BF' }}
              >
                {activeWorldMeta.blurb}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
