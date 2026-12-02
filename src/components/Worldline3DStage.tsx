import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { formatPortalHost, PORTALS, type PortalItem } from '../data/portals';
import { PortalCard } from './PortalCard';
import { AdaptiveFramePacer, dampLerp } from '../utils/framePacer';
import {
  getTreeColorByHeight,
  getTreeTrunkPoint,
  projectTreePoint,
  sampleAmbientTwigPoint,
  sampleTreeBranchPoint,
  TREE_AMBIENT_TWIGS,
  TREE_STATION_SPECS,
} from '../utils/worldlineTree';
import './Worldline3DStage.css';

export type WorldlineField = 'origin' | 'alpha' | 'beta' | 'gamma';

export interface WorldlineTelemetry {
  /** Nearest station index (0 = ORIGIN, 1..N = station) */
  stationIndex: number;
  /** Current major worldline attractor field (origin / alpha / beta / gamma) */
  field: WorldlineField;
  /** Exact station divergence when settled, or interpolated value between adjacent stations in transit */
  divergence: string;
  /** Strict inclusive lower bound (millionths) between the two surrounding stations */
  rangeMinMicros: number;
  /** Strict inclusive upper bound (millionths) between the two surrounding stations */
  rangeMaxMicros: number;
  /** Interpolated base divergence (millionths) at current 3D worldline position */
  baseMicros: number;
  /** True ONLY when physically settled at a station or origin (fixes the Nixie digits) */
  isSettledAtStation: boolean;
  /** True while actively gliding along the worldline */
  isMoving: boolean;
  /** Normalized instantaneous velocity 0..1 */
  speedNorm: number;
  accent: string;
  /** Continuous progress 0..PORTALS.length */
  continuousIndex: number;
}

interface Worldline3DStageProps {
  jumpCommand: { stationIndex: number; seq: number } | null;
  isCharged: boolean;
  isSurging: boolean;
  isEntering: boolean;
  isReturning: boolean;
  isUiBlocked: boolean;
  onTelemetryChange: (telemetry: WorldlineTelemetry) => void;
  onReturnToPortal: () => void;
}

const STATION_SPACING = 360;
const LAST_STATION_Z = PORTALS.length * STATION_SPACING;
/** 终点之后翻转至仰视「世界线树」全览视角的 3D 镜头翻转跨度 */
const TREE_FLIP_SPAN = 480;
const TREE_VIEW_Z = LAST_STATION_Z + TREE_FLIP_SPAN;
const MAX_WORLD_Z = TREE_VIEW_Z;
/** 仰视世界线树下鼠标靠近亮星弹出小页面的感应半径（px） */
const TREE_STAR_HOVER_RADIUS = 48;
/** 近站磁吸阈值：停在距离某站点（或原点）±95 单位内自动柔和吸附，超出则自由停驻中途 */
const SNAP_THRESHOLD = 95;
/** 站点卡片从光点展开与实景背景连续显隐的 3D 感应半径 */
const CARD_REVEAL_RADIUS = 148;
const BASE_FOV = 660;
const CAMERA_OFFSET_Z = 480;

