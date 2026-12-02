import React, { useEffect, useRef } from 'react';
import { ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { formatPortalHost, type PortalItem } from '../data/portals';
import { ScrambleText } from './MotionPrimitives';

export type MiniWindowSide = 'left' | 'right' | 'above' | 'below';

interface JellyMiniWindowProps {
  portal: PortalItem;
  phase: 'open' | 'closing';
  left: number;
  top: number;
  width: number;
  side: MiniWindowSide;
  statusLabel: string;
  isCharged: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClose: () => void;
  onOpenSite: (portal: PortalItem) => void;
}

/**
 * Lusion-inspired Elastic Crystal-Jelly Mini-Window:
 * - Real 2nd-order Hooke's Law spring-mass oscillator (under-damped gelatin squash & stretch, shear wobble, 3D pillow tilt)
 * - Live cursor velocity injection so gliding or wiggling across the window creates authentic squishy jelly ripples
 * - Translucent frosted gel lens + convex specular meniscus + counter-inertia inner preview parallax
 * - Auto-sleeps its rAF loop the moment the spring settles (0% idle CPU cost)
 */
export const JellyMiniWindow: React.FC<JellyMiniWindowProps> = ({
  portal,
  phase,
  left,
  top,
  width,
  side,
  statusLabel,
  isCharged,
  onMouseEnter,
  onMouseLeave,
  onClose,
  onOpenSite,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const lastMouseRef = useRef<{ x: number; y: number } | null>(null);
  const isHoveredRef = useRef(false);
  const isPressedRef = useRef(false);
  const rafRef = useRef(0);
  const lastTimeRef = useRef(0);

  // Coupled spring-mass state for translucent crystal-jelly deformation
  const springRef = useRef({
    tx: 0,
    ty: 0,
    vtx: 0,
    vty: 0,
    sx: 1,
    sy: 1,
    vsx: 0,
    vsy: 0,
    skewX: 0,
    skewY: 0,
    vSkewX: 0,
    vSkewY: 0,
    rx: 0,
    ry: 0,
    vrx: 0,
    vry: 0,
    gelX: 50,
    gelY: 28,
    targetGelX: 50,
    targetGelY: 28,
    targetRx: 0,
    targetRy: 0,
    targetSx: 1,
    targetSy: 1,
    targetTx: 0,
    targetTy: 0,
  });

  const startLoopRef = useRef<() => void>(() => {});

  useEffect(() => {
    const step = (now: number) => {
      const el = cardRef.current;
      if (!el) {
        rafRef.current = 0;
        return;
      }

      const rawDt = lastTimeRef.current ? (now - lastTimeRef.current) / 1000 : 1 / 60;
      lastTimeRef.current = now;
      const dt = Math.min(0.032, Math.max(0.004, rawDt));

      const s = springRef.current;
      // Under-damped gelatin spring constants (ζ ≈ 0.44 -> 2-3 juicy, silky pudding wobbles!)
      const kPos = 220;
      const cPos = 13.5;
      const kScale = 245;
      const cScale = 12.6;
      const kSkew = 195;
      const cSkew = 11.4;
      const kTilt = 180;
      const cTilt = 14.2;

      // Integrate 2nd-order harmonic springs
      s.vtx += ((s.targetTx - s.tx) * kPos - s.vtx * cPos) * dt;
      s.vty += ((s.targetTy - s.ty) * kPos - s.vty * cPos) * dt;
      s.tx += s.vtx * dt;
      s.ty += s.vty * dt;

      s.vsx += ((s.targetSx - s.sx) * kScale - s.vsx * cScale) * dt;
      s.vsy += ((s.targetSy - s.sy) * kScale - s.vsy * cScale) * dt;
      s.sx += s.vsx * dt;
      s.sy += s.vsy * dt;

      s.vSkewX += (-s.skewX * kSkew - s.vSkewX * cSkew) * dt;
      s.vSkewY += (-s.skewY * kSkew - s.vSkewY * cSkew) * dt;
      s.skewX += s.vSkewX * dt;
      s.skewY += s.vSkewY * dt;

      s.vrx += ((s.targetRx - s.rx) * kTilt - s.vrx * cTilt) * dt;
      s.vry += ((s.targetRy - s.ry) * kTilt - s.vry * cTilt) * dt;
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;

      const gelLerp = 1 - Math.exp(-11 * dt);
      s.gelX += (s.targetGelX - s.gelX) * gelLerp;
      s.gelY += (s.targetGelY - s.gelY) * gelLerp;

      // Subtle dynamic corner-radius elasticity linked to live squash/stretch difference!
      const flex = Math.max(-5, Math.min(5, (s.sx - s.sy) * 28));
      const rA = (20 + flex).toFixed(1);
      const rB = (20 - flex).toFixed(1);

      el.style.setProperty('--j-tx', `${s.tx.toFixed(2)}px`);
      el.style.setProperty('--j-ty', `${s.ty.toFixed(2)}px`);
      el.style.setProperty('--j-sx', s.sx.toFixed(4));
      el.style.setProperty('--j-sy', s.sy.toFixed(4));
      el.style.setProperty('--j-skx', `${s.skewX.toFixed(2)}deg`);
      el.style.setProperty('--j-sky', `${s.skewY.toFixed(2)}deg`);
      el.style.setProperty('--j-rx', `${s.rx.toFixed(2)}deg`);
      el.style.setProperty('--j-ry', `${s.ry.toFixed(2)}deg`);
      el.style.setProperty('--gel-x', `${s.gelX.toFixed(1)}%`);
      el.style.setProperty('--gel-y', `${s.gelY.toFixed(1)}%`);
      el.style.setProperty('--j-radius', `${rA}px ${rB}px ${rA}px ${rB}px`);

      // Counter-inertia parallax inside the glossy 20:13 lens so preview floats inside crystal gel!
      const innerX = (-s.ry * 0.9 - s.skewX * 0.7).toFixed(2);
      const innerY = (s.rx * 0.9 - s.skewY * 0.7).toFixed(2);
      el.style.setProperty('--shot-x', `${innerX}px`);
      el.style.setProperty('--shot-y', `${innerY}px`);

      const energy =
        Math.abs(s.targetTx - s.tx) +
        Math.abs(s.targetTy - s.ty) +
        Math.abs(s.vtx) * 0.05 +
        Math.abs(s.vty) * 0.05 +
        Math.abs(s.targetSx - s.sx) * 60 +
        Math.abs(s.targetSy - s.sy) * 60 +
        Math.abs(s.vsx) * 8 +
        Math.abs(s.vsy) * 8 +
        Math.abs(s.skewX) * 4 +
        Math.abs(s.skewY) * 4 +
        Math.abs(s.vSkewX) * 0.6 +
        Math.abs(s.vSkewY) * 0.6 +
        Math.abs(s.targetRx - s.rx) * 4 +
        Math.abs(s.targetRy - s.ry) * 4 +
        Math.abs(s.targetGelX - s.gelX) * 0.1 +
        Math.abs(s.targetGelY - s.gelY) * 0.1;

      if (energy > 0.08) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = 0;
        lastTimeRef.current = 0;
      }
    };

    startLoopRef.current = () => {
      if (!rafRef.current) {
        lastTimeRef.current = 0;
        rafRef.current = window.requestAnimationFrame(step);
      }
    };

    // Launch jelly pop impulse on mount!
    const s = springRef.current;
    if (isCharged) {
      if (side === 'right' || side === 'left') {
        const dir = side === 'right' ? 1 : -1;
        s.tx = -dir * 12;
        s.ty = 3;
        s.vtx = dir * 115;
        s.vty = -20;
        s.sx = 0.76;
        s.sy = 1.22;
        s.vsx = 3.5;
        s.vsy = -2.8;
        s.skewY = -dir * 4.4;
        s.vSkewY = dir * 22;
        s.ry = -dir * 8;
      } else {
        const dir = side === 'above' ? -1 : 1;
        s.tx = 0;
        s.ty = -dir * 14;
        s.vty = dir * 110;
        s.sx = 1.2;
        s.sy = 0.75;
        s.vsx = -2.6;
        s.vsy = 3.4;
        s.skewX = dir * 3.2;
        s.rx = -dir * 7.5;
      }
      startLoopRef.current();
    }

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
    // Run launch impulse once per mounted portal key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Elastic jelly recoil impulse when transitioning into closing phase!
  useEffect(() => {
    if (phase !== 'closing' || !isCharged) return;
    const s = springRef.current;
    s.targetRx = 0;
    s.targetRy = 0;
    if (side === 'right' || side === 'left') {
      const dir = side === 'right' ? 1 : -1;
      s.targetTx = -dir * 20;
      s.targetSx = 0.78;
      s.targetSy = 1.16;
      s.vsx = -2.4;
      s.vsy = 1.9;
      s.vSkewY = -dir * 18;
    } else {
      const dir = side === 'above' ? -1 : 1;
      s.targetTy = -dir * 18;
      s.targetSx = 1.16;
      s.targetSy = 0.78;
      s.vsx = 1.9;
      s.vsy = -2.4;
    }
    startLoopRef.current();
  }, [phase, side, isCharged]);

  const handleEnter = () => {
    isHoveredRef.current = true;
    onMouseEnter();
    if (!isCharged) return;
    const s = springRef.current;
    // Juicy tactile gelatin poke on cursor entry
    s.vsx += 1.25;
    s.vsy -= 1.15;
    startLoopRef.current();
  };

  const handleMove = (e: React.MouseEvent<HTMLElement>) => {
    if (!isCharged || phase === 'closing' || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));

    const prev = lastMouseRef.current;
    const dx = prev ? Math.max(-28, Math.min(28, e.clientX - prev.x)) : 0;
    const dy = prev ? Math.max(-28, Math.min(28, e.clientY - prev.y)) : 0;
    lastMouseRef.current = { x: e.clientX, y: e.clientY };

    const s = springRef.current;
    s.targetGelX = nx * 100;
    s.targetGelY = ny * 100;
    // Soft convex jelly pillow tilt
    s.targetRy = (nx - 0.5) * 11.5;
    s.targetRx = (0.5 - ny) * 9.5;
    // Live velocity-coupled jelly shear & squash-stretch wobble!
    s.vSkewX += dx * 0.52;
    s.vSkewY += dy * 0.42;
    const impulse = (Math.abs(dx) - Math.abs(dy)) * 0.018;
    s.vsx += impulse;
    s.vsy -= impulse;
    s.vtx += dx * 0.35;
    s.vty += dy * 0.35;

    startLoopRef.current();
  };

  const handleLeave = () => {
    isHoveredRef.current = false;
    isPressedRef.current = false;
    lastMouseRef.current = null;
    const s = springRef.current;
    s.targetRx = 0;
    s.targetRy = 0;
    s.targetSx = 1;
    s.targetSy = 1;
    s.targetGelX = 50;
    s.targetGelY = 24;
    if (isCharged) startLoopRef.current();
    onMouseLeave();
  };

  const handlePointerDown = () => {
    if (!isCharged) return;
    isPressedRef.current = true;
    const s = springRef.current;
    // Squish gently downward like pressing a soft translucent jelly cushion
    s.targetSx = 1.055;
    s.targetSy = 0.935;
    s.vsx += 1.4;
    s.vsy -= 1.6;
    startLoopRef.current();
  };

  const handlePointerUp = () => {
    if (!isPressedRef.current) return;
    isPressedRef.current = false;
    const s = springRef.current;
    s.targetSx = 1;
    s.targetSy = 1;
    s.vsx -= 1.5;
    s.vsy += 1.7;
    if (isCharged) startLoopRef.current();
  };

  return (
    <article
      ref={cardRef}
      className={`wl3d-tree-minipage wl3d-tree-minipage--side-${side} ${
        phase === 'closing' ? 'wl3d-tree-minipage--closing' : 'wl3d-tree-minipage--open'
      }`}
      style={
        {
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
          '--mini-accent': portal.accent,
        } as React.CSSProperties
      }
      onMouseEnter={handleEnter}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      aria-label={`${portal.title} 站点小页面预览`}
    >
      {/* Translucent Crystal-Jelly Convex Specular Meniscus & Cursor Caustic Gloss */}
      <span className="wl3d-jelly-meniscus" aria-hidden="true" />
      <span className="wl3d-jelly-caustic" aria-hidden="true" />

      <a
        href={portal.url}
        target="_blank"
        rel="noopener noreferrer"
        className="wl3d-minipage-link"
        onClick={() => onOpenSite(portal)}
      >
        <div className="wl3d-minipage-media-frame">
          <div className="wl3d-minipage-viewport">
            <div
              className="wl3d-minipage-shot"
              style={{ backgroundImage: `url(${portal.backdropImage})` }}
            />
            <div className="wl3d-minipage-sheen" aria-hidden="true" />
            <span className="wl3d-minipage-status-pill">
              <i className={`wl3d-minipage-status wl3d-minipage-status--${portal.status}`} />
              {statusLabel}
            </span>
            <span className="wl3d-minipage-div">{portal.divergence}</span>
          </div>
        </div>

        <div className="wl3d-minipage-body">
          <div className="wl3d-minipage-kicker">
            <ScrambleText
              text={`${portal.code} • ${formatPortalHost(portal.url).toUpperCase()}`}
              active={phase === 'open'}
              duration={320}
            />
          </div>

          <div className="wl3d-minipage-title-row">
            <span className="wl3d-minipage-title-track">
              <ArrowRight size={15} className="wl3d-minipage-slide-arrow" aria-hidden="true" />
              <strong className="wl3d-minipage-title">{portal.title}</strong>
            </span>
            <ArrowUpRight size={14} className="wl3d-minipage-ext-icon" aria-hidden="true" />
          </div>

          <span className="wl3d-minipage-desc">{portal.description}</span>
        </div>
      </a>

      <button
        type="button"
        className="wl3d-minipage-close"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="关闭站点预览"
      >
        <X size={12} />
      </button>
    </article>
  );
};
