import React, { useCallback, useEffect, useRef } from 'react';
import {
  CUSTOM_PORTAL_VIDEO_URL,
  PORTAL_ARTWORKS,
  type PortalArtworkId,
} from '../data/portals';
import { LivingPaintingWebGL } from './LivingPaintingWebGL';
import { AdaptiveFramePacer, dampLerp } from '../utils/framePacer';
import './PortalGatewayStage.css';

interface PortalGatewayStageProps {
  artworkId: PortalArtworkId;
  initialApproach?: number;
  isCharged: boolean;
  isWarpingIn: boolean;
  isEmerging: boolean;
  isUiBlocked: boolean;
  onEnterWorldlines: () => void;
}

interface DepthSpark {
  angle: number;
  z: number;
  spread: number;
  size: number;
  tier: 'mote' | 'bokeh' | 'ribbon';
  hue: 'primary' | 'secondary' | 'gold' | 'white';
  twinklePhase: number;
  twinkleSpeed: number;
}

interface OrbitalFilament {
  angle: number;
  speed: number;
  radiusMul: number;
  arcSpan: number;
  width: number;
  hue: 'primary' | 'secondary' | 'gold';
  phase: number;
}

interface ForegroundBokeh {
  baseX: number; // -0.5..0.5 normalized around portal
  baseY: number;
  depth: number; // 0.3..1.0 parallax depth
  size: number;
  driftSpeed: number;
  phase: number;
  hue: 'gold' | 'cyan';
}