function divergenceToMicros(div: string): number {
  const parsed = Math.round(parseFloat(div) * 1_000_000);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatMicros(micros: number): string {
  const safe = Math.max(0, Math.min(9_999_999, Math.round(micros)));
  const intPart = Math.floor(safe / 1_000_000);
  const fracPart = String(safe % 1_000_000).padStart(6, '0');
  return `${intPart}.${fracPart}`;
}

const STATION_DIVERGENCE_MICROS: number[] = [
  0,
  ...PORTALS.map((p) => divergenceToMicros(p.divergence)),
];

function getSpinePoint(z: number) {
  return {
    x: Math.sin(z * 0.00185) * 175 + Math.sin(z * 0.00075) * 55,
    y: 96 + Math.cos(z * 0.00145) * 46,
  };
}

function getStationWorldPos(stationNum: number) {
  const z = stationNum * STATION_SPACING;
  const spine = getSpinePoint(z);
  const side = stationNum % 2 === 1 ? -1 : 1;
  return {
    x: spine.x + side * 208,
    y: spine.y - 74,
    z,
    side,
    spineX: spine.x,
    spineY: spine.y,
  };
}

function getFieldByZ(z: number): WorldlineField {
  const s = z / STATION_SPACING;
  if (s < 0.35) return 'origin';
  if (s < 4.5) return 'alpha';
  if (s < 9.5) return 'beta';
  return 'gamma';
}

function getBranchColorByZ(z: number): string {
  const field = getFieldByZ(z);
  if (field === 'origin' || field === 'alpha') return '#67e8ff';
  if (field === 'beta') return '#b388ff';
  return '#f5cc84';
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(103, 232, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function computeTelemetryFromZ(
  extZ: number,
  instVelocity: number,
  hoveredTreeStation: number | null = null
): WorldlineTelemetry {
  const clamped = Math.max(0, Math.min(MAX_WORLD_Z, extZ));
  const continuousIndex = Math.min(PORTALS.length, clamped / STATION_SPACING);
  const field = getFieldByZ(Math.min(LAST_STATION_Z, clamped));
  const isMoving = instVelocity >= 0.45;
  const speedNorm = Math.min(1, instVelocity / 24);

  // Upward-looking Worldline Tree view: lock onto hovered star's exact divergence (or final station when idle)
  if (clamped >= LAST_STATION_Z + 28) {
    const activeNum =
      hoveredTreeStation && hoveredTreeStation >= 1 && hoveredTreeStation <= PORTALS.length
        ? hoveredTreeStation
        : PORTALS.length;
    const portal = PORTALS[activeNum - 1];
    const exactMicros = STATION_DIVERGENCE_MICROS[activeNum];
    return {
      stationIndex: activeNum,
      field: portal.branch,
      divergence: portal.divergence,
      rangeMinMicros: exactMicros,
      rangeMaxMicros: exactMicros,
      baseMicros: exactMicros,
      isSettledAtStation: true,
      isMoving: false,
      speedNorm: 0,
      accent: portal.accent,
      continuousIndex: PORTALS.length,
    };
  }

  // Settled cleanly at ORIGIN
  if (clamped <= 22 && instVelocity < 1.6) {
    return {
      stationIndex: 0,
      field: 'origin',
      divergence: '0.000000',
      rangeMinMicros: 0,
      rangeMaxMicros: 0,
      baseMicros: 0,
      isSettledAtStation: true,
      isMoving: false,
      speedNorm: 0,
      accent: '#67e8ff',
      continuousIndex,
    };
  }

  // Settled cleanly at a station (fixes the Nixie divergence!)
  const nearestS = Math.max(1, Math.min(PORTALS.length, Math.round(continuousIndex)));
  const distToNearest = Math.abs(clamped - nearestS * STATION_SPACING);
  if (distToNearest <= 24 && instVelocity < 1.8) {
    const portal = PORTALS[nearestS - 1];
    const exactMicros = STATION_DIVERGENCE_MICROS[nearestS];
    return {
      stationIndex: nearestS,
      field: portal.branch,
      divergence: portal.divergence,
      rangeMinMicros: exactMicros,
      rangeMaxMicros: exactMicros,
      baseMicros: exactMicros,
      isSettledAtStation: true,
      isMoving: false,
      speedNorm: 0,
      accent: portal.accent,
      continuousIndex,
    };
  }

  // Moving or stopped midway between two stations:
  // Interpolate cleanly inside the strict open interval (lowStation, highStation)
  const lowIdx = Math.max(0, Math.min(PORTALS.length - 1, Math.floor(continuousIndex)));
  const highIdx = lowIdx + 1;
  const lowMicros = STATION_DIVERGENCE_MICROS[lowIdx];
  const highMicros = STATION_DIVERGENCE_MICROS[highIdx];
  const rangeMinMicros = lowMicros + 1;
  const rangeMaxMicros = Math.max(rangeMinMicros, highMicros - 1);
  const frac = Math.max(0, Math.min(1, continuousIndex - lowIdx));
  const baseMicros = Math.max(
    rangeMinMicros,
    Math.min(rangeMaxMicros, Math.round(lowMicros + (highMicros - lowMicros) * frac))
  );

  return {
    stationIndex: nearestS,
    field,
    divergence: formatMicros(baseMicros),
    rangeMinMicros,
    rangeMaxMicros,
    baseMicros,
    isSettledAtStation: false,
    isMoving,
    speedNorm,
    accent: getBranchColorByZ(clamped),
    continuousIndex,
  };
}

interface ProjectedPt {
  x: number;
  y: number;
  scale: number;
  dz: number;
}

interface TunnelStar {
  angle: number;
  radius: number;
  z: number;
  speed: number;
  size: number;
  hue: 'cyan' | 'copper' | 'violet' | 'white';
}

interface StardustParticle {
  t: number;
  speed: number;
  radialOffset: number;
  phase: number;
  size: number;
  tier: 'micro' | 'streak' | 'bokeh';
  hue: 'cyan' | 'gold' | 'violet' | 'white';
  twinkleSpeed: number;
}

interface Shockwave {
  x: number;
  y: number;
  z: number;
  color: string;
  progress: number;
}

interface StationWaterRipple {
  stationNum: number;
  progress: number;
  color: string;
  originX: number;
  originY: number;
  maxR: number;
}

interface ProjectedBeacon {
  stationNum: number;
  portal: PortalItem;
  screenX: number;
  screenY: number;
  scale: number;
  opacity: number;
}

interface ProjectedTreeStar {
  stationNum: number;
  portal: PortalItem;
  x: number;
  y: number;
  scale: number;
}

const TREE_STATUS_LABEL: Record<PortalItem['status'], string> = {
  online: '在线',
  subsite: '内置子站',
  wip: '构筑中',
};

function getTreeMiniPageLayout(starX: number, starY: number, vw: number, vh: number) {
  const isMobile = vw <= 680;
  const popupW = isMobile ? Math.min(284, vw - 32) : 272;
  const popupH = isMobile ? 222 : 216;

  if (isMobile) {
    const left = Math.round((vw - popupW) * 0.5);
    const openAbove = starY > vh * 0.46;
    const rawTop = openAbove ? starY - popupH - 22 : starY + 24;
    const top = Math.round(Math.max(66, Math.min(vh - 114 - popupH, rawTop)));
    const edgeX = Math.max(left + 26, Math.min(left + popupW - 26, starX));
    const edgeY = top + popupH < starY ? top + popupH : top;
    return { left, top, width: popupW, edgeX, edgeY };
  }

  // Open OUTWARD away from the tree trunk into the wide starry sky so the Worldline Tree stays unobstructed!
  const openRight = starX >= vw * 0.5;
  const rawLeft = openRight ? starX + 28 : starX - 28 - popupW;
  const left = Math.round(Math.max(22, Math.min(vw - popupW - 38, rawLeft)));
  const top = Math.round(Math.max(24, Math.min(vh - 118 - popupH, starY - popupH * 0.45)));
  const edgeX = left > starX ? left : left + popupW;
  const edgeY = Math.max(top + 22, Math.min(top + popupH - 22, starY));
  return { left, top, width: popupW, edgeX, edgeY };
}

function createGlowSprite(coreColor: string, midColor: string, softBokeh = false): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;

  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  if (softBokeh) {
    grad.addColorStop(0, hexToRgba(midColor, 0.42));
    grad.addColorStop(0.45, hexToRgba(midColor, 0.22));
    grad.addColorStop(0.75, hexToRgba(midColor, 0.08));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    grad.addColorStop(0, coreColor);
    grad.addColorStop(0.16, coreColor);
    grad.addColorStop(0.36, hexToRgba(midColor, 0.72));
    grad.addColorStop(0.68, hexToRgba(midColor, 0.16));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  }

  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function traceSmoothSpline(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) * 0.5;
    const midY = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

function drawSeamlessEnergyBeam(
  ctx: CanvasRenderingContext2D,
  pts: ProjectedPt[],
  color: string,
  options: {
    baseAlpha?: number;
    coreWidth?: number;
    glowScale?: number;
    fadeStart?: boolean;
    fadeEnd?: boolean;
  } = {}
) {
  if (pts.length < 2) return;
  const {
    baseAlpha = 1,
    coreWidth = 1.6,
    glowScale = 1,
    fadeStart = false,
    fadeEnd = false,
  } = options;

  const first = pts[0];
  const last = pts[pts.length - 1];

  const makeGrad = (strokeColor: string, peakAlpha: number) => {
    const grad = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
    grad.addColorStop(0, fadeStart ? hexToRgba(strokeColor, 0) : hexToRgba(strokeColor, peakAlpha));
    if (fadeStart) grad.addColorStop(0.24, hexToRgba(strokeColor, peakAlpha));
    if (fadeEnd) {
      grad.addColorStop(0.82, hexToRgba(strokeColor, peakAlpha));
      grad.addColorStop(1, hexToRgba(strokeColor, 0));
    } else {
      grad.addColorStop(1, hexToRgba(strokeColor, peakAlpha));
    }
    return grad;
  };

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowBlur = 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pure 4-pass layered volumetric additive strokes (visually identical Gaussian silk glow, 20x faster with ZERO shadowBlur!)
  traceSmoothSpline(ctx, pts);
  ctx.strokeStyle = makeGrad(color, 0.085 * baseAlpha);
  ctx.lineWidth = 17.5 * glowScale;
  ctx.stroke();

  ctx.strokeStyle = makeGrad(color, 0.19 * baseAlpha);
  ctx.lineWidth = 9.2 * glowScale;
  ctx.stroke();

  ctx.strokeStyle = makeGrad(color, 0.46 * baseAlpha);
  ctx.lineWidth = 3.8 * glowScale;
  ctx.stroke();

  ctx.strokeStyle = makeGrad('#ffffff', 0.94 * baseAlpha);
  ctx.lineWidth = coreWidth;
  ctx.stroke();

  ctx.restore();
}

function drawOpticalStarFlare(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
  intensity = 1
) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  const haloR = radius * 4.2 * intensity;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, haloR);
  grad.addColorStop(0, `rgba(255, 255, 255, ${0.98 * alpha})`);
  grad.addColorStop(0.12, hexToRgba(color, 0.78 * alpha));
  grad.addColorStop(0.35, hexToRgba(color, 0.24 * alpha));
  grad.addColorStop(0.68, hexToRgba(color, 0.05 * alpha));
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, haloR, 0, Math.PI * 2);
  ctx.fill();

  const drawNeedle = (length: number, halfThick: number, angleRad: number, spikeAlpha: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angleRad);
    const sGrad = ctx.createLinearGradient(-length, 0, length, 0);
    sGrad.addColorStop(0, hexToRgba(color, 0));
    sGrad.addColorStop(0.32, hexToRgba(color, 0.45 * spikeAlpha));
    sGrad.addColorStop(0.5, `rgba(255, 255, 255, ${0.95 * spikeAlpha})`);
    sGrad.addColorStop(0.68, hexToRgba(color, 0.45 * spikeAlpha));
    sGrad.addColorStop(1, hexToRgba(color, 0));

    ctx.fillStyle = sGrad;
    ctx.beginPath();
    ctx.moveTo(-length, 0);
    ctx.quadraticCurveTo(0, -halfThick, length, 0);
    ctx.quadraticCurveTo(0, halfThick, -length, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const hLen = radius * 4.8 * intensity;
  const vLen = radius * 2.5 * intensity;
  const dLen = radius * 1.35 * intensity;

  drawNeedle(hLen, Math.max(0.9, radius * 0.14), 0, alpha * 0.92);
  drawNeedle(vLen, Math.max(0.7, radius * 0.1), Math.PI / 2, alpha * 0.78);
  drawNeedle(dLen, Math.max(0.5, radius * 0.06), Math.PI / 4, alpha * 0.45);
  drawNeedle(dLen, Math.max(0.5, radius * 0.06), -Math.PI / 4, alpha * 0.45);

  ctx.restore();
}

export const Worldline3DStage: React.FC<Worldline3DStageProps> = ({
  jumpCommand,
  isCharged,
  isSurging,
  isEntering,
  isReturning,
  isUiBlocked,
  onTelemetryChange,
  onReturnToPortal,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const backdropLayerRef = useRef<HTMLDivElement | null>(null);
  const cardWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollThumbRef = useRef<HTMLDivElement | null>(null);
  const scrollTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

  const pointerRef = useRef({ x: 0, y: 0 });
  const pointerPxRef = useRef({ x: -9999, y: -9999, active: false });
  const targetZRef = useRef(0);
  const extendedZRef = useRef(0);
  const lastScrollDirRef = useRef<1 | -1>(1);
  const smoothVelRef = useRef(0);
  const camRollRef = useRef(0);
  const camPosRef = useRef({ x: 0, y: 40, z: -CAMERA_OFFSET_Z });
  const dynamicFovRef = useRef(BASE_FOV);
  const shockwavesRef = useRef<Shockwave[]>([]);
  const waterRippleRef = useRef<StationWaterRipple | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const originArrivedAtRef = useRef(performance.now());
  const enterProgressRef = useRef(isEntering ? 0 : 1);
  const returnProgressRef = useRef(0);

  const lastShockStationRef = useRef(0);
  const lastDisplayedStationRef = useRef<number | null>(null);
  const lastTelemetrySigRef = useRef('');
  const lastFieldRef = useRef<WorldlineField>('origin');
  const fieldShiftWaveRef = useRef(0);
  const fieldShiftColorRef = useRef('#ff9a3c');
  const lastSettledRef = useRef(true);

  const [beacons, setBeacons] = useState<ProjectedBeacon[]>([]);
  const [displayedStation, setDisplayedStation] = useState<number | null>(null);
  const [originScreenPos, setOriginScreenPos] = useState<{
    x: number;
    y: number;
    visible: boolean;
  } | null>(null);
  const [isTreeViewActive, setIsTreeViewActive] = useState(false);
  const [treeStars, setTreeStars] = useState<ProjectedTreeStar[]>([]);
  const [hoveredTreeStation, setHoveredTreeStation] = useState<number | null>(null);
  const [hoveredTreeStarPos, setHoveredTreeStarPos] = useState<{ x: number; y: number } | null>(null);
  const [launchFlashColor, setLaunchFlashColor] = useState<string | null>(null);
  const [fieldShiftPulse, setFieldShiftPulse] = useState(false);
  const fieldShiftTimerRef = useRef<number | null>(null);

  const isTreeViewRef = useRef(false);
  const treeFlipRef = useRef(0);
  const treeFlipAnimRef = useRef<{
    active: boolean;
    from: number;
    to: number;
    startTime: number;
    duration: number;
  }>({ active: false, from: 0, to: 0, startTime: 0, duration: 1450 });
  const hoveredTreeStationRef = useRef<number | null>(null);
  const isPointerOverMiniPageRef = useRef(false);
  const miniPageCloseTimerRef = useRef<number | null>(null);
  const treeStarsRef = useRef<ProjectedTreeStar[]>([]);
  const hoverLockedByTapRef = useRef(false);

  const liveRef = useRef({
    isCharged,
    isSurging,
    isEntering,
    isReturning,
    isUiBlocked,
    onTelemetryChange,
    onReturnToPortal,
  });
  useEffect(() => {
    liveRef.current = {
      isCharged,
      isSurging,
      isEntering,
      isReturning,
      isUiBlocked,
      onTelemetryChange,
      onReturnToPortal,
    };
  }, [
    isCharged,
    isSurging,
    isEntering,
    isReturning,
    isUiBlocked,
    onTelemetryChange,
    onReturnToPortal,
  ]);

  // Staggered deferred preload of station previews AFTER portal dive completes (prevents decode stutter during transit!)
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const startTimer = window.setTimeout(() => {
      PORTALS.forEach((p, idx) => {
        const t = window.setTimeout(() => {
          if (cancelled) return;
          const img = new Image();
          img.decoding = 'async';
          img.src = p.backdropImage;
        }, idx * 140);
        timers.push(t);
      });
    }, 1450);
    timers.push(startTimer);
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const startTreeFlip = (to: 0 | 1, durationMs?: number, keepCurrentTargetZ = false) => {
    const cur = treeFlipRef.current;
    const dist = Math.abs(to - cur);
    const defaultDur = to === 1 ? 1450 : 1180;
    const dur = durationMs ?? Math.max(380, Math.round(defaultDur * Math.max(0.35, dist)));
    lastScrollDirRef.current = to === 1 ? 1 : -1;
    if (to === 1) {
      waterRippleRef.current = null;
    }
    if (!keepCurrentTargetZ) {
      targetZRef.current = to === 1 ? TREE_VIEW_Z : LAST_STATION_Z;
    }
    if (!liveRef.current.isCharged) {
      treeFlipRef.current = to;
      treeFlipAnimRef.current.active = false;
      return;
    }
    treeFlipAnimRef.current = {
      active: true,
      from: cur,
      to,
      startTime: performance.now(),
      duration: dur,
    };
  };

  // Respond to explicit direct-jump commands (initial arrival, bottom rail click, CommandPalette, Random Warp)
  useEffect(() => {
    if (!jumpCommand) return;
    if (snapTimerRef.current) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (treeFlipRef.current > 0.01 || treeFlipAnimRef.current.to === 1) {
      startTreeFlip(0, 680);
    }
    const clamped = Math.max(0, Math.min(PORTALS.length, jumpCommand.stationIndex));
    targetZRef.current = clamped * STATION_SPACING;
    if (clamped === 0) {
      originArrivedAtRef.current = performance.now();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpCommand]);

  // Smooth forward parallax arrival while PortalGatewayStage's dimensional aperture opens above (1140ms)
  useEffect(() => {
    if (!isEntering) {
      enterProgressRef.current = 1;
      return;
    }
    let raf = 0;
    const start = performance.now();
    const duration = 1140;
    enterProgressRef.current = 0;
    const step = (now: number) => {
      const raw = Math.min(1, (now - start) / duration);
      enterProgressRef.current = 1 - Math.pow(1 - raw, 3);
      if (raw < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [isEntering]);

  // Silky 1160ms reverse-warp retreat synchronized 1:1 with PortalGatewayStage's closing dimensional aperture!
  useEffect(() => {
    if (!isReturning) {
      returnProgressRef.current = 0;
      return;
    }
    let raf = 0;
    const start = performance.now();
    const duration = 1160;
    const step = (now: number) => {
      const raw = Math.min(1, (now - start) / duration);
      // Smooth cubic S-curve so reverse flight starts gently and blends seamlessly into the closing portal
      returnProgressRef.current =
        raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      if (raw < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [isReturning]);

  // Proximity Magnetic Snap scheduler:
  // - 0..LAST_STATION_Z: snaps ONLY if within ±SNAP_THRESHOLD of a station/origin; otherwise stays paused mid-space!
  // - LAST_STATION_Z..TREE_VIEW_Z: smoothly commits into full Upward-Looking Worldline Tree View or back to EX-04.
  const scheduleProximitySnap = () => {
    if (snapTimerRef.current) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = window.setTimeout(() => {
      snapTimerRef.current = null;
      if (isScrubbingRef.current || liveRef.current.isReturning) {
        return;
      }

      const curZ = targetZRef.current;

      if (curZ > LAST_STATION_Z) {
        const shouldCommitTree =
          lastScrollDirRef.current > 0
            ? curZ >= LAST_STATION_Z + 110
            : curZ >= TREE_VIEW_Z - 95;
        startTreeFlip(shouldCommitTree ? 1 : 0);
        return;
      }

      const nearestIdx = Math.max(0, Math.min(PORTALS.length, Math.round(curZ / STATION_SPACING)));
      const nearestZ = nearestIdx * STATION_SPACING;
      const dist = Math.abs(curZ - nearestZ);

      if (dist <= SNAP_THRESHOLD && dist > 1) {
        targetZRef.current = nearestZ;
        if (nearestIdx === 0) {
          originArrivedAtRef.current = performance.now();
        }
      }
    }, 210);
  };

  // Continuous Free-Scroll Wheel, Touch Drag & Keyboard Controls
  useEffect(() => {
    let originUpPressure = 0;
    let treeEntryPressure = 0;
    let treeExitPressure = 0;
    let lastTouchY = 0;
    let touchInOverlay = false;

    const onWheel = (event: WheelEvent) => {
      if (
        liveRef.current.isUiBlocked ||
        liveRef.current.isReturning ||
        liveRef.current.isEntering
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]') || target?.closest('.settings-popover')) return;
      event.preventDefault();

      const deltaZ = event.deltaY * 0.92;
      if (deltaZ > 0) lastScrollDirRef.current = 1;
      else if (deltaZ < 0) lastScrollDirRef.current = -1;

      const flipVal = treeFlipRef.current;
      const flipAnim = treeFlipAnimRef.current;

      // In or flipping into Worldline Tree: smooth intentional upward scroll triggers silky reverse flip to EX-04!
      if (flipVal > 0.12 || (flipAnim.active && flipAnim.to === 1)) {
        if (deltaZ < 0) {
          treeExitPressure += Math.abs(event.deltaY);
          treeEntryPressure = 0;
          if (treeExitPressure >= 30 && !(flipAnim.active && flipAnim.to === 0)) {
            treeExitPressure = 0;
            startTreeFlip(0);
          }
        } else {
          treeExitPressure = 0;
        }
        return;
      }

      // Already flipping back down from Worldline Tree: absorb stray wheel ticks until nearly settled
      if (flipAnim.active && flipAnim.to === 0 && flipVal > 0.08) {
        if (deltaZ > 24) {
          startTreeFlip(1);
        }
        return;
      }

      // Resting at final station EX-04: gentle downward scroll immediately launches the 1.45s silky 3D Tree Flip!
      if (
        deltaZ > 0 &&
        targetZRef.current >= LAST_STATION_Z - 36 &&
        extendedZRef.current >= LAST_STATION_Z - 64
      ) {
        treeEntryPressure += event.deltaY;
        if (treeEntryPressure >= 34) {
          treeEntryPressure = 0;
          startTreeFlip(1);
        }
        return;
      }
      treeEntryPressure = 0;

      // When resting at ORIGIN (0), upward scroll pressure smoothly retreats to the Planar Bridge portal
      if (deltaZ < 0 && targetZRef.current <= 2 && extendedZRef.current <= 18) {
        const now = performance.now();
        if (now - originArrivedAtRef.current > 400) {
          originUpPressure += Math.abs(event.deltaY);
          if (originUpPressure >= 48) {
            originUpPressure = 0;
            liveRef.current.onReturnToPortal();
          }
        }
        return;
      }

      originUpPressure = 0;
      const prevTarget = targetZRef.current;
      const nextTarget = Math.max(0, Math.min(LAST_STATION_Z, prevTarget + deltaZ));
      targetZRef.current = nextTarget;

      if (prevTarget > 2 && nextTarget <= 2) {
        originArrivedAtRef.current = performance.now();
      }

      scheduleProximitySnap();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        liveRef.current.isUiBlocked ||
        liveRef.current.isReturning ||
        liveRef.current.isEntering
      ) {
        return;
      }
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;

      if (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        lastScrollDirRef.current = 1;
        if (treeFlipRef.current > 0.2 || targetZRef.current >= LAST_STATION_Z - 40) {
          startTreeFlip(1);
          return;
        }
        const curStation = Math.round(targetZRef.current / STATION_SPACING);
        const nextIdx = Math.min(PORTALS.length, curStation + 1);
        targetZRef.current = nextIdx * STATION_SPACING;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        lastScrollDirRef.current = -1;
        if (treeFlipRef.current > 0.1 || (treeFlipAnimRef.current.active && treeFlipAnimRef.current.to === 1)) {
          startTreeFlip(0);
          return;
        }
        if (targetZRef.current <= 4 && extendedZRef.current <= 18) {
          if (performance.now() - originArrivedAtRef.current > 360) {
            liveRef.current.onReturnToPortal();
          }
          return;
        }
        const curStation = Math.min(PORTALS.length, Math.round(targetZRef.current / STATION_SPACING));
        const prevIdx = Math.max(0, curStation - 1);
        targetZRef.current = prevIdx * STATION_SPACING;
        if (prevIdx === 0) originArrivedAtRef.current = performance.now();
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      const target = event.target as HTMLElement | null;
      touchInOverlay = Boolean(
        target?.closest('[role="dialog"]') ||
          target?.closest('.settings-popover') ||
          target?.closest('.floating-settings-root') ||
          target?.closest('.wl3d-scroll-rail') ||
          target?.closest('.wl3d-tree-minipage')
      );
      treeEntryPressure = 0;
      treeExitPressure = 0;
      if (event.touches[0]) lastTouchY = event.touches[0].clientY;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (
        touchInOverlay ||
        liveRef.current.isUiBlocked ||
        liveRef.current.isReturning ||
        liveRef.current.isEntering ||
        !event.touches[0]
      ) {
        return;
      }
      event.preventDefault();
      const curY = event.touches[0].clientY;
      const dy = lastTouchY - curY;
      lastTouchY = curY;
      if (dy > 0) lastScrollDirRef.current = 1;
      else if (dy < 0) lastScrollDirRef.current = -1;

      const flipVal = treeFlipRef.current;
      const flipAnim = treeFlipAnimRef.current;

      if (flipVal > 0.12 || (flipAnim.active && flipAnim.to === 1)) {
        if (dy < 0) {
          treeExitPressure += Math.abs(dy);
          if (treeExitPressure >= 26 && !(flipAnim.active && flipAnim.to === 0)) {
            treeExitPressure = 0;
            startTreeFlip(0);
          }
        }
        return;
      }

      if (
        dy > 0 &&
        targetZRef.current >= LAST_STATION_Z - 36 &&
        extendedZRef.current >= LAST_STATION_Z - 64
      ) {
        treeEntryPressure += dy;
        if (treeEntryPressure >= 28) {
          treeEntryPressure = 0;
          startTreeFlip(1);
        }
        return;
      }

      if (dy < 0 && targetZRef.current <= 2 && extendedZRef.current <= 18) {
        if (performance.now() - originArrivedAtRef.current > 400) {
          originUpPressure += Math.abs(dy);
          if (originUpPressure > 38) {
            originUpPressure = 0;
            liveRef.current.onReturnToPortal();
          }
        }
        return;
      }

      originUpPressure = 0;
      const nextTarget = Math.max(0, Math.min(LAST_STATION_Z, targetZRef.current + dy * 2.35));
      if (targetZRef.current > 2 && nextTarget <= 2) {
        originArrivedAtRef.current = performance.now();
      }
      targetZRef.current = nextTarget;
    };

    const onTouchEnd = () => {
      if (!touchInOverlay) {
        scheduleProximitySnap();
      }
      touchInOverlay = false;
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      if (snapTimerRef.current) window.clearTimeout(snapTimerRef.current);
    };
  }, []);

  // Main 60fps 3D Render & Continuous Presence Physics Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sprites = {
      cyan: createGlowSprite('#ffffff', '#67e8ff', false),
      gold: createGlowSprite('#fffdf2', '#f5cc84', false),
      violet: createGlowSprite('#ffffff', '#b388ff', false),
      white: createGlowSprite('#ffffff', '#ccefff', false),
      bokehCyan: createGlowSprite('#ffffff', '#67e8ff', true),
      bokehGold: createGlowSprite('#fffdf2', '#f5cc84', true),
      bokehViolet: createGlowSprite('#ffffff', '#b388ff', true),
    };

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
    };

    resize();
    window.addEventListener('resize', resize);

    const tunnelStars: TunnelStar[] = Array.from({ length: 165 }, (_, idx) => ({
      angle: Math.random() * Math.PI * 2,
      radius: 120 + Math.pow(Math.random(), 0.72) * 1150,
      z: 40 + Math.random() * 2360,
      speed: 0.65 + Math.random() * 1.15,
      size: 0.65 + Math.random() * 1.45,
      hue:
        idx % 7 === 0
          ? 'copper'
          : idx % 4 === 0
            ? 'violet'
            : idx % 3 === 0
              ? 'cyan'
              : 'white',
    }));

    const stardust: StardustParticle[] = Array.from({ length: 72 }, (_, idx) => {
      const roll = idx % 10;
      const tier: StardustParticle['tier'] =
        roll < 6 ? 'micro' : roll < 9 ? 'streak' : 'bokeh';
      const hue: StardustParticle['hue'] =
        idx % 5 === 0 ? 'gold' : idx % 4 === 0 ? 'violet' : idx % 2 === 0 ? 'cyan' : 'white';
      return {
        t: Math.random(),
        speed:
          tier === 'streak'
            ? 0.0034 + Math.random() * 0.0045
            : tier === 'bokeh'
              ? 0.001 + Math.random() * 0.0018
              : 0.0018 + Math.random() * 0.0032,
        radialOffset:
          tier === 'bokeh'
            ? 24 + Math.random() * 58
            : tier === 'streak'
              ? 4 + Math.random() * 18
              : 6 + Math.random() * 34,
        phase: Math.random() * Math.PI * 2,
        size:
          tier === 'bokeh'
            ? 14 + Math.random() * 16
            : tier === 'streak'
              ? 4.5 + Math.random() * 4.5
              : 3.5 + Math.random() * 4.8,
        tier,
        hue,
        twinkleSpeed: 1.8 + Math.random() * 3.4,
      };
    });

    let rafId = 0;
    let time = 0;
    let uiSyncTick = 0;
    let lastBeaconsSig = '';
    let lastOriginSig = '';
    let lastTreeStarsSig = '';
    const pacer = new AdaptiveFramePacer(performance.now());

    const project = (wx: number, wy: number, wz: number): ProjectedPt | null => {
      const cam = camPosRef.current;
      const dz = wz - cam.z;
      if (dz <= 24) return null;
      const xCompression = width < 820 ? Math.max(0.28, Math.min(1, (width - 36) / 1020)) : 1;
      const yCenterRatio = width <= 680 ? 0.6 : 0.53;
      const scale = dynamicFovRef.current / dz;
      const rx = (wx - cam.x) * scale * xCompression;
      const ry = (wy - cam.y) * scale;
      const roll = camRollRef.current;
      const cosR = Math.cos(roll);
      const sinR = Math.sin(roll);
      return {
        x: width * 0.5 + (rx * cosR - ry * sinR),
        y: height * yCenterRatio + (rx * sinR + ry * cosR),
        scale: scale * (0.76 + 0.24 * xCompression),
        dz,
      };
    };

    const renderFrame = (now: number) => {
      rafId = window.requestAnimationFrame(renderFrame);

      const {
        isCharged: charged,
        isSurging: surging,
        isEntering: entering,
        isReturning: returning,
      } = liveRef.current;

      const desiredZ = returning ? 0 : targetZRef.current;
      const diffZ = desiredZ - extendedZRef.current;
      const hasActiveRipple =
        Boolean(waterRippleRef.current) && (waterRippleRef.current?.progress ?? 1) < 0.995;
      const isTreeFlipping =
        treeFlipAnimRef.current.active ||
        (treeFlipRef.current > 0.001 && treeFlipRef.current < 0.999);
      const isSceneActive =
        Math.abs(diffZ) > 0.8 ||
        entering ||
        returning ||
        surging ||
        isTreeFlipping ||
        hasActiveRipple ||
        fieldShiftWaveRef.current > 0.01 ||
        shockwavesRef.current.length > 0;

      const { shouldDraw, dtScale } = pacer.step(now, isSceneActive);
      if (!shouldDraw) return;

      const enterP = enterProgressRef.current;
      const retP = returnProgressRef.current;
      const enterBell = entering ? Math.sin(enterP * Math.PI) : 0;
      const retBell = returning ? Math.sin(retP * Math.PI) : 0;
      time += (charged ? (surging || returning ? 0.042 : 0.017) : 0.002) * dtScale;

      // Advance dedicated cinematic 1.45s quintic S-curve Worldline Tree Flip (zero wheel-step stutter!)
      const flipAnim = treeFlipAnimRef.current;
      if (returning) {
        flipAnim.active = false;
        treeFlipRef.current = 0;
      } else if (isScrubbingRef.current) {
        flipAnim.active = false;
        const scrubRatio = Math.max(0, Math.min(1, (targetZRef.current - LAST_STATION_Z) / TREE_FLIP_SPAN));
        treeFlipRef.current += (scrubRatio - treeFlipRef.current) * dampLerp(0.16, dtScale);
      } else if (flipAnim.active) {
        const rawT = Math.max(0, Math.min(1, (now - flipAnim.startTime) / flipAnim.duration));
        // Quintic smootherstep S-curve: silky anticipation -> soaring mid-flip -> feather-soft settle
        const easeT = rawT * rawT * rawT * (rawT * (rawT * 6 - 15) + 10);
        treeFlipRef.current = flipAnim.from + (flipAnim.to - flipAnim.from) * easeT;
        if (rawT >= 1) {
          treeFlipRef.current = flipAnim.to;
          flipAnim.active = false;
        }
      }

      const prevExtZ = extendedZRef.current;
      const lerpRate = charged ? (surging || returning ? 0.12 : 0.078) : 0.22;

      if (treeFlipRef.current > 0.001 || flipAnim.active) {
        extendedZRef.current = LAST_STATION_Z + treeFlipRef.current * TREE_FLIP_SPAN;
      } else if (Math.abs(diffZ) < 0.8) {
        extendedZRef.current = desiredZ;
      } else {
        extendedZRef.current += diffZ * dampLerp(lerpRate, dtScale);
      }

      const extZ = extendedZRef.current;
      const signedVel = (extZ - prevExtZ) / Math.max(0.5, dtScale);
      const instVelocity = Math.abs(signedVel);
      const treeMorph = returning ? 0 : Math.max(0, Math.min(1, treeFlipRef.current));
      const treeFlipBell = Math.sin(treeMorph * Math.PI);
      const warpFactor = Math.min(
        1,
        (treeMorph > 0.01 ? 0 : instVelocity / 30) + retP * 0.9 + treeFlipBell * 0.34
      );
      // Smoothly dissolve tunnel spine across the opening camera pull-back (0..0.44) so there is zero double-spine clash
      const tunnelKeep = Math.pow(Math.max(0, 1 - treeMorph / 0.44), 1.8);

      const treeActiveNow = treeMorph >= 0.86 && !returning;
      if (treeActiveNow !== isTreeViewRef.current) {
        isTreeViewRef.current = treeActiveNow;
        setIsTreeViewActive(treeActiveNow);
        if (!treeActiveNow) {
          if (miniPageCloseTimerRef.current) {
            window.clearTimeout(miniPageCloseTimerRef.current);
            miniPageCloseTimerRef.current = null;
          }
          hoveredTreeStationRef.current = null;
          hoverLockedByTapRef.current = false;
          setHoveredTreeStation(null);
          setHoveredTreeStarPos(null);
        }
      }

      // Detect Major Worldline Attractor Field Breach (origin <-> alpha <-> beta <-> gamma)
      const currentField = getFieldByZ(Math.min(LAST_STATION_Z, extZ));
      if (!returning && currentField !== lastFieldRef.current) {
        lastFieldRef.current = currentField;
        if (charged) {
          fieldShiftWaveRef.current = 1.0;
          fieldShiftColorRef.current =
            currentField === 'beta'
              ? '#b388ff'
              : currentField === 'gamma'
                ? '#f5cc84'
                : '#ff9632';
          setFieldShiftPulse(true);
          if (fieldShiftTimerRef.current) window.clearTimeout(fieldShiftTimerRef.current);
          fieldShiftTimerRef.current = window.setTimeout(() => setFieldShiftPulse(false), 620);
        }
      }
      if (fieldShiftWaveRef.current > 0.004) {
        fieldShiftWaveRef.current *= Math.pow(0.935, dtScale);
      } else {
        fieldShiftWaveRef.current = 0;
      }
      const shiftWave = fieldShiftWaveRef.current;

      smoothVelRef.current += (signedVel - smoothVelRef.current) * dampLerp(0.14, dtScale);
      const spineZ = Math.min(LAST_STATION_Z, extZ);
      const curveTurn = getSpinePoint(spineZ + 24).x - getSpinePoint(spineZ - 24).x;
      const desiredRoll = charged
        ? Math.max(-0.052, Math.min(0.052, smoothVelRef.current * curveTurn * 0.00022)) *
          (1 - treeMorph)
        : 0;
      camRollRef.current += (desiredRoll - camRollRef.current) * dampLerp(0.1, dtScale);

      const desiredFov =
        BASE_FOV +
        warpFactor * 92 +
        retBell * 96 +
        enterBell * 72 +
        treeFlipBell * 90 +
        shiftWave * 58;
      dynamicFovRef.current += (desiredFov - dynamicFovRef.current) * dampLerp(0.1, dtScale);

      // Compute continuous station proximity presence (drives optical star-point unfold & backdrop fade!)
      const continuousIdx = Math.min(PORTALS.length, extZ / STATION_SPACING);
      const closestStation = Math.max(1, Math.min(PORTALS.length, Math.round(continuousIdx)));
      const stationSignedDelta = extZ - closestStation * STATION_SPACING;
      const absStationDist = Math.abs(stationSignedDelta);
      const treeCardFade = Math.max(0, 1 - treeMorph * 4.5);
      const rawProx =
        returning || treeCardFade <= 0.01
          ? 0
          : Math.min(
              1,
              Math.max(0, (CARD_REVEAL_RADIUS - absStationDist) / (CARD_REVEAL_RADIUS - 20))
            ) * treeCardFade;
      // Cubic smoothstep for silky unfolding straight out of the glowing 3D star-point
      const cardPresence = rawProx * rawProx * (3 - 2 * rawProx);

      const nextDisplayStation = cardPresence > 0.015 ? closestStation : null;
      if (nextDisplayStation !== lastDisplayedStationRef.current) {
        lastDisplayedStationRef.current = nextDisplayStation;
        setDisplayedStation(nextDisplayStation);
      }

      // Reset water-drop ripple once cleanly departed from a station so returning drops a fresh ripple
      if (
        waterRippleRef.current &&
        (returning ||
          treeMorph > 0.08 ||
          (waterRippleRef.current.stationNum === closestStation && absStationDist > 128) ||
          (waterRippleRef.current.stationNum !== closestStation && absStationDist < 92))
      ) {
        waterRippleRef.current = null;
      }

      // Sync Lusion minimal right-edge vertical pill scrollbar thumb continuously
      if (scrollThumbRef.current) {
        const ratio = Math.max(0, Math.min(1, extZ / MAX_WORLD_Z));
        scrollThumbRef.current.style.setProperty('--scroll-ratio', ratio.toFixed(4));
      }

      // Camera glides behind wavefront — smoothly pulls back and lowers to tilt skyward on Tree Flip!
      const lookPoint = getSpinePoint(spineZ);
      const enterPullback = entering ? (1 - enterP) * 165 : 0;
      const desiredCamX = lookPoint.x * 0.6 + pointerRef.current.x * 42 * (1 - retP);
      const desiredCamY =
        lookPoint.y * 0.4 - 22 + pointerRef.current.y * 24 * (1 - retP) + treeMorph * 95;
      const desiredCamZ =
        spineZ - CAMERA_OFFSET_Z * (1 - retP * 0.68) - enterPullback - treeMorph * 620;

      const camXYRate = dampLerp(0.075, dtScale);
      const camZRate = dampLerp(returning ? 0.095 : 0.088, dtScale);
      camPosRef.current.x += (desiredCamX - camPosRef.current.x) * camXYRate;
      camPosRef.current.y += (desiredCamY - camPosRef.current.y) * camXYRate;
      camPosRef.current.z += (desiredCamZ - camPosRef.current.z) * camZRate;

      // Compute exact 3D star-point unfold & full-page Water-Drop Ripple AFTER camera update (zero 1-frame lag!)
      let activeCardAnchor: {
        nodeX: number;
        nodeY: number;
        cardCenterX: number;
        cardBottomY: number;
        accent: string;
        presence: number;
      } | null = null;

      let activeRippleX = width * 0.5;
      let activeRippleY = height * 0.5;
      let activeRippleR = 0;
      let activeRippleReady = false;
      let activeRippleComplete = false;

      if (cardPresence > 0.015) {
        const st = getStationWorldPos(closestStation);
        const liveNodePt = project(st.x, st.y, st.z);

        // Rock-solid parallax-free rested position directly above this station's star-point
        const isMobile = width <= 680;
        const xCompression = width < 820 ? Math.max(0.28, Math.min(1, (width - 36) / 1020)) : 1;
        const yCenterRatio = isMobile ? 0.6 : 0.53;
        const restSpine = getSpinePoint(st.z);
        const restScale = BASE_FOV / CAMERA_OFFSET_Z;
        const anchorX = width * 0.5 + (st.x - restSpine.x * 0.6) * restScale * xCompression;
        const anchorY = height * yCenterRatio + (st.y - (restSpine.y * 0.4 - 22)) * restScale;

        const cardW = isMobile ? Math.min(350, width - 48) : Math.min(436, width - 40);
        const cardH = cardWrapRef.current?.offsetHeight || (isMobile ? 196 : 224);
        const restX = isMobile
          ? (width - 10) * 0.5
          : Math.max(cardW * 0.5 + 28, Math.min(width - cardW * 0.5 - 48, anchorX));
        const topSafe = isMobile ? 68 : 26;
        const bottomSafe = isMobile ? 168 : 156;
        const restY = Math.max(
          cardH * 0.5 + topSafe,
          Math.min(height - bottomSafe - cardH * 0.5, anchorY - (isMobile ? 172 : 142))
        );

        const originX = liveNodePt ? liveNodePt.x : restX;
        const originY = liveNodePt ? liveNodePt.y : restY + 110;

        // Trigger full-page Water-Drop Ripple directly at the glowing star-point upon arriving at station!
        const shouldDropRipple =
          !returning &&
          absStationDist <= 88 &&
          (instVelocity < 18 || absStationDist <= 42) &&
          waterRippleRef.current?.stationNum !== closestStation;

        if (shouldDropRipple) {
          const maxCornerR =
            Math.hypot(Math.max(originX, width - originX), Math.max(originY, height - originY)) +
            160;
          waterRippleRef.current = {
            stationNum: closestStation,
            progress: charged ? 0.001 : 1,
            color: PORTALS[closestStation - 1].accent,
            originX,
            originY,
            maxR: maxCornerR,
          };
          lastShockStationRef.current = closestStation;
        }

        const ripple = waterRippleRef.current;
        if (ripple && ripple.stationNum === closestStation) {
          if (liveNodePt) {
            ripple.originX = liveNodePt.x;
            ripple.originY = liveNodePt.y;
          }
          ripple.maxR =
            Math.hypot(
              Math.max(ripple.originX, width - ripple.originX),
              Math.max(ripple.originY, height - ripple.originY)
            ) + 160;

          if (ripple.progress < 1) {
            ripple.progress = Math.min(1, ripple.progress + (charged ? 0.0138 * dtScale : 1));
          }

          const easeWave = 1 - Math.pow(1 - ripple.progress, 2.45);
          const primaryR = easeWave * ripple.maxR;
          activeRippleX = ripple.originX;
          activeRippleY = ripple.originY;
          activeRippleR = primaryR;
          activeRippleReady = true;
          activeRippleComplete = ripple.progress >= 0.995;
        }

        // 2-stage optical aperture unfold directly from the exact glowing star-point pixel!
        const posEase = 1 - Math.pow(1 - cardPresence, 2.75);
        const cx = originX + (restX - originX) * posEase;
        const cy = originY + (restY - originY) * posEase;

        const pX = Math.min(1, cardPresence * 1.48);
        const scaleX = 0.025 + 0.975 * (1 - Math.pow(1 - pX, 3));
        const pY = Math.max(0, Math.min(1, (cardPresence - 0.14) / 0.86));
        const scaleY = 0.02 + 0.98 * (1 - Math.pow(1 - pY, 2.55));

        const cardOpacity = Math.min(1, Math.pow(cardPresence, 0.52) * 1.14);
        const unfoldGlow = Math.sin(Math.min(1, cardPresence * 1.16) * Math.PI) * 0.96;

        if (cardWrapRef.current) {
          cardWrapRef.current.style.opacity = cardOpacity.toFixed(4);
          cardWrapRef.current.style.pointerEvents = cardPresence > 0.65 ? 'auto' : 'none';
          cardWrapRef.current.style.setProperty('--card-x', `${cx.toFixed(2)}px`);
          cardWrapRef.current.style.setProperty('--card-y', `${cy.toFixed(2)}px`);
          cardWrapRef.current.style.setProperty('--card-sx', scaleX.toFixed(4));
          cardWrapRef.current.style.setProperty('--card-sy', scaleY.toFixed(4));
          cardWrapRef.current.style.setProperty('--unfold-glow', unfoldGlow.toFixed(4));
        }

        if (liveNodePt) {
          activeCardAnchor = {
            nodeX: liveNodePt.x,
            nodeY: liveNodePt.y,
            cardCenterX: cx,
            cardBottomY: cy + cardH * 0.5 * scaleY,
            accent: PORTALS[closestStation - 1].accent,
            presence: cardPresence,
          };
        }
      }

      // Sync GPU-native clip-path water-ripple snapshot reveal at 60fps (zero per-frame blur or mask-raster stalls!)
      if (backdropLayerRef.current) {
        const bx = (-pointerRef.current.x * 12).toFixed(2);
        const by = (-pointerRef.current.y * 9 - smoothVelRef.current * 0.22).toFixed(2);
        const rippleObj = waterRippleRef.current;
        const rippleProgress = activeRippleReady && rippleObj ? rippleObj.progress : 0;

        const revealOpacity = activeRippleReady
          ? Math.min(1, rippleProgress * 4.5 + 0.18) * cardPresence * 0.68
          : 0;
        const bgScale = 1.07 - Math.min(1, rippleProgress * 1.15) * 0.04;
        const rippleOuter = activeRippleReady ? Math.max(0.5, activeRippleR) : 0;

        backdropLayerRef.current.style.setProperty('--bg-px', `${bx}px`);
        backdropLayerRef.current.style.setProperty('--bg-py', `${by}px`);
        backdropLayerRef.current.style.setProperty('--bg-presence', revealOpacity.toFixed(4));
        backdropLayerRef.current.style.setProperty('--bg-scale', bgScale.toFixed(4));
        backdropLayerRef.current.style.setProperty('--ripple-x', `${activeRippleX.toFixed(1)}px`);
        backdropLayerRef.current.style.setProperty('--ripple-y', `${activeRippleY.toFixed(1)}px`);
        backdropLayerRef.current.style.setProperty('--ripple-outer', `${rippleOuter.toFixed(1)}px`);
        backdropLayerRef.current.style.setProperty(
          '--ripple-clip',
          activeRippleComplete
            ? 'none'
            : `circle(${rippleOuter.toFixed(1)}px at ${activeRippleX.toFixed(1)}px ${activeRippleY.toFixed(1)}px)`
        );
      }

      ctx.clearRect(0, 0, width, height);

      // ==================== 1. HYPERSPACE SHUTTLE TUNNEL STREAKS & SKYWARD ZENITH FLIP ====================
      const vanishSpine = getSpinePoint(spineZ + 2200);
      const vp = project(vanishSpine.x, vanishSpine.y - 40, spineZ + 2200);
      const baseVx = vp ? vp.x : width * 0.5;
      const baseVy = vp ? vp.y : height * 0.44;
      // As the camera flips upward into仰视 Worldline Tree view, the vanishing zenith sweeps high overhead!
      const vx = baseVx + (width * 0.5 - baseVx) * treeMorph;
      const vy = baseVy + (height * 0.08 - baseVy) * treeMorph;

      const tunnelGlow = ctx.createRadialGradient(vx, vy, 8, vx, vy, Math.max(width, height) * 0.52);
      tunnelGlow.addColorStop(
        0,
        warpFactor > 0.15
          ? `rgba(103, 232, 255, ${0.14 + warpFactor * 0.2})`
          : `rgba(103, 232, 255, ${0.06 + treeMorph * 0.04})`
      );
      tunnelGlow.addColorStop(0.45, `rgba(139, 92, 246, ${0.05 + warpFactor * 0.08 + treeMorph * 0.04})`);
      tunnelGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = tunnelGlow;
      ctx.fillRect(0, 0, width, height);

      // Subtle warm-cyan root sanctuary glow + soft celestial crown canopy nebula behind the Worldline Tree
      if (treeMorph > 0.05) {
        const rootAuraY = height * (width <= 680 ? 0.8 : 0.82);
        const rootAura = ctx.createRadialGradient(
          width * 0.5,
          rootAuraY,
          8,
          width * 0.5,
          rootAuraY,
          Math.max(width, height) * 0.42
        );
        rootAura.addColorStop(0, `rgba(103, 232, 255, ${0.13 * treeMorph})`);
        rootAura.addColorStop(0.38, `rgba(245, 204, 132, ${0.075 * treeMorph})`);
        rootAura.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = rootAura;
        ctx.fillRect(0, 0, width, height);

        // Ethereal celestial tree-canopy bloom framing the upper boughs
        const canopyY = height * 0.32;
        const canopyR = Math.min(width * 0.48, height * 0.46);
        const canopyGlow = ctx.createRadialGradient(
          width * 0.5,
          canopyY,
          12,
          width * 0.5,
          canopyY,
          canopyR
        );
        canopyGlow.addColorStop(0, `rgba(164, 132, 255, ${0.095 * treeMorph})`);
        canopyGlow.addColorStop(0.48, `rgba(103, 232, 255, ${0.055 * treeMorph})`);
        canopyGlow.addColorStop(0.82, `rgba(245, 204, 132, ${0.025 * treeMorph})`);
        canopyGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = canopyGlow;
        ctx.fillRect(0, 0, width, height);
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const flowDir = returning ? -1 : signedVel < -2 ? -1 : 1;
      const starAdvance = charged
        ? (3.6 * (1 - treeMorph * 0.62) +
            (treeMorph > 0.01 ? 0 : instVelocity * 2.25) +
            retBell * 52 +
            enterBell * 44) *
          flowDir
        : 0;
      const streakStretch = charged
        ? (14 + (treeMorph > 0.01 ? 0 : instVelocity * 7.5) + retBell * 115 + enterBell * 96) *
          (1 - treeMorph * 0.82)
        : 0;

      // True 3D spherical camera pitch rotation during Tree Flip (tilting gaze 41° skyward sweeps stars naturally downward!)
      const skyPitch = treeMorph * 0.72;
      const cosSky = Math.cos(skyPitch);
      const sinSky = Math.sin(skyPitch);
      const skyFlipMotionStreak = treeFlipBell * (lastScrollDirRef.current > 0 ? 1 : -1) * 28;

      for (const st of tunnelStars) {
        st.z -= starAdvance * st.speed * dtScale;
        if (st.z < 36) {
          st.z = 2280 + Math.random() * 140;
          st.angle = Math.random() * Math.PI * 2;
        } else if (st.z > 2420) {
          st.z = 48 + Math.random() * 90;
          st.angle = Math.random() * Math.PI * 2;
        }

        const rawX = Math.cos(st.angle) * st.radius;
        const rawY = Math.sin(st.angle) * st.radius * 0.72;
        const rawZ = st.z;

        let sx: number;
        let sy: number;
        let tx: number;
        let ty: number;
        let scaleNow: number;

        if (skyPitch > 0.002) {
          // Rotate 3D star coordinates around camera X-axis by +skyPitch (tilting lens upward)
          const ry = rawY * cosSky + rawZ * sinSky;
          const rz = -rawY * sinSky + rawZ * cosSky;
          if (rz <= 42) continue;
          scaleNow = dynamicFovRef.current / rz;
          sx = vx + rawX * scaleNow;
          sy = vy + ry * scaleNow;
          tx = sx;
          ty = sy - skyFlipMotionStreak * Math.min(1.4, scaleNow * 1.15);
        } else {
          scaleNow = dynamicFovRef.current / rawZ;
          sx = vx + rawX * scaleNow;
          sy = vy + rawY * scaleNow;
          const zTail = Math.max(36, rawZ + streakStretch * st.speed * flowDir);
          const scaleTail = dynamicFovRef.current / zTail;
          tx = vx + rawX * scaleTail;
          ty = vy + rawY * scaleTail;
        }

        if (sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80) continue;

        const depthAlpha = Math.min(1, (2300 - st.z) / 1100) * Math.min(1, (st.z - 36) / 140);
        const alpha = depthAlpha * (0.45 + warpFactor * 0.48);

        const colorStr =
          st.hue === 'copper'
            ? `rgba(245, 204, 132, ${alpha})`
            : st.hue === 'violet'
              ? `rgba(179, 136, 255, ${alpha})`
              : st.hue === 'cyan'
                ? `rgba(103, 232, 255, ${alpha})`
                : `rgba(235, 248, 255, ${alpha * 0.85})`;

        if (streakStretch > 22 || Math.abs(skyFlipMotionStreak) > 5) {
          const trailGrad = ctx.createLinearGradient(tx, ty, sx, sy);
          trailGrad.addColorStop(0, 'rgba(103, 232, 255, 0)');
          trailGrad.addColorStop(1, colorStr);
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(sx, sy);
          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = Math.max(0.55, st.size * scaleNow * (0.55 + warpFactor * 0.8));
          ctx.lineCap = 'round';
          ctx.stroke();
        } else {
          const spImg =
            st.hue === 'copper'
              ? sprites.gold
              : st.hue === 'violet'
                ? sprites.violet
                : st.hue === 'cyan'
                  ? sprites.cyan
                  : sprites.white;
          const d = Math.max(2.6, st.size * scaleNow * 4.2);
          ctx.globalAlpha = alpha;
          ctx.drawImage(spImg, sx - d * 0.5, sy - d * 0.5, d, d);
        }
      }
      ctx.restore();

      // ==================== 2. ETHEREAL UNEXTENDED FUTURE TRAJECTORY ====================
      const futureStartZ = Math.max(0, spineZ + 6);
      const futureEndZ = Math.min(LAST_STATION_Z + STATION_SPACING * 2, spineZ + 2100);

      if (futureEndZ > futureStartZ + 12 && retP < 0.7 && tunnelKeep > 0.02) {
        const futurePts: ProjectedPt[] = [];
        for (let z = futureStartZ; z <= futureEndZ; z += 24) {
          const sp = getSpinePoint(z);
          const p = project(sp.x, sp.y, z);
          if (p) futurePts.push(p);
        }

        if (futurePts.length >= 2) {
          ctx.save();
          const fGrad = ctx.createLinearGradient(
            futurePts[0].x,
            futurePts[0].y,
            futurePts[futurePts.length - 1].x,
            futurePts[futurePts.length - 1].y
          );
          fGrad.addColorStop(0, `rgba(130, 195, 255, ${0.28 * (1 - retP) * tunnelKeep})`);
          fGrad.addColorStop(0.5, `rgba(130, 175, 235, ${0.12 * (1 - retP) * tunnelKeep})`);
          fGrad.addColorStop(1, 'rgba(130, 175, 235, 0)');
          traceSmoothSpline(ctx, futurePts);
          ctx.strokeStyle = fGrad;
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2.5, 11]);
          ctx.stroke();
          ctx.restore();
        }
      }

      // ==================== 3. WORLDLINE ORIGIN LIGHT POINT (Z = 0) ====================
      const originSpine = getSpinePoint(0);
      const originPt = project(originSpine.x, originSpine.y, 0);
      let nextOriginScreen: { x: number; y: number; visible: boolean } | null = null;

      if (originPt && originPt.dz < 1800 && tunnelKeep > 0.02) {
        const oFade =
          Math.min(1, (1800 - originPt.dz) / 800) *
          Math.min(1, (originPt.dz - 24) / 70) *
          tunnelKeep;
        const isAtOrigin = extZ <= SNAP_THRESHOLD;
        const breathe = (1 + 0.1 * Math.sin(time * 2.2)) * (1 + retP * 2.6);

        drawOpticalStarFlare(
          ctx,
          originPt.x,
          originPt.y,
          Math.max(7, (isAtOrigin ? 16 : 11) * originPt.scale),
          '#f5cc84',
          oFade * (isAtOrigin ? 0.94 : 0.68),
          breathe
        );
        drawOpticalStarFlare(
          ctx,
          originPt.x,
          originPt.y,
          Math.max(4.5, (isAtOrigin ? 10 : 6.5) * originPt.scale),
          '#67e8ff',
          oFade * 0.96,
          0.95 * breathe
        );

        nextOriginScreen = {
          x: originPt.x,
          y: originPt.y,
          visible: isAtOrigin && !returning && originPt.x > 40 && originPt.x < width - 40,
        };
      }

      // ==================== 4. SEAMLESS GAUSSIAN VOLUMETRIC 3D WORLDLINE ====================
      const visStartZ = Math.max(0, camPosRef.current.z + 32);
      const visEndZ = Math.max(visStartZ, spineZ);

      if (visEndZ > visStartZ + 6 && retP < 0.85 && tunnelKeep > 0.02) {
        const silkConfigs = [
          { ampX: 26, ampY: 15, freq: 0.0082, phase: 0, color: '#67e8ff', alpha: 0.34, width: 0.9 },
          { ampX: 32, ampY: 17, freq: 0.007, phase: 2.15, color: '#f5cc84', alpha: 0.28, width: 0.8 },
          { ampX: 20, ampY: 20, freq: 0.0095, phase: 4.2, color: '#b388ff', alpha: 0.3, width: 0.8 },
        ];

        for (const silk of silkConfigs) {
          const silkPts: Array<{ x: number; y: number }> = [];
          for (let z = visStartZ; z <= visEndZ; z += 14) {
            const sp = getSpinePoint(z);
            const tipPinch = Math.min(1, (visEndZ - z) / 145) * Math.min(1, z / 85);
            const theta = z * silk.freq - time * 1.35 + silk.phase;
            const p = project(
              sp.x + Math.cos(theta) * silk.ampX * tipPinch,
              sp.y + Math.sin(theta) * silk.ampY * tipPinch,
              z
            );
            if (p) silkPts.push({ x: p.x, y: p.y });
          }

          if (silkPts.length >= 2) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.shadowBlur = 0;
            const sGrad = ctx.createLinearGradient(
              silkPts[0].x,
              silkPts[0].y,
              silkPts[silkPts.length - 1].x,
              silkPts[silkPts.length - 1].y
            );
            const a = silk.alpha * (1 - retP) * tunnelKeep;
            sGrad.addColorStop(0, hexToRgba(silk.color, 0));
            sGrad.addColorStop(0.16, hexToRgba(silk.color, a));
            sGrad.addColorStop(0.84, hexToRgba(silk.color, a));
            sGrad.addColorStop(1, hexToRgba(silk.color, 0));
            traceSmoothSpline(ctx, silkPts);
            ctx.strokeStyle = sGrad;
            ctx.lineWidth = silk.width;
            ctx.stroke();
            ctx.restore();
          }
        }

        const spinePts: ProjectedPt[] = [];
        for (let z = visStartZ; z <= visEndZ; z += 12) {
          const sp = getSpinePoint(z);
          const p = project(sp.x, sp.y, z);
          if (p) spinePts.push(p);
        }
        const tipSp = getSpinePoint(visEndZ);
        const tipProj = project(tipSp.x, tipSp.y, visEndZ);
        if (tipProj) spinePts.push(tipProj);

        if (spinePts.length >= 2) {
          drawSeamlessEnergyBeam(ctx, spinePts, getBranchColorByZ(visEndZ), {
            baseAlpha: 0.96 * (1 - retP) * tunnelKeep,
            coreWidth: 1.55,
            glowScale: 1.05,
          });
        }

        // Stardust Particles
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const p of stardust) {
          if (charged) {
            p.t += p.speed * (1 + warpFactor * 2.5) * dtScale;
            if (p.t >= 1) {
              p.t = 0;
              p.phase = Math.random() * Math.PI * 2;
            }
          }

          const mz = visStartZ + p.t * (visEndZ - visStartZ);
          const sp = getSpinePoint(mz);
          const pinch = Math.min(1, (visEndZ - mz) / 110) * Math.min(1, mz / 80);
          const ang = mz * 0.011 + time * 1.45 + p.phase;
          const mp = project(
            sp.x + Math.cos(ang) * p.radialOffset * pinch,
            sp.y + Math.sin(ang) * p.radialOffset * 0.62 * pinch,
            mz
          );
          if (!mp) continue;

          const alpha =
            Math.sin(p.t * Math.PI) *
            (0.55 + 0.45 * Math.sin(time * p.twinkleSpeed + p.phase)) *
            (1 - retP) *
            tunnelKeep;
          if (alpha < 0.02) continue;

          if (p.tier === 'bokeh') {
            const spImg =
              p.hue === 'gold'
                ? sprites.bokehGold
                : p.hue === 'violet'
                  ? sprites.bokehViolet
                  : sprites.bokehCyan;
            const d = Math.max(8, p.size * mp.scale * 1.5);
            ctx.globalAlpha = alpha * 0.28;
            ctx.drawImage(spImg, mp.x - d * 0.5, mp.y - d * 0.5, d, d);
          } else if (p.tier === 'streak') {
            const tailZ = Math.max(visStartZ, mz - (28 + warpFactor * 52));
            const tsp = getSpinePoint(tailZ);
            const tPinch = Math.min(1, (visEndZ - tailZ) / 110) * Math.min(1, tailZ / 80);
            const tAng = tailZ * 0.011 + time * 1.45 + p.phase;
            const tp = project(
              tsp.x + Math.cos(tAng) * p.radialOffset * tPinch,
              tsp.y + Math.sin(tAng) * p.radialOffset * 0.62 * tPinch,
              tailZ
            );

            const hexColor =
              p.hue === 'gold' ? '#f5cc84' : p.hue === 'violet' ? '#b388ff' : '#67e8ff';

            if (tp) {
              const tGrad = ctx.createLinearGradient(tp.x, tp.y, mp.x, mp.y);
              tGrad.addColorStop(0, hexToRgba(hexColor, 0));
              tGrad.addColorStop(1, hexToRgba(hexColor, alpha * 0.72));
              ctx.globalAlpha = 1;
              ctx.beginPath();
              ctx.moveTo(tp.x, tp.y);
              ctx.lineTo(mp.x, mp.y);
              ctx.strokeStyle = tGrad;
              ctx.lineWidth = Math.max(0.55, 1.15 * mp.scale);
              ctx.lineCap = 'round';
              ctx.stroke();
            }

            const spImg =
              p.hue === 'gold' ? sprites.gold : p.hue === 'violet' ? sprites.violet : sprites.cyan;
            const d = Math.max(3.5, p.size * mp.scale * 1.25);
            ctx.globalAlpha = alpha * 0.88;
            ctx.drawImage(spImg, mp.x - d * 0.5, mp.y - d * 0.5, d, d);
          } else {
            const spImg =
              p.hue === 'gold'
                ? sprites.gold
                : p.hue === 'violet'
                  ? sprites.violet
                  : p.hue === 'cyan'
                    ? sprites.cyan
                    : sprites.white;
            const d = Math.max(2.8, p.size * mp.scale * 1.15);
            ctx.globalAlpha = alpha * 0.82;
            ctx.drawImage(spImg, mp.x - d * 0.5, mp.y - d * 0.5, d, d);
          }
        }
        ctx.restore();

        if (extZ > 18 && tipProj) {
          drawOpticalStarFlare(
            ctx,
            tipProj.x,
            tipProj.y,
            Math.max(8, 16 * tipProj.scale),
            getBranchColorByZ(visEndZ),
            0.96 * (1 - retP) * tunnelKeep,
            1.1 + warpFactor * 0.42
          );
        }
      }

      // ==================== 5. SEAMLESS TANGENT-BLENDED 3D BRANCHES & NODES ====================
      const nextBeacons: ProjectedBeacon[] = [];

      if (tunnelKeep > 0.02) {
        for (let i = 0; i < PORTALS.length; i++) {
          const stationNum = i + 1;
          const portal = PORTALS[i];
          const st = getStationWorldPos(stationNum);
          const isReached = extZ >= st.z - 52;
          const distFromExt = Math.abs(extZ - st.z);
          const localHighlight = Math.max(0, 1 - distFromExt / CARD_REVEAL_RADIUS);

          const nodePt = project(st.x, st.y, st.z);
          if (!nodePt || nodePt.dz > 2350) continue;

          const depthFade =
            Math.min(1, (2350 - nodePt.dz) / 880) *
            Math.min(1, (nodePt.dz - 28) / 96) *
            (1 - retP) *
            tunnelKeep;

          const branchSpanZ = 240;
          const branchStartZ = Math.max(0, st.z - branchSpanZ);
          const branchPts: ProjectedPt[] = [];

          for (let step = 0; step <= 36; step++) {
            const f = step / 36;
            const ease = f * f * f * (f * (f * 6 - 15) + 10);
            const cz = branchStartZ + (st.z - branchStartZ) * f;
            const sp = getSpinePoint(cz);
            const cx = sp.x + (st.x - sp.x) * ease;
            const cy = sp.y + (st.y - sp.y) * ease;
            const cp = project(cx, cy, cz);
            if (cp) branchPts.push(cp);
          }

          if (branchPts.length >= 2) {
            if (isReached) {
              const bStrength = 0.28 + localHighlight * 0.68;
              drawSeamlessEnergyBeam(ctx, branchPts, portal.accent, {
                baseAlpha: bStrength * depthFade,
                coreWidth: 0.7 + localHighlight * 0.6,
                glowScale: 0.48 + localHighlight * 0.4,
                fadeStart: true,
                fadeEnd: false,
              });

              if (localHighlight > 0.35 && charged) {
                const pFrac = (time * 0.72) % 1;
                const pIdx = Math.floor(pFrac * (branchPts.length - 1));
                const sparkPt = branchPts[pIdx];
                if (sparkPt) {
                  drawOpticalStarFlare(
                    ctx,
                    sparkPt.x,
                    sparkPt.y,
                    5.2,
                    portal.accent,
                    Math.sin(pFrac * Math.PI) * localHighlight * 0.9 * tunnelKeep,
                    0.72
                  );
                }
              }
            } else {
              ctx.save();
              const uGrad = ctx.createLinearGradient(
                branchPts[0].x,
                branchPts[0].y,
                branchPts[branchPts.length - 1].x,
                branchPts[branchPts.length - 1].y
              );
              uGrad.addColorStop(0, 'rgba(148, 182, 232, 0)');
              uGrad.addColorStop(0.35, `rgba(148, 182, 232, ${0.18 * depthFade})`);
              uGrad.addColorStop(1, `rgba(148, 182, 232, ${0.12 * depthFade})`);
              traceSmoothSpline(ctx, branchPts);
              ctx.strokeStyle = uGrad;
              ctx.lineWidth = 0.8;
              ctx.setLineDash([2.5, 9]);
              ctx.stroke();
              ctx.restore();
            }
          }

          drawOpticalStarFlare(
            ctx,
            nodePt.x,
            nodePt.y,
            Math.max(3.8, (4.6 + localHighlight * 6.8 + (isReached ? 1.8 : 0)) * nodePt.scale),
            isReached ? portal.accent : '#88b4eb',
            depthFade * (0.48 + localHighlight * 0.52),
            0.7 + localHighlight * 0.45
          );

          if (
            !isReached &&
            !returning &&
            nodePt.dz < 1850 &&
            nodePt.x > 42 &&
            nodePt.x < width - 42 &&
            nodePt.y > 46 &&
            nodePt.y < height - 120
          ) {
            nextBeacons.push({
              stationNum,
              portal,
              screenX: nodePt.x,
              screenY: nodePt.y,
              scale: Math.max(0.64, Math.min(1.04, nodePt.scale)),
              opacity: depthFade,
            });
          }
        }
      }

      // ==================== 5.5 UPWARD-LOOKING 3D WORLDLINE TREE & PROGRESSIVE AWAKENING PULSE ====================
      const nextTreeStars: ProjectedTreeStar[] = [];

      if (treeMorph > 0.04 && !returning) {
        // Silky entrance opacity + true 3D X-axis pitch flip around root pivot (-1.08 rad horizontal -> 0 rad soaring仰视!)
        const treeAlpha = Math.min(1, Math.pow(Math.max(0, (treeMorph - 0.04) / 0.28), 1.15));
        const pitchEase = Math.pow(1 - treeMorph, 1.45);
        const flipPitch = pitchEase * -1.08;
        const flipFovBoost = treeFlipBell * 82;
        const ptrX = pointerRef.current.x * treeMorph;
        const ptrY = pointerRef.current.y * treeMorph;

        // Progressive bottom-to-top organic growth curves driven smoothly by treeMorph
        const trunkGrowRaw = Math.max(0, Math.min(1, (treeMorph - 0.06) / 0.56));
        const trunkGrow = 1 - Math.pow(1 - trunkGrowRaw, 2.6);
        const rootGrowRaw = Math.max(0, Math.min(1, (treeMorph - 0.12) / 0.36));
        const rootGrow = 1 - Math.pow(1 - rootGrowRaw, 2.8);
        const steadyPulseBlend = Math.max(0, Math.min(1, (treeMorph - 0.58) / 0.36));

        const projTree = (pt: { x: number; y: number; z: number }) =>
          projectTreePoint(pt, width, height, ptrX, ptrY, flipFovBoost, flipPitch);

        // 4 staggered continuous ascending pulse waves rising from Root (h=0) -> Crown Apex (h=1)
        const pulseCount = 4;
        const activePulses: number[] = [];
        for (let k = 0; k < pulseCount; k++) {
          const pH = charged ? (time * 0.24 + k / pulseCount) % 1 : 0.35;
          activePulses.push(pH);
        }

        // 1) Splayed luminous roots & sweeping secondary canopy filigree boughs (unfurl progressively bottom-to-top!)
        for (const twig of TREE_AMBIENT_TWIGS) {
          const tGrow = twig.isRoot
            ? rootGrow
            : (() => {
                const start = 0.28 + twig.forkH * 0.44;
                const raw = Math.max(0, Math.min(1, (treeMorph - start) / 0.28));
                return 1 - Math.pow(1 - raw, 3);
              })();
          if (tGrow <= 0.03) continue;

          const tPts: ProjectedPt[] = [];
          const steps = 16;
          for (let s = 0; s <= steps; s++) {
            tPts.push(projTree(sampleAmbientTwigPoint(twig, (s / steps) * tGrow)));
          }
          if (tPts.length >= 2) {
            drawSeamlessEnergyBeam(ctx, tPts, twig.color, {
              baseAlpha: (twig.isRoot ? 0.54 : 0.39) * treeAlpha * Math.min(1, tGrow * 1.4),
              coreWidth: twig.isRoot ? 0.95 : 0.6,
              glowScale: twig.isRoot ? 0.65 : 0.42,
              fadeStart: false,
              fadeEnd: true,
            });
          }
        }

        // 2) Main soaring braided 3D trunk rising progressively from Root -> Crown (h: 0..trunkGrow)
        const trunkSamples = 64;
        const trunkPts: ProjectedPt[] = [];
        for (let s = 0; s <= trunkSamples; s++) {
          trunkPts.push(projTree(getTreeTrunkPoint(s / trunkSamples)));
        }
        const grownTrunkIdx = Math.max(1, Math.min(trunkSamples, Math.round(trunkGrow * trunkSamples)));

        // Braided lower-trunk root fibers tapering upward into the canopy
        const trunkRibs = [
          { offset: -11, phase: 0.4, color: '#67e8ff', alpha: 0.56 },
          { offset: 11, phase: 3.5, color: '#f5cc84', alpha: 0.48 },
        ];
        const maxRibH = Math.min(0.82, trunkGrow);
        if (maxRibH > 0.04) {
          for (const rib of trunkRibs) {
            const rPts: ProjectedPt[] = [];
            for (let s = 0; s <= 40; s++) {
              const h = (s / 40) * maxRibH;
              const tp = getTreeTrunkPoint(h);
              const taper = Math.pow(1 - h / 0.82, 1.45);
              const twist = Math.sin(h * Math.PI * 3.2 + rib.phase) * 0.35 + 1;
              rPts.push(
                projTree({
                  x: tp.x + rib.offset * taper * twist,
                  y: tp.y,
                  z: tp.z + Math.cos(h * Math.PI * 3.2 + rib.phase) * 6 * taper,
                })
              );
            }
            if (rPts.length >= 2) {
              drawSeamlessEnergyBeam(ctx, rPts, rib.color, {
                baseAlpha: rib.alpha * treeAlpha,
                coreWidth: 1.05,
                glowScale: 0.65,
                fadeStart: false,
                fadeEnd: true,
              });
            }
          }
        }

        const trunkBands: Array<{ start: number; end: number; color: string; coreW: number }> = [
          { start: 0, end: 26, color: '#67e8ff', coreW: 2.6 },
          { start: 24, end: 46, color: '#b388ff', coreW: 1.9 },
          { start: 44, end: trunkSamples, color: '#f5cc84', coreW: 1.35 },
        ];
        for (const band of trunkBands) {
          const endIdx = Math.min(band.end, grownTrunkIdx);
          if (endIdx <= band.start) continue;
          const slice = trunkPts.slice(band.start, endIdx + 1);
          if (slice.length >= 2) {
            drawSeamlessEnergyBeam(ctx, slice, band.color, {
              baseAlpha: 0.9 * treeAlpha,
              coreWidth: band.coreW,
              glowScale: 1.05,
              fadeStart: band.start > 0,
              fadeEnd: endIdx < trunkSamples,
            });
          }
        }

        // First Awakening Pulse riding right on the growing trunk crest during the flip!
        if (trunkGrow > 0.02 && trunkGrow < 0.995) {
          const tipPt = projTree(getTreeTrunkPoint(trunkGrow));
          const wakeColor = getTreeColorByHeight(trunkGrow);
          drawOpticalStarFlare(
            ctx,
            tipPt.x,
            tipPt.y,
            Math.max(10, 18 * tipPt.scale),
            wakeColor,
            0.98 * treeAlpha,
            1.35
          );
        }

        // Subtle helical aether silk filaments gently ascending around the luminous trunk
        if (trunkGrow > 0.12) {
          const treeSilks = [
            { phase: 0, amp: 22, color: '#67e8ff', alpha: 0.34 },
            { phase: Math.PI, amp: 20, color: '#f5cc84', alpha: 0.28 },
          ];
          for (const silk of treeSilks) {
            const sPts: Array<{ x: number; y: number }> = [];
            for (let s = 0; s <= 36; s++) {
              const h = (s / 36) * trunkGrow;
              const tp = getTreeTrunkPoint(h);
              const env = Math.sin(h * Math.PI) * (1 - h * 0.35);
              const ang = h * Math.PI * 5 - time * 1.45 + silk.phase;
              const proj = projTree({
                x: tp.x + Math.cos(ang) * silk.amp * env,
                y: tp.y,
                z: tp.z + Math.sin(ang) * silk.amp * 0.55 * env,
              });
              sPts.push({ x: proj.x, y: proj.y });
            }
            if (sPts.length >= 2) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const g = ctx.createLinearGradient(
                sPts[0].x,
                sPts[0].y,
                sPts[sPts.length - 1].x,
                sPts[sPts.length - 1].y
              );
              g.addColorStop(0, hexToRgba(silk.color, 0));
              g.addColorStop(0.25, hexToRgba(silk.color, silk.alpha * treeAlpha));
              g.addColorStop(0.75, hexToRgba(silk.color, silk.alpha * 0.8 * treeAlpha));
              g.addColorStop(1, hexToRgba(silk.color, 0));
              traceSmoothSpline(ctx, sPts);
              ctx.strokeStyle = g;
              ctx.lineWidth = 0.85;
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        // 3) Glowing Root Nexus Heart + Expanding Root Pulse Rings at base (h = 0)
        const rootPt = trunkPts[0];
        if (rootPt) {
          const rootPulseWave = (time * 0.96) % 1;
          const rootBreathe = 1 + 0.14 * Math.sin(time * 2.8) + treeFlipBell * 0.38;

          if (charged) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let rIdx = 0; rIdx < 2; rIdx++) {
              const rp = (rootPulseWave + rIdx * 0.5) % 1;
              const rr = (10 + Math.pow(rp, 0.72) * 58) * rootPt.scale;
              const ra = (1 - rp) * 0.48 * treeAlpha;
              ctx.beginPath();
              ctx.ellipse(rootPt.x, rootPt.y, rr, rr * 0.42, 0, 0, Math.PI * 2);
              ctx.strokeStyle = hexToRgba(rIdx === 0 ? '#67e8ff' : '#f5cc84', ra);
              ctx.lineWidth = 1.6 * (1 - rp * 0.5);
              ctx.stroke();
            }
            ctx.restore();
          }

          drawOpticalStarFlare(
            ctx,
            rootPt.x,
            rootPt.y,
            Math.max(11, 15 * rootPt.scale),
            '#f5cc84',
            0.94 * treeAlpha,
            1.15 * rootBreathe
          );
          drawOpticalStarFlare(
            ctx,
            rootPt.x,
            rootPt.y,
            Math.max(7, 9.5 * rootPt.scale),
            '#67e8ff',
            0.98 * treeAlpha,
            0.95 * rootBreathe
          );
        }

        // 4) Continuous Ascending Energy Pulses surging UP the main trunk from Root -> Crown!
        if (charged && steadyPulseBlend > 0.02) {
          for (const pH of activePulses) {
            if (pH > trunkGrow) continue;
            const tailStartH = Math.max(0, pH - 0.13);
            const idxStart = Math.max(0, Math.floor(tailStartH * trunkSamples));
            const idxEnd = Math.min(grownTrunkIdx, Math.ceil(pH * trunkSamples));
            const pulseSeg = trunkPts.slice(idxStart, idxEnd + 1);
            const pColor = getTreeColorByHeight(pH);
            const envAlpha = (Math.sin(Math.min(1, pH) * Math.PI) * 0.95 + 0.15) * steadyPulseBlend;

            if (pulseSeg.length >= 2) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const pGrad = ctx.createLinearGradient(
                pulseSeg[0].x,
                pulseSeg[0].y,
                pulseSeg[pulseSeg.length - 1].x,
                pulseSeg[pulseSeg.length - 1].y
              );
              pGrad.addColorStop(0, hexToRgba(pColor, 0));
              pGrad.addColorStop(0.65, hexToRgba(pColor, 0.52 * envAlpha * treeAlpha));
              pGrad.addColorStop(1, `rgba(255, 255, 255, ${0.95 * envAlpha * treeAlpha})`);

              traceSmoothSpline(ctx, pulseSeg);
              ctx.strokeStyle = hexToRgba(pColor, 0.24 * envAlpha * treeAlpha);
              ctx.lineWidth = 10;
              ctx.lineCap = 'round';
              ctx.stroke();

              ctx.strokeStyle = pGrad;
              ctx.lineWidth = 2.6;
              ctx.stroke();
              ctx.restore();
            }

            const headPt = projTree(getTreeTrunkPoint(pH));
            drawOpticalStarFlare(
              ctx,
              headPt.x,
              headPt.y,
              Math.max(6, 9.5 * headPt.scale),
              pColor,
              Math.min(1, envAlpha) * treeAlpha,
              1.08
            );
          }
        }

        // 5) 13 Curved Boughs Unfurling Organically Bottom-to-Top + Synchronized Pulses & Radiant Bright Stars!
        const activeHoverNum = hoveredTreeStationRef.current;
        for (const spec of TREE_STATION_SPECS) {
          const portal = PORTALS[spec.stationNum - 1];
          if (!portal) continue;

          // Staggered organic unfurl window aligned with the Awakening Pulse sweeping past spec.forkH!
          const bStart = 0.18 + spec.forkH * 0.48;
          const bGrowRaw = Math.max(0, Math.min(1, (treeMorph - bStart) / 0.28));
          const bGrow = 1 - Math.pow(1 - bGrowRaw, 3);
          if (bGrow <= 0.02) continue;

          const isHovered = activeHoverNum === spec.stationNum;

          const boughPts: ProjectedPt[] = [];
          const bSteps = 18;
          for (let s = 0; s <= bSteps; s++) {
            boughPts.push(projTree(sampleTreeBranchPoint(spec, (s / bSteps) * bGrow)));
          }
          const tipPt = boughPts[boughPts.length - 1];
          if (!tipPt) continue;

          // Compute synchronized ascending pulse arrival along this branch (once unfurled)
          let starPulseBoost = 0;
          const branchPulses: number[] = [];
          if (charged && steadyPulseBlend > 0.05 && bGrow >= 0.96) {
            for (const pH of activePulses) {
              const dt = pH - spec.forkH;
              if (dt > 0 && dt < 0.21) {
                const fRaw = dt / 0.21;
                const fEase = 1 - Math.pow(1 - fRaw, 2);
                branchPulses.push(fEase);
              }
              if (dt >= 0.16 && dt <= 0.34) {
                const bell = Math.sin(((dt - 0.16) / 0.18) * Math.PI);
                starPulseBoost = Math.max(starPulseBoost, bell * steadyPulseBlend);
              }
            }
          }

          // Curved branch beam
          drawSeamlessEnergyBeam(ctx, boughPts, portal.accent, {
            baseAlpha:
              (isHovered ? 0.94 : 0.46 + starPulseBoost * 0.34) *
              treeAlpha *
              Math.min(1, bGrow * 1.35),
            coreWidth: isHovered ? 1.5 : 0.9 + starPulseBoost * 0.35,
            glowScale: isHovered ? 1.0 : 0.62 + starPulseBoost * 0.25,
            fadeStart: true,
            fadeEnd: false,
          });

          // Tiny radiant spark leading the branch tip while it unfurls outward!
          if (bGrow < 0.94) {
            drawOpticalStarFlare(
              ctx,
              tipPt.x,
              tipPt.y,
              Math.max(4.5, 6.8 * tipPt.scale),
              portal.accent,
              0.92 * treeAlpha,
              0.92
            );
          }

          // Traveling branch pulse sparks shooting outward from trunk fork -> bright star!
          for (const bf of branchPulses) {
            const segStart = Math.max(0, Math.floor((bf - 0.26) * bSteps));
            const segEnd = Math.min(bSteps, Math.ceil(bf * bSteps));
            const bSeg = boughPts.slice(segStart, segEnd + 1);
            if (bSeg.length >= 2) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const bg = ctx.createLinearGradient(
                bSeg[0].x,
                bSeg[0].y,
                bSeg[bSeg.length - 1].x,
                bSeg[bSeg.length - 1].y
              );
              bg.addColorStop(0, hexToRgba(portal.accent, 0));
              bg.addColorStop(1, `rgba(255, 255, 255, ${0.9 * treeAlpha * steadyPulseBlend})`);
              traceSmoothSpline(ctx, bSeg);
              ctx.strokeStyle = bg;
              ctx.lineWidth = 2.0;
              ctx.stroke();
              ctx.restore();
            }
            const sparkPos = projTree(sampleTreeBranchPoint(spec, bf));
            drawOpticalStarFlare(
              ctx,
              sparkPos.x,
              sparkPos.y,
              Math.max(4, 5.8 * sparkPos.scale),
              portal.accent,
              0.92 * treeAlpha * steadyPulseBlend,
              0.82
            );
          }

          // Smooth star blossom as each bough completes its unfurl
          const starBloom = Math.max(0, Math.min(1, (bGrow - 0.72) / 0.28));
          const birthGlint = starBloom > 0 && starBloom < 1 ? Math.sin(starBloom * Math.PI) * 0.55 : 0;

          if (starBloom > 0.02) {
            const starPt = tipPt;

            // Hovered star: delicate rotating Kaladesh target halo + optical hairline tether to Mini-Page card
            if (isHovered && treeActiveNow) {
              const ringR = Math.max(15, 21 * starPt.scale);
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              ctx.strokeStyle = hexToRgba(portal.accent, 0.72 * treeAlpha);
              ctx.lineWidth = 1.15;
              ctx.beginPath();
              ctx.arc(starPt.x, starPt.y, ringR, time * 1.1, time * 1.1 + Math.PI * 1.35);
              ctx.stroke();

              ctx.strokeStyle = hexToRgba('#f5cc84', 0.56 * treeAlpha);
              ctx.lineWidth = 0.85;
              ctx.beginPath();
              ctx.arc(starPt.x, starPt.y, ringR * 1.32, -time * 0.75, -time * 0.75 + Math.PI * 1.15);
              ctx.stroke();

              const layout = getTreeMiniPageLayout(starPt.x, starPt.y, width, height);
              const tGrad = ctx.createLinearGradient(starPt.x, starPt.y, layout.edgeX, layout.edgeY);
              tGrad.addColorStop(0, hexToRgba(portal.accent, 0.92 * treeAlpha));
              tGrad.addColorStop(0.5, `rgba(255, 255, 255, ${0.72 * treeAlpha})`);
              tGrad.addColorStop(1, hexToRgba(portal.accent, 0.25 * treeAlpha));
              ctx.beginPath();
              ctx.moveTo(starPt.x, starPt.y);
              ctx.lineTo(layout.edgeX, layout.edgeY);
              ctx.strokeStyle = hexToRgba(portal.accent, 0.26 * treeAlpha);
              ctx.lineWidth = 4.2;
              ctx.stroke();
              ctx.strokeStyle = tGrad;
              ctx.lineWidth = 1.25;
              ctx.stroke();
              ctx.restore();
            }

            // Radiant Station Bright Star
            const twinkle =
              0.88 + 0.12 * Math.sin(time * (2.2 + (spec.stationNum % 4) * 0.45) + spec.stationNum);
            const starSize =
              Math.max(
                4.5,
                (8.2 + starPulseBoost * 5.2 + birthGlint * 5.5 + (isHovered ? 6.2 : 0)) *
                  starPt.scale *
                  (0.45 + 0.55 * starBloom)
              ) * twinkle;

            drawOpticalStarFlare(
              ctx,
              starPt.x,
              starPt.y,
              starSize,
              portal.accent,
              Math.min(1, (0.76 + starPulseBoost * 0.24 + (isHovered ? 0.24 : 0)) * treeAlpha * starBloom),
              0.95 + starPulseBoost * 0.42 + birthGlint + (isHovered ? 0.48 : 0)
            );

            nextTreeStars.push({
              stationNum: spec.stationNum,
              portal,
              x: starPt.x,
              y: starPt.y,
              scale: starPt.scale,
            });
          }
        }

        // Save live star screen coordinates for mouse-proximity hover detection
        treeStarsRef.current = nextTreeStars;

        // Mouse proximity detection ("如果鼠标靠近就跳一个小页面出来")
        if (treeActiveNow && pointerPxRef.current.active && !hoverLockedByTapRef.current) {
          const mx = pointerPxRef.current.x;
          const my = pointerPxRef.current.y;
          let closestNum: number | null = null;
          let closestDist = TREE_STAR_HOVER_RADIUS;
          let closestStar: ProjectedTreeStar | null = null;

          for (const st of nextTreeStars) {
            const d = Math.hypot(mx - st.x, my - st.y);
            if (d <= closestDist) {
              closestDist = d;
              closestNum = st.stationNum;
              closestStar = st;
            }
          }

          if (closestNum !== null && closestStar) {
            if (miniPageCloseTimerRef.current) {
              window.clearTimeout(miniPageCloseTimerRef.current);
              miniPageCloseTimerRef.current = null;
            }
            if (hoveredTreeStationRef.current !== closestNum) {
              hoveredTreeStationRef.current = closestNum;
              setHoveredTreeStation(closestNum);
              setHoveredTreeStarPos({ x: closestStar.x, y: closestStar.y });
            }
          } else if (
            hoveredTreeStationRef.current !== null &&
            !isPointerOverMiniPageRef.current &&
            !miniPageCloseTimerRef.current
          ) {
            // Smooth 220ms hover-bridge so gliding cursor from bright star into Mini-Page card never flickers
            miniPageCloseTimerRef.current = window.setTimeout(() => {
              miniPageCloseTimerRef.current = null;
              if (!isPointerOverMiniPageRef.current && !hoverLockedByTapRef.current) {
                hoveredTreeStationRef.current = null;
                setHoveredTreeStation(null);
                setHoveredTreeStarPos(null);
              }
            }, 220);
          }
        }
      } else {
        treeStarsRef.current = [];
      }

      // ==================== 6. ARRIVAL SHOCKWAVE RIPPLES ====================
      for (let i = shockwavesRef.current.length - 1; i >= 0; i--) {
        const sw = shockwavesRef.current[i];
        sw.progress += 0.028 * dtScale;
        if (sw.progress >= 1) {
          shockwavesRef.current.splice(i, 1);
          continue;
        }
        const p = project(sw.x, sw.y, sw.z);
        if (!p) continue;

        const r = (12 + Math.pow(sw.progress, 0.7) * 124) * p.scale;
        const alpha = (1 - sw.progress) * 0.68;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const ringGrad = ctx.createRadialGradient(p.x, p.y, Math.max(1, r * 0.7), p.x, p.y, r);
        ringGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        ringGrad.addColorStop(0.84, sw.color);
        ringGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalAlpha = alpha;
        ctx.fillStyle = ringGrad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // ==================== 6.2 FULL-PAGE LIQUID WATER-DROP RIPPLE FROM STAR-POINT (ZERO-SHADOWBLUR 60FPS) ====================
      const activeRipple = waterRippleRef.current;
      if (activeRipple && activeRipple.progress > 0 && activeRipple.progress < 0.995 && !returning && charged) {
        const { originX: rx, originY: ry, maxR, progress: rp, color } = activeRipple;
        const ease1 = 1 - Math.pow(1 - rp, 2.45);
        const r1 = ease1 * maxR;
        const fade1 = Math.pow(1 - rp, 0.82);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.shadowBlur = 0;

        // 1) Initial droplet impact crown right at the glowing star-point
        if (rp < 0.28) {
          const ct = rp / 0.28;
          const crownR = 8 + (1 - Math.pow(1 - ct, 2)) * 84;
          const crownAlpha = (1 - ct) * 0.72;
          ctx.beginPath();
          ctx.arc(rx, ry, crownR, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(color, crownAlpha * 0.45);
          ctx.lineWidth = 10 * (1 - ct * 0.5);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(rx, ry, crownR, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba('#ffffff', crownAlpha * 0.85);
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }

        // 2) Primary leading water wave crest — layered soft liquid refraction band + crisp specular rim
        if (r1 > 4) {
          // Wide soft atmospheric sheen straddling the snapshot clip edge so the reveal feels feathered & liquid
          ctx.beginPath();
          ctx.arc(rx, ry, Math.max(2, r1 - 6), 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(color, fade1 * 0.14);
          ctx.lineWidth = Math.min(54, 22 + r1 * 0.035);
          ctx.stroke();

          // Mid liquid caustic halo
          ctx.beginPath();
          ctx.arc(rx, ry, r1, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(color, fade1 * 0.34);
          ctx.lineWidth = Math.max(5, 13 * (1 - rp * 0.45));
          ctx.stroke();

          // Razor-delicate specular water-crest ring
          ctx.beginPath();
          ctx.arc(rx, ry, r1, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba('#eefcff', fade1 * 0.78);
          ctx.lineWidth = Math.max(0.9, 2.2 * (1 - rp * 0.5));
          ctx.stroke();

          // Directional liquid specular highlight crescent along top-left arc
          ctx.beginPath();
          ctx.arc(rx, ry, Math.max(2, r1 - 2), -Math.PI * 0.88, -Math.PI * 0.16);
          ctx.strokeStyle = hexToRgba('#ffffff', fade1 * 0.56);
          ctx.lineWidth = Math.max(0.8, 2.0 * (1 - rp * 0.45));
          ctx.stroke();
        }

        // 3) Secondary trailing liquid harmonic ripple
        const t2 = (rp - 0.09) / 0.91;
        if (t2 > 0 && t2 < 1) {
          const r2 = (1 - Math.pow(1 - t2, 2.3)) * maxR * 0.84;
          const fade2 = Math.pow(1 - t2, 1.1);
          if (r2 > 4) {
            ctx.beginPath();
            ctx.arc(rx, ry, r2, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba(color, fade2 * 0.2);
            ctx.lineWidth = Math.max(4, 10 * (1 - t2 * 0.5));
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(rx, ry, r2, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba('#e8faff', fade2 * 0.56);
            ctx.lineWidth = Math.max(0.7, 1.45 * (1 - t2 * 0.45));
            ctx.stroke();
          }
        }

        // 4) Tertiary inner surface-tension micro-ripple
        const t3 = (rp - 0.19) / 0.81;
        if (t3 > 0 && t3 < 1) {
          const r3 = (1 - Math.pow(1 - t3, 2.15)) * maxR * 0.65;
          const fade3 = Math.pow(1 - t3, 1.3);
          if (r3 > 4) {
            ctx.beginPath();
            ctx.arc(rx, ry, r3, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba(color, fade3 * 0.14);
            ctx.lineWidth = 5;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(rx, ry, r3, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba('#ffffff', fade3 * 0.36);
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        }

        ctx.restore();
      }

      // ==================== 6.5 OPTICAL STAR-POINT CARD TETHER & READING STEINER WAVE ====================
      if (activeCardAnchor && activeCardAnchor.presence > 0.2 && !returning) {
        const { nodeX, nodeY, cardCenterX, cardBottomY, accent, presence } = activeCardAnchor;
        const tetherAlpha = Math.min(1, (presence - 0.2) / 0.55) * 0.78;
        if (cardBottomY < nodeY - 6) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.shadowBlur = 0;
          const tGrad = ctx.createLinearGradient(nodeX, nodeY, cardCenterX, cardBottomY);
          tGrad.addColorStop(0, hexToRgba(accent, tetherAlpha));
          tGrad.addColorStop(0.55, hexToRgba('#ffffff', tetherAlpha * 0.68));
          tGrad.addColorStop(1, hexToRgba(accent, tetherAlpha * 0.18));

          ctx.beginPath();
          ctx.moveTo(nodeX, nodeY);
          ctx.lineTo(cardCenterX, cardBottomY);
          ctx.strokeStyle = hexToRgba(accent, tetherAlpha * 0.24);
          ctx.lineWidth = 4.6;
          ctx.stroke();

          ctx.strokeStyle = tGrad;
          ctx.lineWidth = 1.2;
          ctx.stroke();

          // Tiny optical coupling spark where the light filament meets the card rim
          ctx.beginPath();
          ctx.arc(cardCenterX, cardBottomY, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba('#ffffff', tetherAlpha * 0.9);
          ctx.fill();
          ctx.restore();
        }
      }

      if (shiftWave > 0.02 && !returning) {
        const waveOrigin = project(lookPoint.x, lookPoint.y, extZ) ?? {
          x: width * 0.5,
          y: height * 0.5,
        };
        const waveRadius = (1 - shiftWave) * Math.max(width, height) * 0.82;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const rGrad = ctx.createRadialGradient(
          waveOrigin.x,
          waveOrigin.y,
          Math.max(1, waveRadius * 0.72),
          waveOrigin.x,
          waveOrigin.y,
          Math.max(4, waveRadius)
        );
        rGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        rGrad.addColorStop(0.84, hexToRgba(fieldShiftColorRef.current, shiftWave * 0.42));
        rGrad.addColorStop(0.95, hexToRgba('#ffaa44', shiftWave * 0.52));
        rGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = rGrad;
        ctx.beginPath();
        ctx.arc(waveOrigin.x, waveOrigin.y, Math.max(4, waveRadius), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Quantized diff-checked React sync: ZERO React re-renders when settled or moving < 2px!
      uiSyncTick += 1;
      if (uiSyncTick % 4 === 0) {
        const bSig = nextBeacons
          .map((b) => `${b.stationNum}:${Math.round(b.screenX / 2)},${Math.round(b.screenY / 2)}`)
          .join('|');
        if (bSig !== lastBeaconsSig) {
          lastBeaconsSig = bSig;
          setBeacons(nextBeacons);
        }

        const oSig = nextOriginScreen
          ? `${nextOriginScreen.visible ? 1 : 0}:${Math.round(nextOriginScreen.x / 2)},${Math.round(nextOriginScreen.y / 2)}`
          : 'none';
        if (oSig !== lastOriginSig) {
          lastOriginSig = oSig;
          setOriginScreenPos(nextOriginScreen);
        }

        const tStars = treeActiveNow ? nextTreeStars : [];
        const tsSig = tStars
          .map((s) => `${s.stationNum}:${Math.round(s.x / 3)},${Math.round(s.y / 3)}`)
          .join('|');
        if (tsSig !== lastTreeStarsSig) {
          lastTreeStarsSig = tsSig;
          setTreeStars(tStars);
        }
      }
      const tel = computeTelemetryFromZ(extZ, instVelocity, hoveredTreeStationRef.current);
      const urgentSync =
        tel.isSettledAtStation !== lastSettledRef.current ||
        lastTelemetrySigRef.current === '' ||
        !lastTelemetrySigRef.current.startsWith(`${tel.field}|`);
      if (urgentSync || uiSyncTick % 3 === 0) {
        lastSettledRef.current = tel.isSettledAtStation;
        const sig = `${tel.field}|${tel.stationIndex}|${tel.isSettledAtStation}|${tel.isMoving}|${tel.divergence}|${tel.speedNorm.toFixed(1)}`;
        if (sig !== lastTelemetrySigRef.current) {
          lastTelemetrySigRef.current = sig;
          liveRef.current.onTelemetryChange(tel);
        }
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
      if (fieldShiftTimerRef.current) window.clearTimeout(fieldShiftTimerRef.current);
      if (miniPageCloseTimerRef.current) window.clearTimeout(miniPageCloseTimerRef.current);
    };
  }, []);

  const displayedPortal =
    displayedStation && displayedStation > 0 ? PORTALS[displayedStation - 1] : null;
  const hoveredTreePortal =
    isTreeViewActive && hoveredTreeStation && hoveredTreeStation > 0
      ? PORTALS[hoveredTreeStation - 1]
      : null;

  const liveHoveredTreeStar = hoveredTreePortal
    ? treeStars.find((s) => s.stationNum === hoveredTreeStation) ??
      (hoveredTreeStarPos
        ? {
            stationNum: hoveredTreeStation!,
            portal: hoveredTreePortal,
            x: hoveredTreeStarPos.x,
            y: hoveredTreeStarPos.y,
            scale: 1,
          }
        : null)
    : null;

  const treeMiniPageLayout =
    hoveredTreePortal && liveHoveredTreeStar && typeof window !== 'undefined'
      ? getTreeMiniPageLayout(
          liveHoveredTreeStar.x,
          liveHoveredTreeStar.y,
          window.innerWidth,
          window.innerHeight
        )
      : null;

  const dismissTreeMiniPage = () => {
    if (miniPageCloseTimerRef.current) {
      window.clearTimeout(miniPageCloseTimerRef.current);
      miniPageCloseTimerRef.current = null;
    }
    isPointerOverMiniPageRef.current = false;
    hoverLockedByTapRef.current = false;
    hoveredTreeStationRef.current = null;
    setHoveredTreeStation(null);
    setHoveredTreeStarPos(null);
  };

  const handlePointerMove = (event: React.MouseEvent<HTMLDivElement>) => {
    pointerRef.current = {
      x: (event.clientX / window.innerWidth - 0.5) * 2,
      y: (event.clientY / window.innerHeight - 0.5) * 2,
    };
    pointerPxRef.current = {
      x: event.clientX,
      y: event.clientY,
      active: true,
    };
  };

  const handlePointerLeave = () => {
    pointerPxRef.current = { x: -9999, y: -9999, active: false };
    if (!hoverLockedByTapRef.current && !isPointerOverMiniPageRef.current) {
      dismissTreeMiniPage();
    }
  };

  // Continuous scrubbing on the Lusion right-edge vertical rail (snaps ONLY on release if within threshold!)
  const scrubFromClientY = (clientY: number) => {
    const track = scrollTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const nextZ = frac * MAX_WORLD_Z;
    lastScrollDirRef.current = nextZ >= targetZRef.current ? 1 : -1;
    targetZRef.current = nextZ;
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    isScrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubFromClientY(event.clientY);
  };

  const handleTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    scrubFromClientY(event.clientY);
  };

  const handleTrackPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (targetZRef.current > LAST_STATION_Z) {
      startTreeFlip(targetZRef.current >= LAST_STATION_Z + 110 ? 1 : 0);
      return;
    }
    if (treeFlipRef.current > 0.01) {
      startTreeFlip(0, 720, true);
    }
    scheduleProximitySnap();
  };

  const handleOpenPortalSite = (portal: PortalItem) => {
    const idx = PORTALS.findIndex((p) => p.id === portal.id);
    if (idx >= 0) {
      const st = getStationWorldPos(idx + 1);
      shockwavesRef.current.push({
        x: st.x,
        y: st.y,
        z: st.z,
        color: portal.accent,
        progress: 0,
      });
    }
    setLaunchFlashColor(portal.accent);
    window.setTimeout(() => setLaunchFlashColor(null), 520);
  };

  return (
    <section
      className={`wl3d-stage ${isEntering ? 'wl3d-stage--entering' : ''} ${
        isReturning ? 'wl3d-stage--returning' : ''
      } ${isTreeViewActive ? 'wl3d-stage--tree' : ''}`}
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
      onClick={(e) => {
        if (!isTreeViewActive) return;
        const target = e.target as HTMLElement;
        if (
          !target.closest('.wl3d-tree-minipage') &&
          !target.closest('.wl3d-tree-star-hitbox') &&
          !target.closest('.floating-settings-root')
        ) {
          dismissTreeMiniPage();
        }
      }}
      style={
        {
          '--station-accent': hoveredTreePortal?.accent ?? displayedPortal?.accent ?? '#67e8ff',
        } as React.CSSProperties
      }
      aria-label="3D 延伸世界线位面空间"
    >
      {/* Layer 1: GPU-Native Water-Drop Ripple Progressively Revealed Station Backdrop + Translucent Veil */}
      <div ref={backdropLayerRef} className="wl3d-backdrop-layer" aria-hidden="true">
        <div className="wl3d-backdrop-ripple-mask">
          {displayedPortal && (
            <div
              key={displayedPortal.id}
              className="wl3d-backdrop-slide wl3d-backdrop-slide--current"
              style={{ backgroundImage: `url(${displayedPortal.backdropImage})` }}
            />
          )}
        </div>

        <div className="wl3d-backdrop-veil" />
      </div>

      {/* Layer 2: Seamless Gaussian Volumetric 3D Worldline + Stardust Canvas */}
      <canvas ref={canvasRef} className="wl3d-canvas" aria-hidden="true" />

      {/* Lusion Right-Edge Continuous Vertical Pill Progress Scrollbar */}
      <div
        ref={scrollTrackRef}
        className="wl3d-scroll-rail"
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerUp}
        role="slider"
        aria-label="世界线进度轨道"
        aria-valuemin={0}
        aria-valuemax={PORTALS.length}
        aria-valuenow={displayedStation ?? 0}
        tabIndex={0}
      >
        <div className="wl3d-scroll-track-line" />
        <div ref={scrollThumbRef} className="wl3d-scroll-pill-thumb" />
      </div>

      {originScreenPos?.visible && (
        <button
          type="button"
          className="wl3d-origin-hitbox"
          style={{
            left: `${originScreenPos.x}px`,
            top: `${originScreenPos.y}px`,
          }}
          onClick={onReturnToPortal}
          aria-label="返回时空渡桥"
        />
      )}

      <div className="wl3d-beacons-layer">
        {beacons.map((b) => (
          <button
            key={b.portal.id}
            type="button"
            className="wl3d-distant-beacon"
            style={{
              left: `${b.screenX}px`,
              top: `${b.screenY}px`,
              opacity: b.opacity,
              transform: `translate(-50%, -50%) scale(${b.scale})`,
            }}
            onClick={() => {
              targetZRef.current = b.stationNum * STATION_SPACING;
            }}
            aria-label={`延伸至 ${b.portal.title}`}
          />
        ))}
      </div>

      {/* Worldline Tree Upward-Looking Interactive Bright Star Hitboxes & Subtle Top Whisper */}
      {isTreeViewActive && (
        <>
          <div className="wl3d-tree-hint" aria-hidden="true">
            <span className="wl3d-tree-hint-rule" />
            <span className="wl3d-tree-hint-text">世界线树 · 靠近亮星预览站点，上滑返回轨迹</span>
            <span className="wl3d-tree-hint-rule" />
          </div>

          <div className="wl3d-tree-stars-layer" aria-label="世界线树站点亮星">
            {treeStars.map((st) => (
              <button
                key={st.portal.id}
                type="button"
                className={`wl3d-tree-star-hitbox ${
                  hoveredTreeStation === st.stationNum ? 'wl3d-tree-star-hitbox--active' : ''
                }`}
                style={{
                  left: `${st.x}px`,
                  top: `${st.y}px`,
                }}
                onMouseEnter={() => {
                  if (miniPageCloseTimerRef.current) {
                    window.clearTimeout(miniPageCloseTimerRef.current);
                    miniPageCloseTimerRef.current = null;
                  }
                  hoverLockedByTapRef.current = false;
                  hoveredTreeStationRef.current = st.stationNum;
                  setHoveredTreeStation(st.stationNum);
                  setHoveredTreeStarPos({ x: st.x, y: st.y });
                }}
                onFocus={() => {
                  hoveredTreeStationRef.current = st.stationNum;
                  setHoveredTreeStation(st.stationNum);
                  setHoveredTreeStarPos({ x: st.x, y: st.y });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (hoveredTreeStationRef.current === st.stationNum && hoverLockedByTapRef.current) {
                    dismissTreeMiniPage();
                    return;
                  }
                  if (miniPageCloseTimerRef.current) {
                    window.clearTimeout(miniPageCloseTimerRef.current);
                    miniPageCloseTimerRef.current = null;
                  }
                  hoverLockedByTapRef.current = true;
                  hoveredTreeStationRef.current = st.stationNum;
                  setHoveredTreeStation(st.stationNum);
                  setHoveredTreeStarPos({ x: st.x, y: st.y });
                }}
                aria-label={`预览 ${st.portal.title}（${st.portal.code}）`}
              />
            ))}
          </div>
        </>
      )}

      {/* Hover-Proximity Holographic Mini Webpage Preview Popup on Worldline Tree */}
      {hoveredTreePortal && treeMiniPageLayout && (
        <article
          key={hoveredTreePortal.id}
          className="wl3d-tree-minipage"
          style={
            {
              left: `${treeMiniPageLayout.left}px`,
              top: `${treeMiniPageLayout.top}px`,
              width: `${treeMiniPageLayout.width}px`,
              '--mini-accent': hoveredTreePortal.accent,
            } as React.CSSProperties
          }
          onMouseEnter={() => {
            isPointerOverMiniPageRef.current = true;
            if (miniPageCloseTimerRef.current) {
              window.clearTimeout(miniPageCloseTimerRef.current);
              miniPageCloseTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            isPointerOverMiniPageRef.current = false;
            if (hoverLockedByTapRef.current) return;
            if (miniPageCloseTimerRef.current) window.clearTimeout(miniPageCloseTimerRef.current);
            miniPageCloseTimerRef.current = window.setTimeout(() => {
              miniPageCloseTimerRef.current = null;
              if (!isPointerOverMiniPageRef.current && !hoverLockedByTapRef.current) {
                hoveredTreeStationRef.current = null;
                setHoveredTreeStation(null);
                setHoveredTreeStarPos(null);
              }
            }, 180);
          }}
          aria-label={`${hoveredTreePortal.title} 站点小页面预览`}
        >
          <div className="wl3d-minipage-chrome">
            <span className="wl3d-minipage-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="wl3d-minipage-code">{hoveredTreePortal.code}</span>
            <span className="wl3d-minipage-host">{formatPortalHost(hoveredTreePortal.url)}</span>
            <span
              className={`wl3d-minipage-status wl3d-minipage-status--${hoveredTreePortal.status}`}
              title={TREE_STATUS_LABEL[hoveredTreePortal.status]}
            />
            <button
              type="button"
              className="wl3d-minipage-close"
              onClick={(e) => {
                e.stopPropagation();
                dismissTreeMiniPage();
              }}
              aria-label="关闭站点预览"
            >
              <X size={12} />
            </button>
          </div>

          <a
            href={hoveredTreePortal.url}
            target="_blank"
            rel="noopener noreferrer"
            className="wl3d-minipage-link"
            onClick={() => handleOpenPortalSite(hoveredTreePortal)}
          >
            <div className="wl3d-minipage-viewport">
              <div
                className="wl3d-minipage-shot"
                style={{ backgroundImage: `url(${hoveredTreePortal.backdropImage})` }}
              />
              <div className="wl3d-minipage-sheen" aria-hidden="true" />
              <span className="wl3d-minipage-div">{hoveredTreePortal.divergence}</span>
            </div>

            <div className="wl3d-minipage-body">
              <div className="wl3d-minipage-meta">
                <strong className="wl3d-minipage-title">{hoveredTreePortal.title}</strong>
                <span className="wl3d-minipage-desc">{hoveredTreePortal.description}</span>
              </div>
              <span className="wl3d-minipage-cta">
                前往
                <ArrowUpRight size={13} />
              </span>
            </div>
          </a>
        </article>
      )}

      {/* Station Card Physically Unfolding Out of Its 3D Glowing Star-Point */}
      {displayedPortal && (
        <div
          key={displayedPortal.id}
          ref={cardWrapRef}
          className="wl3d-active-card-wrapper"
        >
          <span className="wl3d-card-light-core" aria-hidden="true" />
          <PortalCard
            portal={displayedPortal}
            isWarpTarget={isSurging}
            onFocusPortal={() => {}}
            onOpenSite={handleOpenPortalSite}
          />
        </div>
      )}

      {/* Subtle Reading Steiner Shimmer Pulse when crossing Major Worldlines (α ↔ β ↔ γ) */}
      {fieldShiftPulse && <div className="wl3d-field-shift-veil" aria-hidden="true" />}

      {/* Subtle Silky Portal Launch Pulse when clicking a station card to open its link */}
      {launchFlashColor && (
        <div
          className="wl3d-launch-pulse"
          style={{ '--launch-color': launchFlashColor } as React.CSSProperties}
          aria-hidden="true"
        />
      )}
    </section>
  );
};
