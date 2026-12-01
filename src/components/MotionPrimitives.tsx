import React, { useEffect, useRef, useState } from 'react';
import './MotionPrimitives.css';

/* ==================== 1. CLICK SPARK OVERLAY (React Bits ClickSpark) ==================== */
interface SparkBurst {
  x: number;
  y: number;
  startTime: number;
  color: string;
}

export const ClickSparkLayer: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const burstsRef = useRef<SparkBurst[]>([]);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastDraw = 0;
    const DURATION = 420;
    const SPARK_COUNT = 8;
    const MAX_RADIUS = 28;
    const MIN_INTERVAL_MS = 1000 / 60 - 0.6;

    const render = (now: number) => {
      if (burstsRef.current.length === 0) {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        rafId = 0;
        return;
      }

      rafId = window.requestAnimationFrame(render);
      if (now - lastDraw < MIN_INTERVAL_MS) return;
      lastDraw = now;

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      for (let i = burstsRef.current.length - 1; i >= 0; i--) {
        const b = burstsRef.current[i];
        const raw = (now - b.startTime) / DURATION;
        if (raw >= 1) {
          burstsRef.current.splice(i, 1);
          continue;
        }

        const ease = 1 - Math.pow(1 - raw, 3);
        const dist = ease * MAX_RADIUS;
        const lineLen = (1 - ease) * 9.5;
        const alpha = (1 - raw) * 0.92;

        for (let s = 0; s < SPARK_COUNT; s++) {
          const angle = (s / SPARK_COUNT) * Math.PI * 2 + 0.22;
          const x1 = b.x + Math.cos(angle) * dist;
          const y1 = b.y + Math.sin(angle) * dist;
          const x2 = b.x + Math.cos(angle) * (dist + lineLen);
          const y2 = b.y + Math.sin(angle) * (dist + lineLen);

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = s % 2 === 0 ? b.color : '#fff6e0';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 1.45 * (1 - raw * 0.45);
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!enabledRef.current) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest('button, a, [role="tab"]')) return;

      burstsRef.current.push({
        x: event.clientX,
        y: event.clientY,
        startTime: performance.now(),
        color: Math.random() > 0.4 ? '#67e8ff' : '#f4cd88',
      });
      if (!rafId) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', onPointerDown);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <canvas ref={canvasRef} className="click-spark-canvas" aria-hidden="true" />;
};

/* ==================== 2. MAGNETIC WRAPPER (React Bits Magnet) ==================== */
interface MagneticProps {
  children: React.ReactNode;
  strength?: number;
  maxOffset?: number;
  disabled?: boolean;
  className?: string;
}

export const Magnetic: React.FC<MagneticProps> = ({
  children,
  strength = 0.28,
  maxOffset = 7,
  disabled = false,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement | null>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      disabled ||
      !ref.current ||
      (typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches)
    ) {
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const tx = Math.max(-maxOffset, Math.min(maxOffset, dx * strength));
    const ty = Math.max(-maxOffset, Math.min(maxOffset, dy * strength));
    ref.current.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
  };

  const handleLeave = () => {
    if (!ref.current) return;
    ref.current.style.transform = 'translate3d(0px, 0px, 0)';
  };

  return (
    <div
      ref={ref}
      className={`magnetic-wrap ${className}`}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      {children}
    </div>
  );
};

/* ==================== 3. SCRAMBLE DECODE TEXT (Lusion Viewport-Enter Decode) ==================== */
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·/';

interface ScrambleTextProps {
  text: string;
  active?: boolean;
  duration?: number;
  className?: string;
}

export const ScrambleText: React.FC<ScrambleTextProps> = ({
  text,
  active = true,
  duration = 360,
  className,
}) => {
  const [output, setOutput] = useState(text);

  useEffect(() => {
    if (!active) {
      setOutput(text);
      return;
    }

    let rafId = 0;
    const start = performance.now();
    let lastDraw = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      if (progress < 1 && lastDraw > 0 && now - lastDraw < 30) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastDraw = now;
      const lockedCount = Math.floor(progress * text.length);

      let result = '';
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (i < lockedCount || ch === ' ' || ch === '.' || ch === '-' || ch === '/') {
          result += ch;
        } else {
          result += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        }
      }

      setOutput(result);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setOutput(text);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [text, active, duration]);

  return <span className={className}>{output}</span>;
};

/* ==================== 4. PROXIMITY SPECULAR BORDER GLOW HOOK (React Bits BorderGlow / SpecularButton) ==================== */
export function useProximityGlow(
  ref: React.RefObject<HTMLElement | null>,
  proximityPx = 220,
  enabled = true
) {
  useEffect(() => {
    if (!enabled) return;
    if (typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;

      // Nearest distance to element bounding box
      const clampedX = Math.max(rect.left, Math.min(rect.right, e.clientX));
      const clampedY = Math.max(rect.top, Math.min(rect.bottom, e.clientY));
      const dist = Math.hypot(e.clientX - clampedX, e.clientY - clampedY);

      const intensity = Math.max(0, 1 - dist / proximityPx);
      const angleDeg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;

      el.style.setProperty('--spec-angle', `${angleDeg.toFixed(1)}deg`);
      el.style.setProperty('--spec-intensity', intensity.toFixed(3));
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [ref, proximityPx, enabled]);
}

/* ==================== 5. SPECULAR BUTTON (React Bits SpecularButton + Tactile Spring) ==================== */
interface SpecularButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  accent?: 'cyan' | 'gold';
}

export const SpecularButton: React.FC<SpecularButtonProps> = ({
  accent = 'cyan',
  className = '',
  children,
  onMouseMove,
  onMouseLeave,
  ...rest
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  useProximityGlow(btnRef, 180, true);

  const handleMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = btnRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--btn-mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--btn-my', `${e.clientY - rect.top}px`);
    }
    onMouseMove?.(e);
  };

  const handleLeave = (e: React.MouseEvent<HTMLButtonElement>) => {
    onMouseLeave?.(e);
  };

  return (
    <button
      ref={btnRef}
      className={`specular-btn specular-btn--${accent} ${className}`}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      {...rest}
    >
      <span className="specular-btn-rim" aria-hidden="true" />
      <span className="specular-btn-sheen" aria-hidden="true" />
      <span className="specular-btn-inner">{children}</span>
    </button>
  );
};