function makeSoftSprite(
  coreHex: string,
  midRgb: [number, number, number],
  bokeh = false
): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const [r, gr, b] = midRgb;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  if (bokeh) {
    grad.addColorStop(0, `rgba(${r}, ${gr}, ${b}, 0.34)`);
    grad.addColorStop(0.5, `rgba(${r}, ${gr}, ${b}, 0.14)`);
    grad.addColorStop(0.84, `rgba(${r}, ${gr}, ${b}, 0.04)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    grad.addColorStop(0, coreHex);
    grad.addColorStop(0.18, coreHex);
    grad.addColorStop(0.42, `rgba(${r}, ${gr}, ${b}, 0.65)`);
    grad.addColorStop(0.75, `rgba(${r}, ${gr}, ${b}, 0.14)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/**
 * 时空渡桥沉浸式远景靠近与次元穿门舞台：
 * - 初次进入以远景凝望时空渡桥（星环罗盘、深邃以太雾霭与前景光斑营造宏大纵深，告别单调空画面）
 * - 下滑/触屏拖动连续推近至渡桥门前（随时可停驻欣赏，也可上滑退回远景）
 * - 抵达门前浮现极简半透明提示语「点击渡桥，或继续下滑以步入世界线」，点击或继续下滑即开启液态次元光圈穿入世界线
 * - 从世界线原点回退时，平滑拉出并落定在渡桥门前（上滑可继续后退至远景）
 */
export const PortalGatewayStage: React.FC<PortalGatewayStageProps> = ({
  artworkId,
  initialApproach = 0,
  isCharged,
  isWarpingIn,
  isEmerging,
  isUiBlocked,
  onEnterWorldlines,
}) => {
  const artwork = PORTAL_ARTWORKS[artworkId];
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const farCueRef = useRef<HTMLDivElement | null>(null);
  const doorPromptRef = useRef<HTMLDivElement | null>(null);

  const pointerRef = useRef({ x: 0, y: 0 });
  const touchDraggedRef = useRef(false);
  const initApp = isEmerging ? 1 : initialApproach;
  const targetApproachRef = useRef(initApp);
  const approachRef = useRef(initApp);
  const warpProgressRef = useRef(isEmerging ? 1.0 : 0);
  const portalScreenRef = useRef({ x: 0, y: 0, radiusPx: 220 });

  const isTransitioning = isWarpingIn || isEmerging;

  const liveRef = useRef({ artwork, isCharged, isWarpingIn, isEmerging, isUiBlocked });
  useEffect(() => {
    liveRef.current = { artwork, isCharged, isWarpingIn, isEmerging, isUiBlocked };
  }, [artwork, isCharged, isWarpingIn, isEmerging, isUiBlocked]);

  // If entering portal from idle while still far (e.g., via Settings -> 进入世界线), glide approach smoothly to 1
  useEffect(() => {
    if (isWarpingIn || isEmerging) {
      targetApproachRef.current = 1;
      if (isEmerging) approachRef.current = 1;
    }
  }, [isWarpingIn, isEmerging]);

  // Silky symmetrical forward dive (0 -> 1) & reverse emergence (1 -> 0) timing curves
  useEffect(() => {
    let raf = 0;

    if (isWarpingIn) {
      const duration = 1140;
      const start = performance.now();
      const step = (now: number) => {
        const raw = Math.min(1, (now - start) / duration);
        const eased =
          raw < 0.5 ? 8 * raw * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 4) / 2;
        warpProgressRef.current = eased;
        if (raw < 1) raf = window.requestAnimationFrame(step);
        else warpProgressRef.current = 1;
      };
      raf = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(raf);
    }

    if (isEmerging) {
      const leadMs = 160;
      const duration = 1040;
      const start = performance.now();
      warpProgressRef.current = 1.0;

      const step = (now: number) => {
        const elapsed = now - start;
        if (elapsed < leadMs) {
          warpProgressRef.current = 1.0;
          raf = window.requestAnimationFrame(step);
          return;
        }
        const raw = Math.min(1, (elapsed - leadMs) / duration);
        const easedOut = 1 - Math.pow(1 - raw, 3.35);
        warpProgressRef.current = Math.max(0, 1.0 - easedOut);
        if (raw < 1) raf = window.requestAnimationFrame(step);
        else warpProgressRef.current = 0;
      };
      raf = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(raf);
    }

    warpProgressRef.current = 0;
    return undefined;
  }, [isWarpingIn, isEmerging]);

  // Continuous scroll-to-approach (0 -> 1) & threshold scroll-through-door to enter Worldlines
  useEffect(() => {
    let doorPressure = 0;
    let lastTouchY = 0;
    let touchTravel = 0;
    let touchInOverlay = false;

    const onWheel = (event: WheelEvent) => {
      if (liveRef.current.isWarpingIn || liveRef.current.isEmerging || liveRef.current.isUiBlocked) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]') || target?.closest('.settings-popover')) return;
      event.preventDefault();

      const dy = event.deltaY;

      // Already standing right before the portal threshold: continuing to scroll down dives through!
      if (dy > 6 && targetApproachRef.current >= 0.99 && approachRef.current >= 0.92) {
        doorPressure += dy;
        if (doorPressure >= 58) {
          doorPressure = 0;
          onEnterWorldlines();
        }
        return;
      }

      doorPressure = 0;
      const deltaApp = dy * 0.00135;
      targetApproachRef.current = Math.max(0, Math.min(1, targetApproachRef.current + deltaApp));
    };

    const onTouchStart = (event: TouchEvent) => {
      const target = event.target as HTMLElement | null;
      touchInOverlay = Boolean(
        target?.closest('[role="dialog"]') ||
          target?.closest('.settings-popover') ||
          target?.closest('.floating-settings-root')
      );
      touchTravel = 0;
      touchDraggedRef.current = false;
      if (event.touches[0]) lastTouchY = event.touches[0].clientY;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (
        touchInOverlay ||
        liveRef.current.isWarpingIn ||
        liveRef.current.isEmerging ||
        liveRef.current.isUiBlocked ||
        !event.touches[0]
      ) {
        return;
      }
      event.preventDefault();
      const curY = event.touches[0].clientY;
      const dy = lastTouchY - curY;
      lastTouchY = curY;
      touchTravel += Math.abs(dy);
      if (touchTravel > 12) {
        touchDraggedRef.current = true;
      }

      if (dy > 3 && targetApproachRef.current >= 0.99 && approachRef.current >= 0.92) {
        doorPressure += dy;
        if (doorPressure >= 38) {
          doorPressure = 0;
          onEnterWorldlines();
        }
        return;
      }

      doorPressure = 0;
      targetApproachRef.current = Math.max(0, Math.min(1, targetApproachRef.current + dy * 0.0038));
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (liveRef.current.isWarpingIn || liveRef.current.isEmerging || liveRef.current.isUiBlocked) {
        return;
      }
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'button' || tag === 'input') return;

      if (event.key === 'ArrowDown' || event.key === 'PageDown') {
        event.preventDefault();
        if (approachRef.current >= 0.9) {
          onEnterWorldlines();
        } else {
          targetApproachRef.current = Math.min(1, targetApproachRef.current + 0.42);
        }
      } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault();
        targetApproachRef.current = Math.max(0, targetApproachRef.current - 0.42);
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (approachRef.current >= 0.72) {
          onEnterWorldlines();
        } else {
          targetApproachRef.current = 1;
        }
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onEnterWorldlines]);

  // 2D Atmospheric Depth Canvas: Kaladesh Astrolabe Rings, Foreground Bokeh, Orbital Filigree & Warp Ribbons
  useEffect(() => {
    const canvas = fxCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, width <= 768 ? 1.25 : 1.4);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, width <= 768 ? 1.25 : 1.4);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (portalScreenRef.current.x === 0) {
        portalScreenRef.current = {
          x: width * liveRef.current.artwork.portalCenter[0],
          y: height * liveRef.current.artwork.portalCenter[1],
          radiusPx: Math.min(width, height) * 0.28,
        };
      }
    };

    resize();
    window.addEventListener('resize', resize);

    const sprites = {
      primary: makeSoftSprite('#ffffff', [103, 232, 255], false),
      secondary: makeSoftSprite('#ffffff', [179, 136, 255], false),
      gold: makeSoftSprite('#fffdf0', [244, 205, 136], false),
      white: makeSoftSprite('#ffffff', [216, 245, 255], false),
      bokehPrimary: makeSoftSprite('#ffffff', [103, 232, 255], true),
      bokehGold: makeSoftSprite('#fffdf0', [244, 205, 136], true),
    };

    const sparks: DepthSpark[] = Array.from({ length: 68 }, (_, idx) => {
      const roll = idx % 10;
      const tier: DepthSpark['tier'] = roll < 5 ? 'mote' : roll < 8 ? 'ribbon' : 'bokeh';
      const hue: DepthSpark['hue'] =
        idx % 5 === 0 ? 'gold' : idx % 3 === 0 ? 'secondary' : idx % 2 === 0 ? 'primary' : 'white';
      return {
        angle: Math.random() * Math.PI * 2,
        z: 0.08 + Math.random() * 0.92,
        spread: 0.28 + Math.random() * 1.18,
        size: tier === 'bokeh' ? 14 + Math.random() * 14 : 3.4 + Math.random() * 4.4,
        tier,
        hue,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 1.5 + Math.random() * 2.8,
      };
    });

    const filaments: OrbitalFilament[] = Array.from({ length: 10 }, (_, idx) => ({
      angle: (idx / 10) * Math.PI * 2 + Math.random() * 0.4,
      speed: (0.14 + Math.random() * 0.22) * (idx % 2 === 0 ? 1 : -1),
      radiusMul: 0.62 + (idx % 5) * 0.11 + Math.random() * 0.06,
      arcSpan: 0.32 + Math.random() * 0.46,
      width: 0.8 + Math.random() * 0.85,
      hue: idx % 3 === 0 ? 'gold' : idx % 2 === 0 ? 'primary' : 'secondary',
      phase: Math.random() * Math.PI * 2,
    }));

    // Foreground depth bokeh motes drifting across the vault — sweep outward past lens as you scroll closer!
    const fgBokeh: ForegroundBokeh[] = Array.from({ length: 18 }, (_, idx) => {
      const angle = (idx / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const dist = 0.22 + Math.random() * 0.44;
      return {
        baseX: Math.cos(angle) * dist,
        baseY: Math.sin(angle) * dist * 0.82,
        depth: 0.35 + Math.random() * 0.65,
        size: 16 + Math.random() * 34,
        driftSpeed: 0.35 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
        hue: idx % 3 === 0 ? 'cyan' : 'gold',
      };
    });

    let rafId = 0;
    let time = 0;
    const pacer = new AdaptiveFramePacer(performance.now());

    const drawAstrolabeRing = (
      cx: number,
      cy: number,
      radius: number,
      rot: number,
      alpha: number,
      colorRgb: string,
      ticks: number,
      withDiamonds: boolean
    ) => {
      if (alpha < 0.01 || radius > Math.max(width, height) * 1.15) return;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);

      // Broken antique-gold filigree circle (4 graceful arcs leaving airy visual breathing gaps)
      ctx.strokeStyle = `rgba(${colorRgb}, ${alpha * 0.52})`;
      ctx.lineWidth = 0.8;
      for (let q = 0; q < 4; q++) {
        const startA = q * (Math.PI * 0.5) + 0.12;
        const endA = (q + 1) * (Math.PI * 0.5) - 0.12;
        ctx.beginPath();
        ctx.arc(0, 0, radius, startA, endA);
        ctx.stroke();
      }

      // Secondary hair-thin concentric inner guide ring
      ctx.strokeStyle = `rgba(${colorRgb}, ${alpha * 0.24})`;
      ctx.lineWidth = 0.55;
      ctx.setLineDash([3, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.94, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Delicate planar compass degree tick-marks
      ctx.strokeStyle = `rgba(${colorRgb}, ${alpha * 0.46})`;
      ctx.lineWidth = 0.7;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * Math.PI * 2;
        const isMajor = i % 6 === 0;
        const rIn = radius - (isMajor ? 7 : 3);
        const rOut = radius + (isMajor ? 3 : 0);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
        ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
        ctx.stroke();
      }

      // Tiny hollow Kaladesh diamond compass markers on the 4 cardinal vertices
      if (withDiamonds) {
        ctx.strokeStyle = `rgba(${colorRgb}, ${alpha * 0.78})`;
        ctx.lineWidth = 0.85;
        for (let q = 0; q < 4; q++) {
          const a = q * (Math.PI * 0.5);
          const dx = Math.cos(a) * radius;
          const dy = Math.sin(a) * radius;
          ctx.save();
          ctx.translate(dx, dy);
          ctx.rotate(a + Math.PI * 0.25);
          ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);
          ctx.restore();
        }
      }

      ctx.restore();
    };

    const draw = (now: number) => {
      rafId = window.requestAnimationFrame(draw);

      const {
        artwork: art,
        isCharged: charged,
        isWarpingIn: warpingIn,
        isEmerging: emerging,
      } = liveRef.current;

      const diffApp = targetApproachRef.current - approachRef.current;
      const warp = warpProgressRef.current;
      const isActive = warp > 0.001 || Math.abs(diffApp) > 0.002 || warpingIn || emerging;
      const { shouldDraw, dtScale } = pacer.step(now, isActive);
      if (!shouldDraw) return;

      // Smooth frame-rate independent camera approach interpolation (0 = far vista, 1 = standing right before the door)
      if (Math.abs(diffApp) < 0.001) {
        approachRef.current = targetApproachRef.current;
      } else {
        approachRef.current += diffApp * dampLerp(charged ? 0.085 : 0.25, dtScale);
      }

      const app = approachRef.current;
      const { x: cx, y: cy, radiusPx } = portalScreenRef.current;
      time += 0.016 * dtScale;

      // Drive minimalist translucent far-cue & door-threshold whisper smoothly
      if (farCueRef.current) {
        const cueOpacity =
          warpingIn || emerging ? 0 : Math.max(0, 1 - app / 0.36) * 0.62;
        farCueRef.current.style.opacity = cueOpacity.toFixed(3);
        farCueRef.current.style.transform = `translate(-50%, ${(app * 18).toFixed(1)}px)`;
      }

      if (doorPromptRef.current) {
        const rawDoor = Math.max(0, Math.min(1, (app - 0.7) / 0.26));
        const doorEase = rawDoor * rawDoor * (3 - 2 * rawDoor);
        const promptOpacity = warpingIn || emerging ? 0 : doorEase;
        doorPromptRef.current.style.opacity = promptOpacity.toFixed(3);
        doorPromptRef.current.style.transform = `translate(-50%, ${((1 - doorEase) * 12).toFixed(1)}px)`;
      }

      ctx.clearRect(0, 0, width, height);

      if ((!charged && warp <= 0.001) || warp >= 0.996) {
        return;
      }

      const fxEnvelope = 1 - Math.max(0, (warp - 0.8) / 0.2);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowBlur = 0;

      const [pr, pg, pb] = art.primaryRgb;
      const [sr, sg, sb] = art.secondaryRgb;
      const dir = emerging ? -1 : 1;

      // 1) Monumental 3D-Depth Kaladesh Golden Astrolabe Rings (fill the far vista, rush past camera as you walk up!)
      const farDepthAlpha = Math.max(0, 1 - app * 1.18) * (1 - warp);
      if (farDepthAlpha > 0.01) {
        const pOffX = -pointerRef.current.x * 26;
        const pOffY = -pointerRef.current.y * 18;
        const minDim = Math.min(width, height);

        // Outer grand vault astrolabe ring (foreground layer — sweeps past edges rapidly on scroll)
        drawAstrolabeRing(
          cx + pOffX * 1.45,
          cy + pOffY * 1.45,
          minDim * 0.44 * (1 + app * 1.55),
          time * 0.045,
          farDepthAlpha * 0.46,
          '236, 198, 134',
          48,
          true
        );

        // Mid counter-rotating planar calibration ring
        drawAstrolabeRing(
          cx + pOffX * 0.9,
          cy + pOffY * 0.9,
          minDim * 0.34 * (1 + app * 1.15),
          -time * 0.068 + 0.4,
          farDepthAlpha * 0.42,
          `${pr}, ${pg}, ${pb}`,
          36,
          false
        );

        // Subtle distant inner gold halo ring framing the portal core
        drawAstrolabeRing(
          cx + pOffX * 0.45,
          cy + pOffY * 0.45,
          radiusPx * 1.06 * (1 + app * 0.52),
          time * 0.09,
          Math.max(0, 1 - app * 0.92) * (1 - warp) * 0.38,
          '244, 205, 136',
          24,
          true
        );
      }

      // 2) Deep Foreground Aether Bokeh Motes (parallax rush outward past camera as you scroll closer!)
      const bokehPresence = Math.max(0, 1 - app * 0.9) * (1 - warp);
      if (bokehPresence > 0.01) {
        for (const bk of fgBokeh) {
          const expand = 1 + app * (1.25 + bk.depth * 1.9);
          const bx =
            cx +
            bk.baseX * width * expand -
            pointerRef.current.x * 38 * bk.depth +
            Math.sin(time * bk.driftSpeed + bk.phase) * 14;
          const by =
            cy +
            bk.baseY * height * expand -
            pointerRef.current.y * 28 * bk.depth +
            Math.cos(time * bk.driftSpeed * 0.8 + bk.phase) * 11;

          if (bx < -80 || bx > width + 80 || by < -80 || by > height + 80) continue;
          const d = bk.size * (1 + app * 0.75 * bk.depth);
          const twinkle = 0.55 + 0.45 * Math.sin(time * 1.2 + bk.phase);
          const img = bk.hue === 'gold' ? sprites.bokehGold : sprites.bokehPrimary;
          ctx.globalAlpha = bokehPresence * 0.26 * twinkle;
          ctx.drawImage(img, bx - d * 0.5, by - d * 0.5, d, d);
        }
        ctx.globalAlpha = 1;
      }

      // 3) Delicate Curved Kaladesh Orbital Filigree Light Threads around the Painted Portal Ring
      const warpSin = Math.sin(warp * Math.PI);
      const orbitExpand = 1 + Math.pow(warp, 1.55) * 3.1;
      const appEnergy = 0.65 + 0.35 * app;
      for (const fil of filaments) {
        fil.angle += fil.speed * (0.016 + warpSin * 0.042) * dir * dtScale;
        const r = radiusPx * fil.radiusMul * orbitExpand;
        if (r > Math.max(width, height) * 1.35) continue;

        const pulse = 0.55 + 0.45 * Math.sin(time * 1.9 + fil.phase);
        const alpha = (0.18 * appEnergy + warpSin * 0.52) * pulse * fxEnvelope;
        if (alpha < 0.015) continue;

        const a0 = fil.angle;
        const a1 = fil.angle + fil.arcSpan * (1 + warpSin * 0.45);
        const x0 = cx + Math.cos(a0) * r;
        const y0 = cy + Math.sin(a0) * r * 0.94;
        const x1 = cx + Math.cos(a1) * r;
        const y1 = cy + Math.sin(a1) * r * 0.94;

        const rgb =
          fil.hue === 'gold'
            ? '248, 214, 152'
            : fil.hue === 'secondary'
              ? `${sr}, ${sg}, ${sb}`
              : `${pr}, ${pg}, ${pb}`;

        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, `rgba(${rgb}, 0)`);
        grad.addColorStop(0.55, `rgba(${rgb}, ${alpha * 0.72})`);
        grad.addColorStop(0.92, `rgba(255, 252, 245, ${alpha})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);

        ctx.beginPath();
        ctx.ellipse(cx, cy, r, r * 0.94, 0, a0, a1);
        ctx.strokeStyle = grad;
        ctx.lineWidth = fil.width * (1 + warpSin * 0.8);
        ctx.lineCap = 'round';
        ctx.stroke();

        const headSprite =
          fil.hue === 'gold'
            ? sprites.gold
            : fil.hue === 'secondary'
              ? sprites.secondary
              : sprites.primary;
        const hd = (5.5 + warpSin * 6.5) * pulse;
        ctx.globalAlpha = alpha * 0.9;
        ctx.drawImage(headSprite, x1 - hd * 0.5, y1 - hd * 0.5, hd, hd);
        ctx.globalAlpha = 1;
      }

      // 4) Multi-Tier Soft Stardust & Needle-Tapered Hyperspace Light Ribbons
      const approachVelBoost = Math.min(0.022, Math.abs(diffApp) * 0.09);
      const approachDir = diffApp < -0.004 ? -1 : 1;
      const effDir = warp > 0.01 ? dir : approachDir;
      const baseVelocity = (0.002 + approachVelBoost + Math.pow(warp, 1.2) * 0.044) * effDir;

      for (const sp of sparks) {
        sp.z -= baseVelocity * (0.62 + sp.spread * 0.44) * dtScale;
        sp.angle += (0.003 + warpSin * 0.018) * (sp.hue === 'secondary' ? -1 : 1) * effDir * dtScale;

        if (sp.z <= 0.04) {
          sp.z = 0.96 + Math.random() * 0.08;
          sp.angle = Math.random() * Math.PI * 2;
        } else if (sp.z >= 1.06) {
          sp.z = 0.08 + Math.random() * 0.08;
          sp.angle = Math.random() * Math.PI * 2;
        }

        const projScale = 1 / sp.z;
        const distNow = radiusPx * 0.25 * sp.spread * projScale;
        const x = cx + Math.cos(sp.angle) * distNow;
        const y = cy + Math.sin(sp.angle) * distNow * 0.92;
        if (x < -80 || x > width + 80 || y < -80 || y > height + 80) continue;

        const twinkle = 0.62 + 0.38 * Math.sin(time * sp.twinkleSpeed + sp.twinklePhase);
        const depthFade = Math.min(1, (1.02 - sp.z) * 1.4) * Math.min(1, sp.z * 5.2);
        const alpha = depthFade * twinkle * (0.66 + warpSin * 0.34) * fxEnvelope;
        if (alpha < 0.015) continue;

        if ((warp > 0.045 || approachVelBoost > 0.005) && sp.tier !== 'bokeh') {
          const trailSpan = Math.abs(baseVelocity) * (5.2 + warpSin * 11.5) * effDir;
          const prevZ = Math.max(0.05, Math.min(1.06, sp.z + trailSpan));
          const prevDist = radiusPx * 0.25 * sp.spread * (1 / prevZ);
          const px = cx + Math.cos(sp.angle) * prevDist;
          const py = cy + Math.sin(sp.angle) * prevDist * 0.92;

          const rgb =
            sp.hue === 'gold'
              ? '246, 210, 142'
              : sp.hue === 'secondary'
                ? `${sr}, ${sg}, ${sb}`
                : sp.hue === 'white'
                  ? '235, 250, 255'
                  : `${pr}, ${pg}, ${pb}`;

          const tGrad = ctx.createLinearGradient(px, py, x, y);
          tGrad.addColorStop(0, `rgba(${rgb}, 0)`);
          tGrad.addColorStop(0.68, `rgba(${rgb}, ${alpha * 0.65})`);
          tGrad.addColorStop(1, `rgba(255, 255, 255, ${alpha * 0.92})`);

          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x, y);
          ctx.strokeStyle = tGrad;
          ctx.lineWidth = Math.max(0.7, (0.85 + warpSin * 1.15) * Math.min(1.4, projScale * 0.45));
          ctx.lineCap = 'round';
          ctx.stroke();

          const headImg =
            sp.hue === 'gold'
              ? sprites.gold
              : sp.hue === 'secondary'
                ? sprites.secondary
                : sp.hue === 'white'
                  ? sprites.white
                  : sprites.primary;
          const d = Math.max(3.5, sp.size * (0.55 + warpSin * 0.45));
          ctx.globalAlpha = alpha * 0.86;
          ctx.drawImage(headImg, x - d * 0.5, y - d * 0.5, d, d);
          ctx.globalAlpha = 1;
        } else {
          const img =
            sp.tier === 'bokeh'
              ? sp.hue === 'gold'
                ? sprites.bokehGold
                : sprites.bokehPrimary
              : sp.hue === 'gold'
                ? sprites.gold
                : sp.hue === 'secondary'
                  ? sprites.secondary
                  : sp.hue === 'white'
                    ? sprites.white
                    : sprites.primary;
          const d = sp.size * (0.52 + (1 - sp.z) * 0.72);
          ctx.globalAlpha = sp.tier === 'bokeh' ? alpha * 0.34 : alpha * 0.84;
          ctx.drawImage(img, x - d * 0.5, y - d * 0.5, d, d);
          ctx.globalAlpha = 1;
        }
      }

      ctx.restore();
    };

    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const handlePortalCoordsUpdate = useCallback(
    (coords: { x: number; y: number; radiusPx: number }) => {
      portalScreenRef.current = coords;
    },
    []
  );

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const nx = (event.clientX / window.innerWidth - 0.5) * 2;
    const ny = (event.clientY / window.innerHeight - 0.5) * 2;
    pointerRef.current = { x: nx, y: ny };
  };

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (touchDraggedRef.current) {
      touchDraggedRef.current = false;
      return;
    }
    if (isTransitioning || isUiBlocked) return;
    const target = event.target as HTMLElement;
    if (target.closest('button') || target.closest('a') || target.closest('[role="dialog"]')) {
      return;
    }

    // Far vista: smoothly glide up to stand before the portal threshold;
    // Already near/before the door: immediately dive through into the Worldlines!
    if (approachRef.current < 0.65) {
      targetApproachRef.current = 1;
      return;
    }
    onEnterWorldlines();
  };

  return (
    <section
      className={`gateway-stage ${isWarpingIn ? 'gateway-stage--warping' : ''} ${
        isEmerging ? 'gateway-stage--emerging' : ''
      }`}
      onMouseMove={handleMouseMove}
      onClick={handleStageClick}
      aria-label="时空渡桥传送门"
    >
      {CUSTOM_PORTAL_VIDEO_URL ? (
        <video
          className={`portal-custom-video ${isWarpingIn ? 'portal-custom-video--warping' : ''} ${
            isEmerging ? 'portal-custom-video--emerging' : ''
          }`}
          src={CUSTOM_PORTAL_VIDEO_URL}
          autoPlay
          loop
          muted
          playsInline
        />
      ) : (
        <LivingPaintingWebGL
          artwork={artwork}
          isCharged={isCharged}
          approachRef={approachRef}
          warpProgressRef={warpProgressRef}
          pointerRef={pointerRef}
          onScreenPortalUpdate={handlePortalCoordsUpdate}
        />
      )}

      <canvas ref={fxCanvasRef} className="portal-fx-canvas" aria-hidden="true" />

      {/* Whisper-quiet far-vista scroll cue (fades smoothly as you approach the bridge) */}
      <div ref={farCueRef} className="gateway-far-cue" aria-hidden="true">
        <span className="gateway-far-cue-line" />
        <span className="gateway-far-cue-text">向下滑动 · 靠近渡桥</span>
      </div>

      {/* Minimal translucent poetic threshold line appearing ONLY once standing before the portal door */}
      <div ref={doorPromptRef} className="gateway-door-whisper" aria-live="polite">
        <span className="gateway-whisper-rule" aria-hidden="true" />
        <span className="gateway-whisper-text">点击渡桥，或继续下滑以步入世界线</span>
        <span className="gateway-whisper-rule" aria-hidden="true" />
      </div>
    </section>
  );
};
