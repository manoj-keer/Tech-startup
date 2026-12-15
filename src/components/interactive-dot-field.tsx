import { useEffect, useRef } from 'react';

interface DotNode {
  ox: number;
  oy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseRadius: number;
  phase: number;
  colorIndex: number;
}

interface BurstDot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  life: number;
  maxLife: number;
  colorIndex: number;
}

const PALETTE = [
  [214, 82, 58],   // Terracotta #D6523A
  [232, 116, 94],  // Warm Coral #E8745E
  [139, 92, 246],  // Electric Violet #8B5CF6
  [6, 182, 212],   // Cyan #06B6D4
  [16, 185, 129],  // Emerald #10B981
  [245, 158, 11],  // Amber Gold #F59E0B
  [244, 63, 94],   // Rose #F43F5E
] as const;

export function InteractiveDotField({ className = '' }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let dots: DotNode[] = [];
    let bursts: BurstDot[] = [];
    let rafId = 0;
    let time = 0;

    const pointer = {
      x: -9999,
      y: -9999,
      vx: 0,
      vy: 0,
      speed: 0,
      active: false,
      lastMoveAt: 0,
    };

    const buildGrid = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const spacing = width < 640 ? 28 : 30;
      const cols = Math.ceil(width / spacing) + 2;
      const rows = Math.ceil(height / spacing) + 2;
      const offsetX = (width - (cols - 1) * spacing) / 2;
      const offsetY = (height - (rows - 1) * spacing) / 2;

      const nextDots: DotNode[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          // Subtle hex stagger on alternating rows for organic lattice spread
          const stagger = r % 2 === 1 ? spacing * 0.5 : 0;
          const ox = offsetX + c * spacing + stagger;
          const oy = offsetY + r * spacing;
          const colorIndex = (c * 3 + r * 5) % PALETTE.length;
          nextDots.push({
            ox,
            oy,
            x: ox,
            y: oy,
            vx: 0,
            vy: 0,
            baseRadius: 1.55 + ((c + r) % 3) * 0.35,
            phase: (c * 0.45 + r * 0.65) % (Math.PI * 2),
            colorIndex,
          });
        }
      }
      dots = nextDots;
    };

    const spawnSpreadingBursts = (cx: number, cy: number, mvx: number, mvy: number, count: number) => {
      if (prefersReducedMotion) return;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.2 + Math.random() * 3.4;
        bursts.push({
          x: cx + (Math.random() - 0.5) * 14,
          y: cy + (Math.random() - 0.5) * 14,
          vx: Math.cos(angle) * speed + mvx * 0.14,
          vy: Math.sin(angle) * speed + mvy * 0.14,
          radius: 1.8 + Math.random() * 2.6,
          life: 0,
          maxLife: 28 + Math.random() * 26,
          colorIndex: Math.floor(Math.random() * PALETTE.length),
        });
      }
      if (bursts.length > 140) {
        bursts = bursts.slice(bursts.length - 140);
      }
    };

    const updatePointerFromClient = (clientX: number, clientY: number, isClick = false) => {
      const rect = container.getBoundingClientRect();
      const nx = clientX - rect.left;
      const ny = clientY - rect.top;

      if (pointer.active) {
        const dx = nx - pointer.x;
        const dy = ny - pointer.y;
        pointer.vx = dx * 0.65;
        pointer.vy = dy * 0.65;
        pointer.speed = Math.hypot(dx, dy);
      } else {
        pointer.vx = 0;
        pointer.vy = 0;
        pointer.speed = 0;
      }

      pointer.x = nx;
      pointer.y = ny;
      pointer.active = true;
      pointer.lastMoveAt = performance.now();

      if (isClick) {
        spawnSpreadingBursts(nx, ny, 0, 0, 14);
      } else if (pointer.speed > 5 && bursts.length < 130) {
        spawnSpreadingBursts(nx, ny, pointer.vx, pointer.vy, pointer.speed > 18 ? 3 : 1);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      updatePointerFromClient(e.clientX, e.clientY, false);
    };

    const onPointerDown = (e: PointerEvent) => {
      updatePointerFromClient(e.clientX, e.clientY, true);
    };

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (touch) {
        updatePointerFromClient(touch.clientX, touch.clientY, false);
      }
    };

    const onMouseLeave = () => {
      pointer.active = false;
    };

    const renderFrame = () => {
      time += 0.022;
      const isLight = document.documentElement.classList.contains('light');

      ctx.clearRect(0, 0, width, height);

      // Decay pointer velocity smoothly between move events
      pointer.vx *= 0.88;
      pointer.vy *= 0.88;
      pointer.speed *= 0.88;

      const recentlyActive =
        pointer.active && performance.now() - pointer.lastMoveAt < 3500;
      const influenceRadius = width < 640 ? 155 : 215;
      const influenceRadiusSq = influenceRadius * influenceRadius;

      // Soft chromatic spotlight under pointer
      if (recentlyActive && pointer.x > -100 && pointer.y > -100) {
        const glow = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          0,
          pointer.x,
          pointer.y,
          influenceRadius * 1.15
        );
        if (isLight) {
          glow.addColorStop(0, 'rgba(214, 82, 58, 0.14)');
          glow.addColorStop(0.45, 'rgba(139, 92, 246, 0.08)');
          glow.addColorStop(1, 'rgba(6, 182, 212, 0)');
        } else {
          glow.addColorStop(0, 'rgba(214, 82, 58, 0.18)');
          glow.addColorStop(0.45, 'rgba(139, 92, 246, 0.10)');
          glow.addColorStop(1, 'rgba(6, 182, 212, 0)');
        }
        ctx.fillStyle = glow;
        ctx.fillRect(
          pointer.x - influenceRadius * 1.15,
          pointer.y - influenceRadius * 1.15,
          influenceRadius * 2.3,
          influenceRadius * 2.3
        );
      }

      const px = pointer.x;
      const py = pointer.y;

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const rgb = PALETTE[d.colorIndex];

        // Gentle ambient organic drift even at rest
        const idleWaveX = prefersReducedMotion ? 0 : Math.sin(time + d.phase) * 1.6;
        const idleWaveY = prefersReducedMotion ? 0 : Math.cos(time * 0.9 + d.phase) * 1.6;
        const restX = d.ox + idleWaveX;
        const restY = d.oy + idleWaveY;

        let energy = 0;

        if (!prefersReducedMotion && pointer.active) {
          const dx = d.x - px;
          const dy = d.y - py;
          const distSq = dx * dx + dy * dy;

          if (distSq < influenceRadiusSq && distSq > 0.001) {
            const dist = Math.sqrt(distSq);
            const t = 1 - dist / influenceRadius;
            const eased = t * t;
            energy = t;

            // Spread radially outward from cursor + carry slight mouse wake
            const nx = dx / dist;
            const ny = dy / dist;
            const push = (5.2 + Math.min(pointer.speed * 0.22, 6.5)) * eased;
            d.vx += nx * push + pointer.vx * 0.055 * eased;
            d.vy += ny * push + pointer.vy * 0.055 * eased;
          }
        }

        if (!prefersReducedMotion) {
          // Spring return toward dynamic rest coordinates + fluid damping
          d.vx += (restX - d.x) * 0.095;
          d.vy += (restY - d.y) * 0.095;
          d.vx *= 0.80;
          d.vy *= 0.80;
          d.x += d.vx;
          d.y += d.vy;
        } else {
          d.x = d.ox;
          d.y = d.oy;
        }

        const displacement = Math.hypot(d.x - restX, d.y - restY);
        const motionEnergy = Math.min(1, displacement / 26);
        const activeLevel = Math.max(energy, motionEnergy);

        const shimmer = 0.5 + 0.5 * Math.sin(time * 1.4 + d.phase);
        const baseAlpha = isLight ? 0.24 + shimmer * 0.14 : 0.22 + shimmer * 0.14;
        const alpha = Math.min(0.98, baseAlpha + activeLevel * 0.72);
        const radius = d.baseRadius + activeLevel * 3.1;

        if (activeLevel > 0.22) {
          ctx.beginPath();
          ctx.arc(d.x, d.y, radius * 2.15, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(activeLevel * 0.22).toFixed(3)})`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(d.x, d.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // Render spreading chromatic burst dots spawned by mouse movement
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        b.life += 1;
        if (b.life >= b.maxLife) {
          bursts.splice(i, 1);
          continue;
        }
        b.x += b.vx;
        b.y += b.vy;
        b.vx *= 0.94;
        b.vy *= 0.94;

        const progress = 1 - b.life / b.maxLife;
        const rgb = PALETTE[b.colorIndex];
        const r = b.radius * (0.65 + progress * 0.65);

        ctx.beginPath();
        ctx.arc(b.x, b.y, r * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(progress * 0.18).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(progress * 0.9).toFixed(3)})`;
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    buildGrid();
    renderFrame();

    const resizeObserver = new ResizeObserver(() => {
      buildGrid();
      if (prefersReducedMotion) renderFrame();
    });
    resizeObserver.observe(container);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
