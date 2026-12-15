import { useEffect, useRef, useState } from 'react';
import {
  BACK_PETALS,
  FRONT_PETALS,
  FRONT_PETAL_COLORS,
  SEA_MOTES,
  SEA_STILL_URL,
  SEA_VIDEO_URL,
  type PetalDef,
} from '@/lib/sea-ring-data';

export function PetalLayer({
  petals,
  colors,
  layerRef,
  zIndex,
  opacity = 1,
  reducedMotion,
}: {
  petals: PetalDef[];
  colors?: string[];
  layerRef?: React.RefObject<HTMLDivElement | null>;
  zIndex: number;
  opacity?: number;
  reducedMotion: boolean;
}) {
  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-[-4%] transition-opacity duration-900"
      style={{ zIndex, opacity }}
    >
      {petals.map(([left, top, width, dur, delay], idx) => {
        const bg = colors ? colors[idx] : idx % 2 === 0 ? '#FFFFFF' : '#D6EEF3';
        const mirrored = idx % 3 === 0;
        return (
          <span
            key={idx}
            className="sea-petal"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: `${width}px`,
              height: `${(width * 0.62).toFixed(2)}px`,
              background: bg,
              animation: reducedMotion
                ? 'none'
                : `${mirrored ? 'sea-petal-drift-mirror' : 'sea-petal-drift'} ${dur}s linear ${delay}s infinite`,
              opacity: reducedMotion ? 0.55 : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

export function MoteLayer({
  layerRef,
  opacity = 1,
  reducedMotion,
}: {
  layerRef?: React.RefObject<HTMLDivElement | null>;
  opacity?: number;
  reducedMotion: boolean;
}) {
  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-[-4%] transition-opacity duration-900"
      style={{ zIndex: 4, opacity }}
    >
      {SEA_MOTES.map(([left, top, size, dur, delay], idx) => (
        <span
          key={idx}
          className="sea-mote"
          style={{
            left: `${left}%`,
            top: `${top}%`,
            width: `${size}px`,
            height: `${size}px`,
            animation: reducedMotion ? 'none' : `sea-mote-float ${dur}s ease-in-out ${delay}s infinite`,
            opacity: reducedMotion ? 0.4 : undefined,
          }}
        />
      ))}
    </div>
  );
}

export function SeaSceneBackground({
  sceneRef,
  active,
  revealed = true,
  objectPosition = '50% 62%',
  reducedMotion,
}: {
  sceneRef?: React.RefObject<HTMLDivElement | null>;
  active: boolean;
  revealed?: boolean;
  objectPosition?: string;
  reducedMotion: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(false);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;

    if (reducedMotion || !active) {
      vid.pause();
      return;
    }

    if (!vid.src) {
      vid.src = SEA_VIDEO_URL;
    }
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }, [active, reducedMotion]);

  return (
    <div
      ref={sceneRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-[-4%] transition-opacity duration-900"
      style={{ zIndex: 0, opacity: revealed ? 1 : 0 }}
    >
      <img
        src={SEA_STILL_URL}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
        style={{ objectPosition }}
      />
      {!reducedMotion && (
        <video
          ref={videoRef}
          muted
          loop
          playsInline
          preload="none"
          onPlaying={() => setVideoPlaying(true)}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-800"
          style={{
            objectPosition,
            opacity: videoPlaying ? 1 : 0,
          }}
        />
      )}
      <div className="sea-grain-layer" />
    </div>
  );
}

export function SeaMistLayer({
  layerRef,
  revealed = true,
}: {
  layerRef?: React.RefObject<HTMLDivElement | null>;
  revealed?: boolean;
}) {
  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className="pointer-events-none absolute left-[-6%] right-[-6%] bottom-[-4%] h-[46%]"
      style={{
        zIndex: 3,
        opacity: revealed ? 0.92 : 0,
        transform: revealed ? 'translateY(0)' : 'translateY(18%)',
        transition:
          'opacity 0.9s cubic-bezier(0.22, 1, 0.36, 1), transform 1.6s cubic-bezier(0.22, 1, 0.36, 1)',
        backgroundImage: [
          'radial-gradient(60% 70% at 18% 100%, rgba(250, 252, 253, 0.78), transparent 70%)',
          'radial-gradient(55% 60% at 82% 100%, rgba(250, 252, 253, 0.7), transparent 72%)',
          'linear-gradient(to top, rgba(246, 250, 251, 0.55), transparent 75%)',
        ].join(', '),
      }}
    />
  );
}

export function usePointerParallax(
  layers: Array<{ ref: React.RefObject<HTMLDivElement | null>; depth: number }>,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled) {
      layers.forEach(({ ref }) => {
        if (ref.current) ref.current.style.transform = '';
      });
      return;
    }

    const isFine = window.matchMedia?.('(pointer: fine)').matches ?? false;
    if (!isFine) return;

    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let vx = 0;
    let vy = 0;
    let raf = 0;
    let last = performance.now();

    const onMove = (e: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w) * 2 - 1;
      targetY = (e.clientY / h) * 2 - 1;
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // Spring: stiffness 40, damping 18, mass 1
      const ax = 40 * (targetX - x) - 18 * vx;
      const ay = 40 * (targetY - y) - 18 * vy;
      vx += ax * dt;
      vy += ay * dt;
      x += vx * dt;
      y += vy * dt;

      for (const { ref, depth } of layers) {
        if (ref.current) {
          ref.current.style.transform = `translate3d(${(-x * depth).toFixed(2)}px, ${(-y * depth * 0.5).toFixed(2)}px, 0)`;
        }
      }

      raf = requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    raf = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
    };
  }, [enabled, layers]);
}

export { BACK_PETALS, FRONT_PETALS, FRONT_PETAL_COLORS };
