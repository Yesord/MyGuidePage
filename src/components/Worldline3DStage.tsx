import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { formatPortalHost, PORTALS, type PortalItem } from '../data/portals';
import { PortalCard } from './PortalCard';
import { ScrambleText } from './MotionPrimitives';
import { AdaptiveFramePacer, dampLerp } from '../utils/framePacer';
import {
  getOverheadTrunkPoint,
  getTreeColorByHeight,
  OVERHEAD_AMBIENT_TWIGS,
  OVERHEAD_TREE_STATIONS,
  sampleOverheadBranchPoint,
  sampleOverheadTwigPoint,
  WORLD_PLANE_Y,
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
/** 终点之后「后退 → 拉升 → 转向俯视」世界线树全览视角的 3D 镜头轨迹跨度 */
const TREE_FLIP_SPAN = 480;
const TREE_VIEW_Z = LAST_STATION_Z + TREE_FLIP_SPAN;
const MAX_WORLD_Z = TREE_VIEW_Z;
/** 俯视世界线树下鼠标靠近亮星打开小窗口的感应半径（px） */
const TREE_STAR_HOVER_RADIUS = 52;
/** Lusion 风格小窗口退场动效时长（ms） */
const MINI_WINDOW_CLOSE_MS = 235;
/** 近站磁吸阈值：停在距离某站点（或原点）±95 单位内自动柔和吸附，超出则自由停驻中途 */
const SNAP_THRESHOLD = 95;
/** 站点卡片从光点展开与实景背景连续显隐的 3D 感应半径 */
const CARD_REVEAL_RADIUS = 148;
const BASE_FOV = 660;
const CAMERA_OFFSET_Z = 480;

function smootherstep(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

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

type MiniWindowSide = 'left' | 'right' | 'above' | 'below';

interface MiniWindowState {
  stationNum: number;
  portal: PortalItem;
  starX: number;
  starY: number;
  phase: 'open' | 'closing';
}

const TREE_STATUS_LABEL: Record<PortalItem['status'], string> = {
  online: 'ONLINE',
  subsite: 'SUBSITE',
  wip: 'BUILDING',
};

function getTreeMiniPageLayout(starX: number, starY: number, vw: number, vh: number) {
  const isMobile = vw <= 680;
  const popupW = isMobile ? Math.min(290, vw - 28) : 286;
  const popupH = isMobile ? 244 : 262;

  if (isMobile) {
    const left = Math.round((vw - popupW) * 0.5);
    const openAbove = starY > vh * 0.46;
    const rawTop = openAbove ? starY - popupH - 30 : starY + 30;
    const top = Math.round(Math.max(54, Math.min(vh - 110 - popupH, rawTop)));
    const side: MiniWindowSide = top + popupH * 0.5 < starY ? 'above' : 'below';
    const edgeX = Math.max(left + 26, Math.min(left + popupW - 26, starX));
    const edgeY = side === 'above' ? top + popupH : top;
    return { left, top, width: popupW, edgeX, edgeY, side };
  }

  // Open OUTWARD away from the Worldline Tree spine with clean 48px optical tether clearance (auto-flips on narrow viewports)
  const gapX = 48;
  const preferRight = starX >= vw * 0.5;
  const rightRoom = starX + gapX + popupW <= vw - 24;
  const leftRoom = starX - gapX - popupW >= 20;
  const openRight = preferRight ? rightRoom || !leftRoom : !leftRoom && rightRoom;
  const rawLeft = openRight ? starX + gapX : starX - gapX - popupW;
  const left = Math.round(Math.max(20, Math.min(vw - popupW - 34, rawLeft)));
  const top = Math.round(Math.max(22, Math.min(vh - 114 - popupH, starY - popupH * 0.45)));
  const side: MiniWindowSide = left > starX ? 'right' : 'left';
  const edgeX = side === 'right' ? left : left + popupW;
  const edgeY = Math.max(top + 26, Math.min(top + popupH - 26, starY));
  return { left, top, width: popupW, edgeX, edgeY, side };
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
  const camPitchRef = useRef(0);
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
  const [miniWindow, setMiniWindow] = useState<MiniWindowState | null>(null);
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
  }>({ active: false, from: 0, to: 0, startTime: 0, duration: 1650 });
  const hoveredTreeStationRef = useRef<number | null>(null);
  const miniWindowRef = useRef<MiniWindowState | null>(null);
  const isPointerOverMiniPageRef = useRef(false);
  const miniPageCloseTimerRef = useRef<number | null>(null);
  const miniPageUnmountTimerRef = useRef<number | null>(null);
  const tetherProgressRef = useRef(0);
  const activeTetherStarRef = useRef<{
    stationNum: number;
    x: number;
    y: number;
    color: string;
  } | null>(null);
  const treeStarsRef = useRef<ProjectedTreeStar[]>([]);
  const hoverLockedByTapRef = useRef(false);

  const clearMiniWindowTimers = useCallback(() => {
    if (miniPageCloseTimerRef.current) {
      window.clearTimeout(miniPageCloseTimerRef.current);
      miniPageCloseTimerRef.current = null;
    }
    if (miniPageUnmountTimerRef.current) {
      window.clearTimeout(miniPageUnmountTimerRef.current);
      miniPageUnmountTimerRef.current = null;
    }
  }, []);

  const openMiniWindow = useCallback(
    (star: ProjectedTreeStar, lockByTap = false) => {
      clearMiniWindowTimers();
      hoverLockedByTapRef.current = lockByTap;
      hoveredTreeStationRef.current = star.stationNum;
      activeTetherStarRef.current = {
        stationNum: star.stationNum,
        x: star.x,
        y: star.y,
        color: star.portal.accent,
      };
      const cur = miniWindowRef.current;
      if (cur && cur.stationNum === star.stationNum && cur.phase === 'open') {
        return;
      }
      const next: MiniWindowState = {
        stationNum: star.stationNum,
        portal: star.portal,
        starX: star.x,
        starY: star.y,
        phase: 'open',
      };
      miniWindowRef.current = next;
      setMiniWindow(next);
    },
    [clearMiniWindowTimers]
  );

  const triggerMiniWindowClose = useCallback(
    (delayMs = 0) => {
      if (miniPageCloseTimerRef.current) {
        window.clearTimeout(miniPageCloseTimerRef.current);
        miniPageCloseTimerRef.current = null;
      }

      const startExitAnim = () => {
        if (delayMs > 0 && (isPointerOverMiniPageRef.current || hoverLockedByTapRef.current)) {
          return;
        }
        const cur = miniWindowRef.current;
        hoveredTreeStationRef.current = null;
        if (!cur) return;
        if (cur.phase === 'closing') return;
        const closingState: MiniWindowState = { ...cur, phase: 'closing' };
        miniWindowRef.current = closingState;
        setMiniWindow(closingState);

        if (miniPageUnmountTimerRef.current) {
          window.clearTimeout(miniPageUnmountTimerRef.current);
        }
        miniPageUnmountTimerRef.current = window.setTimeout(() => {
          miniPageUnmountTimerRef.current = null;
          if (miniWindowRef.current?.phase === 'closing') {
            miniWindowRef.current = null;
            activeTetherStarRef.current = null;
            setMiniWindow(null);
          }
        }, MINI_WINDOW_CLOSE_MS);
      };

      if (delayMs <= 0) {
        isPointerOverMiniPageRef.current = false;
        hoverLockedByTapRef.current = false;
        startExitAnim();
      } else {
        miniPageCloseTimerRef.current = window.setTimeout(() => {
          miniPageCloseTimerRef.current = null;
          startExitAnim();
        }, delayMs);
      }
    },
    []
  );

  const liveRef = useRef({
    isCharged,
    isSurging,
    isEntering,
    isReturning,
    isUiBlocked,
    onTelemetryChange,
    onReturnToPortal,
    openMiniWindow,
    triggerMiniWindowClose,
    clearMiniWindowTimers,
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
      openMiniWindow,
      triggerMiniWindowClose,
      clearMiniWindowTimers,
    };
  }, [
    isCharged,
    isSurging,
    isEntering,
    isReturning,
    isUiBlocked,
    onTelemetryChange,
    onReturnToPortal,
    openMiniWindow,
    triggerMiniWindowClose,
    clearMiniWindowTimers,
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
    const defaultDur = to === 1 ? 1650 : 1400;
    const dur = durationMs ?? Math.max(420, Math.round(defaultDur * Math.max(0.35, dist)));
    lastScrollDirRef.current = to === 1 ? 1 : -1;
    if (to === 1) {
      waterRippleRef.current = null;
    } else {
      triggerMiniWindowClose(0);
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

    const tunnelStars: TunnelStar[] = Array.from({ length: 155 }, (_, idx) => ({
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

    // Deep-space stars living naturally beneath the worldline in 3D space; they rotate smoothly up into view as the camera pitches down!
    const lowerDomeStars = Array.from({ length: 95 }, (_, idx) => ({
      x: (Math.random() - 0.5) * 4200,
      y: 420 + Math.random() * 2400,
      z: -600 + Math.random() * 2600,
      size: 0.7 + Math.random() * 1.35,
      twinkle: Math.random() * Math.PI * 2,
      hue: (idx % 6 === 0
        ? 'copper'
        : idx % 4 === 0
          ? 'violet'
          : idx % 3 === 0
            ? 'cyan'
            : 'white') as TunnelStar['hue'],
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

    // Per-frame unified 3D camera projection cache (supports both forward tunnel & overhead pitch-down!)
    const projState = {
      xComp: 1,
      yCenterRatio: 0.53,
      cosP: 1,
      sinP: 0,
      cosR: 1,
      sinR: 0,
    };

    const project = (wx: number, wy: number, wz: number): ProjectedPt | null => {
      const cam = camPosRef.current;
      const dx = wx - cam.x;
      const dy = wy - cam.y;
      const dzRaw = wz - cam.z;
      const cz = dzRaw * projState.cosP + dy * projState.sinP;
      if (cz <= 24) return null;
      const cy = dy * projState.cosP - dzRaw * projState.sinP;
      const scale = dynamicFovRef.current / cz;
      const rx = dx * scale * projState.xComp;
      const ry = cy * scale;
      return {
        x: width * 0.5 + (rx * projState.cosR - ry * projState.sinR),
        y: height * projState.yCenterRatio + (rx * projState.sinR + ry * projState.cosR),
        scale: scale * (0.76 + 0.24 * projState.xComp),
        dz: cz,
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
      const isTetherAnimating =
        (tetherProgressRef.current > 0.01 && tetherProgressRef.current < 0.99) ||
        miniWindowRef.current?.phase === 'closing';
      const isSceneActive =
        Math.abs(diffZ) > 0.8 ||
        entering ||
        returning ||
        surging ||
        isTreeFlipping ||
        isTetherAnimating ||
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

      // Advance unified 3-phase crane flight timeline (linear rawT -> per-channel staggered smootherstep!)
      const flipAnim = treeFlipAnimRef.current;
      if (returning) {
        flipAnim.active = false;
        treeFlipRef.current = 0;
      } else if (isScrubbingRef.current) {
        flipAnim.active = false;
        const scrubRatio = Math.max(0, Math.min(1, (targetZRef.current - LAST_STATION_Z) / TREE_FLIP_SPAN));
        treeFlipRef.current += (scrubRatio - treeFlipRef.current) * dampLerp(0.18, dtScale);
      } else if (flipAnim.active) {
        const rawT = Math.max(0, Math.min(1, (now - flipAnim.startTime) / flipAnim.duration));
        treeFlipRef.current = flipAnim.from + (flipAnim.to - flipAnim.from) * rawT;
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

      // 3-Phase Staggered Crane Flight: Pull Back -> Ascend High -> Pitch Down Overhead -> Unfurl Tree
      const backEase = smootherstep(treeMorph / 0.72);
      const riseEase = smootherstep((treeMorph - 0.14) / 0.84);
      const lookEase = smootherstep((treeMorph - 0.12) / 0.88);
      const spreadEase = smootherstep((treeMorph - 0.18) / 0.76);
      const pitchBlend = smootherstep(treeMorph / 0.42);
      const pulseAlpha = smootherstep((treeMorph - 0.28) / 0.42);
      const altScaleComp = 1 + spreadEase * 6.0;

      const warpFactor = Math.min(
        1,
        (treeMorph > 0.01 ? 0 : instVelocity / 30) + retP * 0.9 + treeFlipBell * 0.26
      );

      const treeActiveNow = treeMorph >= 0.88 && !returning;
      if (treeActiveNow !== isTreeViewRef.current) {
        isTreeViewRef.current = treeActiveNow;
        setIsTreeViewActive(treeActiveNow);
        if (!treeActiveNow) {
          liveRef.current.triggerMiniWindowClose(0);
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
          (1 - backEase)
        : 0;
      camRollRef.current += (desiredRoll - camRollRef.current) * dampLerp(0.1, dtScale);

      const isMobile = width <= 680;
      const treeBaseFov = isMobile ? 670 : 750;
      const baseFovNow = BASE_FOV + (treeBaseFov - BASE_FOV) * lookEase;
      const desiredFov =
        baseFovNow +
        warpFactor * 92 +
        retBell * 96 +
        enterBell * 72 +
        treeFlipBell * 55 +
        shiftWave * 58;
      dynamicFovRef.current += (desiredFov - dynamicFovRef.current) * dampLerp(treeMorph > 0.001 ? 0.22 : 0.1, dtScale);

      // Compute continuous station proximity presence (drives optical star-point unfold & backdrop fade!)
      const continuousIdx = Math.min(PORTALS.length, extZ / STATION_SPACING);
      const closestStation = Math.max(1, Math.min(PORTALS.length, Math.round(continuousIdx)));
      const stationSignedDelta = extZ - closestStation * STATION_SPACING;
      const absStationDist = Math.abs(stationSignedDelta);
      const treeCardFade = Math.max(0, 1 - treeMorph * 5.2);
      const rawProx =
        returning || treeCardFade <= 0.01
          ? 0
          : Math.min(
              1,
              Math.max(0, (CARD_REVEAL_RADIUS - absStationDist) / (CARD_REVEAL_RADIUS - 20))
            ) * treeCardFade;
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
          treeMorph > 0.06 ||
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

      // Unified Single-World 3D Camera: smoothly pulls back -> ascends high -> pitches down to overhead Worldline Tree!
      const lookPoint = getSpinePoint(spineZ);
      const enterPullback = entering ? (1 - enterP) * 165 : 0;
      const tunnelCamX = lookPoint.x * 0.6 + pointerRef.current.x * 42 * (1 - retP);
      const tunnelCamY = lookPoint.y * 0.4 - 22 + pointerRef.current.y * 24 * (1 - retP);
      const tunnelCamZ = spineZ - CAMERA_OFFSET_Z * (1 - retP * 0.68) - enterPullback;

      const treeCamX = pointerRef.current.x * (isMobile ? 28 : 64);
      const treeCamY = isMobile ? -5800 : -5400;
      const treeCamZ = 1620 + pointerRef.current.y * (isMobile ? 22 : 44);
      const treeLookZ = isMobile ? 2395 : 2343;

      const desiredCamX = tunnelCamX + (treeCamX - tunnelCamX) * backEase;
      const desiredCamY = tunnelCamY + (treeCamY - tunnelCamY) * riseEase;
      const desiredCamZ = tunnelCamZ + (treeCamZ - tunnelCamZ) * backEase;

      const camFollowRate = treeMorph > 0.001 ? dampLerp(0.28, dtScale) : dampLerp(0.075, dtScale);
      const camZFollowRate =
        treeMorph > 0.001 ? dampLerp(0.28, dtScale) : dampLerp(returning ? 0.095 : 0.088, dtScale);
      camPosRef.current.x += (desiredCamX - camPosRef.current.x) * camFollowRate;
      camPosRef.current.y += (desiredCamY - camPosRef.current.y) * camFollowRate;
      camPosRef.current.z += (desiredCamZ - camPosRef.current.z) * camZFollowRate;

      // Exact live Steadicam crane look-at pitch so the worldline stays majestically framed throughout pull-back & ascent!
      const currentLookZ = LAST_STATION_Z + (treeLookZ - LAST_STATION_Z) * lookEase;
      const aimPitch = Math.atan2(
        WORLD_PLANE_Y - camPosRef.current.y,
        Math.max(120, currentLookZ - camPosRef.current.z)
      );
      camPitchRef.current = treeMorph > 0.001 ? aimPitch * pitchBlend : 0;

      // Update per-frame projection constants ONCE
      const tunnelXComp = width < 820 ? Math.max(0.28, Math.min(1, (width - 36) / 1020)) : 1;
      const treeXComp = width < 900 ? Math.max(0.39, Math.min(1, (width - 40) / 860)) : 1;
      projState.xComp = tunnelXComp + (treeXComp - tunnelXComp) * lookEase;
      const tunnelYCenter = isMobile ? 0.6 : 0.53;
      projState.yCenterRatio = tunnelYCenter + (0.44 - tunnelYCenter) * lookEase;
      projState.cosP = Math.cos(camPitchRef.current);
      projState.sinP = Math.sin(camPitchRef.current);
      projState.cosR = Math.cos(camRollRef.current);
      projState.sinR = Math.sin(camRollRef.current);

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

      // ==================== 1. HYPERSPACE TUNNEL & OVERHEAD COSMIC STARFIELD ====================
      const vanishSpine = getSpinePoint(spineZ + 2200);
      const vp = project(vanishSpine.x, vanishSpine.y - 40, spineZ + 2200);
      const baseVx = vp ? vp.x : width * 0.5;
      const baseVy = vp ? vp.y : height * 0.44;
      const vx = baseVx + (width * 0.5 - baseVx) * lookEase;
      const vy = baseVy + (height * 0.44 - baseVy) * lookEase;

      const tunnelGlow = ctx.createRadialGradient(vx, vy, 8, vx, vy, Math.max(width, height) * 0.52);
      tunnelGlow.addColorStop(
        0,
        warpFactor > 0.15
          ? `rgba(103, 232, 255, ${0.14 + warpFactor * 0.2})`
          : `rgba(103, 232, 255, ${0.06 + lookEase * 0.04})`
      );
      tunnelGlow.addColorStop(0.45, `rgba(139, 92, 246, ${0.05 + warpFactor * 0.08 + lookEase * 0.04})`);
      tunnelGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = tunnelGlow;
      ctx.fillRect(0, 0, width, height);

      // Subtle atmospheric root glow & celestial crown nebula framing the overhead Worldline Tree
      if (lookEase > 0.04) {
        const rootAuraY = height * (isMobile ? 0.78 : 0.81);
        const rootAura = ctx.createRadialGradient(
          width * 0.5,
          rootAuraY,
          8,
          width * 0.5,
          rootAuraY,
          Math.max(width, height) * 0.42
        );
        rootAura.addColorStop(0, `rgba(103, 232, 255, ${0.12 * lookEase})`);
        rootAura.addColorStop(0.38, `rgba(245, 204, 132, ${0.07 * lookEase})`);
        rootAura.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = rootAura;
        ctx.fillRect(0, 0, width, height);

        const canopyY = height * 0.34;
        const canopyR = Math.min(width * 0.48, height * 0.46);
        const canopyGlow = ctx.createRadialGradient(
          width * 0.5,
          canopyY,
          12,
          width * 0.5,
          canopyY,
          canopyR
        );
        canopyGlow.addColorStop(0, `rgba(164, 132, 255, ${0.095 * lookEase})`);
        canopyGlow.addColorStop(0.48, `rgba(103, 232, 255, ${0.05 * lookEase})`);
        canopyGlow.addColorStop(0.82, `rgba(245, 204, 132, ${0.025 * lookEase})`);
        canopyGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = canopyGlow;
        ctx.fillRect(0, 0, width, height);
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const flowDir = returning ? -1 : signedVel < -2 ? -1 : 1;
      const starAdvance = charged
        ? (3.6 * (1 - lookEase * 0.68) +
            (treeMorph > 0.01 ? 0 : instVelocity * 2.25) +
            retBell * 52 +
            enterBell * 44) *
          flowDir
        : 0;
      const streakStretch = charged
        ? (14 + (treeMorph > 0.01 ? 0 : instVelocity * 7.5) + retBell * 115 + enterBell * 96) *
          (1 - lookEase * 0.85)
        : 0;

      // Exact camera downward pitch rotation (+camPitch): tilting nose down sweeps stars smoothly UPWARD across frame!
      const starPitch = camPitchRef.current;
      const cosSP = Math.cos(starPitch);
      const sinSP = Math.sin(starPitch);
      const craneMotionStreak = treeFlipBell * (lastScrollDirRef.current > 0 ? 1 : -1) * 26;
      const starCenterX = width * 0.5;
      const starCenterY = height * projState.yCenterRatio;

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

        if (starPitch > 0.002) {
          const rz = rawZ * cosSP + rawY * sinSP;
          if (rz <= 42) continue;
          const ry = rawY * cosSP - rawZ * sinSP;
          scaleNow = dynamicFovRef.current / rz;
          sx = starCenterX + rawX * scaleNow;
          sy = starCenterY + ry * scaleNow;
          tx = sx;
          ty = sy + craneMotionStreak * Math.min(1.4, scaleNow * 1.15);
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

        if (streakStretch > 22 || Math.abs(craneMotionStreak) > 5) {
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

      // Lower-hemisphere stars physically rotating up into the overhead canopy view as the camera pitches down!
      if (starPitch > 0.04) {
        const domeAlphaBoost = Math.min(1, starPitch / 0.55);
        for (const ls of lowerDomeStars) {
          const rz = ls.z * cosSP + ls.y * sinSP;
          if (rz <= 80) continue;
          const ry = ls.y * cosSP - ls.z * sinSP;
          const sc = dynamicFovRef.current / rz;
          const sx = starCenterX + (ls.x - pointerRef.current.x * 70) * sc;
          const sy = starCenterY + (ry - pointerRef.current.y * 45) * sc;
          if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) continue;

          const tw = 0.62 + 0.38 * Math.sin(time * 2.1 + ls.twinkle);
          const alpha = Math.min(0.88, Math.max(0.18, (2600 - rz) / 2200)) * domeAlphaBoost * tw;
          if (Math.abs(craneMotionStreak) > 5) {
            const ty = sy + craneMotionStreak * Math.min(1.2, sc * 1.35);
            const g = ctx.createLinearGradient(sx, ty, sx, sy);
            g.addColorStop(0, 'rgba(103, 232, 255, 0)');
            g.addColorStop(
              1,
              ls.hue === 'copper'
                ? `rgba(245, 204, 132, ${alpha})`
                : ls.hue === 'violet'
                  ? `rgba(179, 136, 255, ${alpha})`
                  : ls.hue === 'cyan'
                    ? `rgba(103, 232, 255, ${alpha})`
                    : `rgba(235, 248, 255, ${alpha})`
            );
            ctx.beginPath();
            ctx.moveTo(sx, ty);
            ctx.lineTo(sx, sy);
            ctx.strokeStyle = g;
            ctx.lineWidth = Math.max(0.6, ls.size * sc * 1.15);
            ctx.lineCap = 'round';
            ctx.stroke();
          } else {
            const spImg =
              ls.hue === 'copper'
                ? sprites.gold
                : ls.hue === 'violet'
                  ? sprites.violet
                  : ls.hue === 'cyan'
                    ? sprites.cyan
                    : sprites.white;
            const d = Math.max(2.6, ls.size * sc * 5.4);
            ctx.globalAlpha = alpha;
            ctx.drawImage(spImg, sx - d * 0.5, sy - d * 0.5, d, d);
          }
        }
      }
      ctx.restore();

      // Unified 3D World-Space Spine Sampler (smoothly blends tunnel spine -> overhead Worldline Tree trunk!)
      const getUnifiedSpinePoint = (z: number) => {
        const tSp = getSpinePoint(z);
        if (spreadEase <= 0.001) return { x: tSp.x, y: tSp.y, z };
        const oSp = getOverheadTrunkPoint(z, LAST_STATION_Z);
        return {
          x: tSp.x + (oSp.x - tSp.x) * spreadEase,
          y: tSp.y + (oSp.y - tSp.y) * spreadEase,
          z,
        };
      };

      // 4 staggered continuous ascending pulse waves rising from Root (h=0) -> Crown Apex (h=1)
      const activePulses: number[] = [];
      if (pulseAlpha > 0.02 && !returning) {
        const pulseCount = 4;
        for (let k = 0; k < pulseCount; k++) {
          activePulses.push(charged ? (time * 0.23 + k / pulseCount) % 1 : 0.35);
        }
      }

      // ==================== 2. ETHEREAL UNEXTENDED FUTURE TRAJECTORY ====================
      const futureKeep = Math.max(0, 1 - treeMorph * 4.5);
      const futureStartZ = Math.max(0, spineZ + 6);
      const futureEndZ = Math.min(LAST_STATION_Z + STATION_SPACING * 2, spineZ + 2100);

      if (futureEndZ > futureStartZ + 12 && retP < 0.7 && futureKeep > 0.02) {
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
          fGrad.addColorStop(0, `rgba(130, 195, 255, ${0.28 * (1 - retP) * futureKeep})`);
          fGrad.addColorStop(0.5, `rgba(130, 175, 235, ${0.12 * (1 - retP) * futureKeep})`);
          fGrad.addColorStop(1, 'rgba(130, 175, 235, 0)');
          traceSmoothSpline(ctx, futurePts);
          ctx.strokeStyle = fGrad;
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2.5, 11]);
          ctx.stroke();
          ctx.restore();
        }
      }

      // ==================== 3. UNIFIED ORIGIN / WORLDLINE TREE ROOT NEXUS (Z = 0) ====================
      const originPos = getUnifiedSpinePoint(0);
      const originPt = project(originPos.x, originPos.y, 0);
      let nextOriginScreen: { x: number; y: number; visible: boolean } | null = null;

      if (originPt && (originPt.dz < 1800 || treeMorph > 0.08)) {
        const tunnelOFade =
          Math.max(0, Math.min(1, (1800 - originPt.dz) / 800)) *
          Math.min(1, (originPt.dz - 24) / 70);
        const treeOFade = Math.min(1, (originPt.dz - 24) / 140) * Math.min(1, treeMorph * 1.8);
        const oFade = Math.min(1, tunnelOFade * (1 - treeMorph) + treeOFade) * (1 - retP);
        const isAtOrigin = extZ <= SNAP_THRESHOLD && treeMorph < 0.05;
        const breathe = (1 + 0.12 * Math.sin(time * 2.5)) * (1 + retP * 2.6 + treeFlipBell * 0.3);
        const effOriginScale = originPt.scale * altScaleComp;

        // Expanding luminous pulse rings radiating from the Tree Root Nexus in overhead view!
        if (pulseAlpha > 0.04 && charged) {
          const rootPulseWave = (time * 0.92) % 1;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (let rIdx = 0; rIdx < 2; rIdx++) {
            const rp = (rootPulseWave + rIdx * 0.5) % 1;
            const rr = (10 + Math.pow(rp, 0.72) * 56) * effOriginScale;
            const ra = (1 - rp) * 0.48 * pulseAlpha * oFade;
            ctx.beginPath();
            ctx.ellipse(originPt.x, originPt.y, rr, rr * 0.48, 0, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba(rIdx === 0 ? '#67e8ff' : '#f5cc84', ra);
            ctx.lineWidth = 1.55 * (1 - rp * 0.5);
            ctx.stroke();
          }
          ctx.restore();
        }

        drawOpticalStarFlare(
          ctx,
          originPt.x,
          originPt.y,
          Math.max(7.5, (isAtOrigin ? 16 : 12.5 + spreadEase * 2.5) * effOriginScale),
          '#f5cc84',
          oFade * (isAtOrigin || treeMorph > 0.3 ? 0.94 : 0.68),
          breathe
        );
        drawOpticalStarFlare(
          ctx,
          originPt.x,
          originPt.y,
          Math.max(4.8, (isAtOrigin ? 10 : 7.5 + spreadEase * 1.8) * effOriginScale),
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

      // ==================== 4. UNIFIED SINGLE-WORLD 3D SPINE, ROOTS & ASCENDING PULSES ====================
      const tunnelStartZ = Math.max(0, camPosRef.current.z + 32);
      const visStartZ =
        treeMorph > 0.005 ? tunnelStartZ * (1 - smootherstep(treeMorph / 0.42)) : tunnelStartZ;
      const visEndZ = Math.max(visStartZ, spineZ);

      if (visEndZ > visStartZ + 6 && retP < 0.85) {
        // 4A) Splayed glowing Tree Roots & sweeping outer filigree canopy boughs (unfurl seamlessly in 3D world space!)
        if (spreadEase > 0.04 && !returning) {
          for (const twig of OVERHEAD_AMBIENT_TWIGS) {
            const tStart = twig.isRoot ? 0.28 : 0.34 + (twig.forkZ / LAST_STATION_Z) * 0.26;
            const tGrow = smootherstep((treeMorph - tStart) / 0.38);
            if (tGrow <= 0.02) continue;

            const tPts: ProjectedPt[] = [];
            const steps = 16;
            for (let s = 0; s <= steps; s++) {
              const p3 = sampleOverheadTwigPoint(twig, (s / steps) * tGrow, LAST_STATION_Z);
              const proj = project(p3.x, p3.y, p3.z);
              if (proj) tPts.push(proj);
            }
            if (tPts.length >= 2) {
              drawSeamlessEnergyBeam(ctx, tPts, twig.color, {
                baseAlpha: (twig.isRoot ? 0.54 : 0.36) * spreadEase * Math.min(1, tGrow * 1.4),
                coreWidth: twig.isRoot ? 0.95 : 0.6,
                glowScale: twig.isRoot ? 0.65 : 0.42,
                fadeStart: false,
                fadeEnd: true,
              });
            }
          }

          // Braided lower-trunk organic fibers tapering upward into the canopy
          const trunkRibs = [
            { offset: -68, phase: 0.4, color: '#67e8ff', alpha: 0.5 },
            { offset: 68, phase: 3.5, color: '#f5cc84', alpha: 0.44 },
          ];
          for (const rib of trunkRibs) {
            const rPts: ProjectedPt[] = [];
            for (let s = 0; s <= 36; s++) {
              const h = (s / 36) * 0.78;
              const rz = h * LAST_STATION_Z;
              const sp = getUnifiedSpinePoint(rz);
              const taper = Math.pow(1 - h / 0.78, 1.4);
              const twist = Math.sin(h * Math.PI * 3.2 + rib.phase) * 0.35 + 1;
              const p = project(sp.x + rib.offset * taper * twist, sp.y, rz);
              if (p) rPts.push(p);
            }
            if (rPts.length >= 2) {
              drawSeamlessEnergyBeam(ctx, rPts, rib.color, {
                baseAlpha: rib.alpha * spreadEase,
                coreWidth: 1.0,
                glowScale: 0.62,
                fadeStart: false,
                fadeEnd: true,
              });
            }
          }
        }

        // 4B) Helical Aether Silk Filaments continuously wrapping the unified 3D spine
        const silkAmpBoost = 1 + spreadEase * 2.1;
        const silkConfigs = [
          { ampX: 26, ampY: 15, freq: 0.0082, phase: 0, color: '#67e8ff', alpha: 0.34, width: 0.9 },
          { ampX: 32, ampY: 17, freq: 0.007, phase: 2.15, color: '#f5cc84', alpha: 0.28, width: 0.8 },
          { ampX: 20, ampY: 20, freq: 0.0095, phase: 4.2, color: '#b388ff', alpha: 0.3, width: 0.8 },
        ];
        const silkStepZ = Math.max(14, (visEndZ - visStartZ) / 64);

        for (const silk of silkConfigs) {
          const silkPts: Array<{ x: number; y: number }> = [];
          for (let z = visStartZ; z <= visEndZ; z += silkStepZ) {
            const sp = getUnifiedSpinePoint(z);
            const tipPinch = Math.min(1, (visEndZ - z) / 145) * Math.min(1, z / 85);
            const theta = z * silk.freq - time * 1.35 + silk.phase;
            const p = project(
              sp.x + Math.cos(theta) * silk.ampX * silkAmpBoost * tipPinch,
              sp.y + Math.sin(theta) * silk.ampY * (1 - spreadEase * 0.6) * tipPinch,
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
            const a = silk.alpha * (1 - retP);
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

        // 4C) Unified Main Worldline Spine (ZERO scene swap — seamless α/β/γ spectrum illuminates as camera pulls back!)
        const spineStepZ = Math.max(12, (visEndZ - visStartZ) / 88);
        const spineSampled: Array<{ z: number; pt: ProjectedPt }> = [];
        for (let z = visStartZ; z <= visEndZ; z += spineStepZ) {
          const sp = getUnifiedSpinePoint(z);
          const p = project(sp.x, sp.y, z);
          if (p) spineSampled.push({ z, pt: p });
        }
        const tipSp = getUnifiedSpinePoint(visEndZ);
        const tipProj = project(tipSp.x, tipSp.y, visEndZ);
        if (tipProj) spineSampled.push({ z: visEndZ, pt: tipProj });

        if (spineSampled.length >= 2) {
          if (treeMorph <= 0.01) {
            drawSeamlessEnergyBeam(
              ctx,
              spineSampled.map((s) => s.pt),
              getBranchColorByZ(visEndZ),
              {
                baseAlpha: 0.96 * (1 - retP),
                coreWidth: 1.55,
                glowScale: 1.05,
              }
            );
          } else {
            // Exact same projected spine array rendered in continuous α -> β -> γ bands (at z=4200..4680 it's pure γ-gold, zero pop!)
            const trunkBands: Array<{
              zMin: number;
              zMax: number;
              color: string;
              coreW: number;
              fadeStart: boolean;
              fadeEnd: boolean;
            }> = [
              {
                zMin: 0,
                zMax: 1840,
                color: '#67e8ff',
                coreW: 1.55 + spreadEase * 0.95,
                fadeStart: false,
                fadeEnd: true,
              },
              {
                zMin: 1640,
                zMax: 3280,
                color: '#b388ff',
                coreW: 1.55 + spreadEase * 0.35,
                fadeStart: true,
                fadeEnd: true,
              },
              {
                zMin: 3080,
                zMax: LAST_STATION_Z + 10,
                color: '#f5cc84',
                coreW: 1.55 - spreadEase * 0.2,
                fadeStart: true,
                fadeEnd: false,
              },
            ];
            for (const band of trunkBands) {
              const slice = spineSampled
                .filter((s) => s.z >= band.zMin && s.z <= band.zMax)
                .map((s) => s.pt);
              if (slice.length >= 2) {
                drawSeamlessEnergyBeam(ctx, slice, band.color, {
                  baseAlpha: 0.92 * (1 - retP),
                  coreWidth: band.coreW,
                  glowScale: 1.05,
                  fadeStart: band.fadeStart && visStartZ < band.zMin,
                  fadeEnd: band.fadeEnd,
                });
              }
            }
          }
        }

        // 4D) Continuous Root-to-Crown Ascending Energy Pulses surging UP the unified trunk!
        if (charged && pulseAlpha > 0.02 && spineSampled.length >= 2) {
          for (const pH of activePulses) {
            const pZ = pH * LAST_STATION_Z;
            const tailZ = Math.max(0, pZ - LAST_STATION_Z * 0.13);
            const pulseSeg = spineSampled
              .filter((s) => s.z >= tailZ && s.z <= pZ)
              .map((s) => s.pt);
            const headPos = getUnifiedSpinePoint(pZ);
            const headPt = project(headPos.x, headPos.y, pZ);
            if (headPt) pulseSeg.push(headPt);

            const pColor = getTreeColorByHeight(pH);
            const envAlpha = (Math.sin(Math.min(1, pH) * Math.PI) * 0.95 + 0.15) * pulseAlpha;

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
              pGrad.addColorStop(0.65, hexToRgba(pColor, 0.54 * envAlpha));
              pGrad.addColorStop(1, `rgba(255, 255, 255, ${0.96 * envAlpha})`);

              traceSmoothSpline(ctx, pulseSeg);
              ctx.strokeStyle = hexToRgba(pColor, 0.24 * envAlpha);
              ctx.lineWidth = 10;
              ctx.lineCap = 'round';
              ctx.stroke();

              ctx.strokeStyle = pGrad;
              ctx.lineWidth = 2.6;
              ctx.stroke();
              ctx.restore();
            }

            if (headPt) {
              drawOpticalStarFlare(
                ctx,
                headPt.x,
                headPt.y,
                Math.max(6, 9.5 * headPt.scale * altScaleComp),
                pColor,
                Math.min(1, envAlpha),
                1.08
              );
            }
          }
        }

        // 4E) Stardust Particles drifting organically along the unified 3D spine
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const dustAlphaScale = (1 - retP) * (1 - spreadEase * 0.42);
        for (const p of stardust) {
          if (charged) {
            p.t += p.speed * (1 + warpFactor * 2.2) * dtScale;
            if (p.t >= 1) {
              p.t = 0;
              p.phase = Math.random() * Math.PI * 2;
            }
          }

          const mz = visStartZ + p.t * (visEndZ - visStartZ);
          const sp = getUnifiedSpinePoint(mz);
          const pinch = Math.min(1, (visEndZ - mz) / 110) * Math.min(1, mz / 80);
          const ang = mz * 0.011 + time * 1.45 + p.phase;
          const radBoost = 1 + spreadEase * 2.8;
          const mp = project(
            sp.x + Math.cos(ang) * p.radialOffset * radBoost * pinch,
            sp.y + Math.sin(ang) * p.radialOffset * 0.62 * pinch,
            mz
          );
          if (!mp) continue;

          const alpha =
            Math.sin(p.t * Math.PI) *
            (0.55 + 0.45 * Math.sin(time * p.twinkleSpeed + p.phase)) *
            dustAlphaScale;
          if (alpha < 0.02) continue;

          const pEffScale = mp.scale * (1 + spreadEase * 4.5);

          if (p.tier === 'bokeh') {
            const spImg =
              p.hue === 'gold'
                ? sprites.bokehGold
                : p.hue === 'violet'
                  ? sprites.bokehViolet
                  : sprites.bokehCyan;
            const d = Math.max(8, p.size * pEffScale * 1.4);
            ctx.globalAlpha = alpha * 0.26;
            ctx.drawImage(spImg, mp.x - d * 0.5, mp.y - d * 0.5, d, d);
          } else if (p.tier === 'streak' && spreadEase < 0.45) {
            const tailZ = Math.max(visStartZ, mz - (28 + warpFactor * 52));
            const tsp = getUnifiedSpinePoint(tailZ);
            const tPinch = Math.min(1, (visEndZ - tailZ) / 110) * Math.min(1, tailZ / 80);
            const tAng = tailZ * 0.011 + time * 1.45 + p.phase;
            const tp = project(
              tsp.x + Math.cos(tAng) * p.radialOffset * radBoost * tPinch,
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
            const d = Math.max(3.5, p.size * pEffScale * 1.2);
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
            const d = Math.max(2.8, p.size * pEffScale * 1.1);
            ctx.globalAlpha = alpha * 0.8;
            ctx.drawImage(spImg, mp.x - d * 0.5, mp.y - d * 0.5, d, d);
          }
        }
        ctx.restore();

        // Leading wavefront spark (smoothly melts into EX-04 crown star as overhead tree opens)
        const tipFade = Math.max(0, 1 - spreadEase * 1.6);
        if (extZ > 18 && tipProj && tipFade > 0.02) {
          drawOpticalStarFlare(
            ctx,
            tipProj.x,
            tipProj.y,
            Math.max(8, 16 * tipProj.scale),
            getBranchColorByZ(visEndZ),
            0.96 * (1 - retP) * tipFade,
            1.1 + warpFactor * 0.42
          );
        }
      }

      // ==================== 5. UNIFIED SINGLE-WORLD 13 MORPHING BRANCHES, PULSES & BRIGHT STARS ====================
      const nextBeacons: ProjectedBeacon[] = [];
      const nextTreeStars: ProjectedTreeStar[] = [];
      const maxDrawDz = 2350 + treeMorph * 7200;
      const activeHoverNum = treeActiveNow ? hoveredTreeStationRef.current : null;

      for (let i = 0; i < PORTALS.length; i++) {
        const stationNum = i + 1;
        const portal = PORTALS[i];
        const spec = OVERHEAD_TREE_STATIONS[i];
        const st = getStationWorldPos(stationNum);
        const isReached = extZ >= st.z - 52 || treeMorph > 0.06;
        const distFromExt = Math.abs(extZ - st.z);
        const tunnelHighlight = Math.max(0, 1 - distFromExt / CARD_REVEAL_RADIUS);
        const localHighlight = tunnelHighlight * Math.max(0, 1 - treeMorph * 4.5);

        const tipX = st.x + (spec.tip.x - st.x) * spreadEase;
        const tipY = st.y + (spec.tip.y - st.y) * spreadEase;
        const tipZ = st.z + (spec.tip.z - st.z) * spreadEase;
        const nodePt = project(tipX, tipY, tipZ);
        if (!nodePt || nodePt.dz > maxDrawDz) continue;

        const tunnelDepthFade =
          Math.max(0, Math.min(1, (2350 - nodePt.dz) / 880)) *
          Math.min(1, (nodePt.dz - 28) / 96);
        const treeDepthFade = Math.min(1, (nodePt.dz - 28) / 140);
        const depthFade =
          (tunnelDepthFade * (1 - treeMorph) + treeDepthFade * treeMorph) * (1 - retP);

        const branchSpanZ = 240;
        const branchStartZ = Math.max(0, st.z - branchSpanZ);
        const branchPts: ProjectedPt[] = [];
        const bSteps = spreadEase > 0.02 ? 22 : 30;

        for (let step = 0; step <= bSteps; step++) {
          const f = step / bSteps;
          const ease = smootherstep(f);
          const tz = branchStartZ + (st.z - branchStartZ) * f;
          const sp = getSpinePoint(tz);
          const tx = sp.x + (st.x - sp.x) * ease;
          const ty = sp.y + (st.y - sp.y) * ease;

          let wx = tx;
          let wy = ty;
          let wz = tz;
          if (spreadEase > 0.001) {
            const op = sampleOverheadBranchPoint(spec, f, LAST_STATION_Z);
            wx = tx + (op.x - tx) * spreadEase;
            wy = ty + (op.y - ty) * spreadEase;
            wz = tz + (op.z - tz) * spreadEase;
          }
          const cp = project(wx, wy, wz);
          if (cp) branchPts.push(cp);
        }

        const isHovered = activeHoverNum === stationNum;

        // Synchronized branch pulse sparks forking outward from the trunk as each ascending root pulse passes!
        let starPulseBoost = 0;
        const branchPulses: number[] = [];
        if (charged && pulseAlpha > 0.04 && !returning) {
          const forkH = spec.forkZ / LAST_STATION_Z;
          for (const pH of activePulses) {
            const dt = pH - forkH;
            if (dt > 0 && dt < 0.21) {
              const fRaw = dt / 0.21;
              branchPulses.push(1 - Math.pow(1 - fRaw, 2));
            }
            if (dt >= 0.16 && dt <= 0.34) {
              const bell = Math.sin(((dt - 0.16) / 0.18) * Math.PI);
              starPulseBoost = Math.max(starPulseBoost, bell * pulseAlpha);
            }
          }
        }

        if (branchPts.length >= 2) {
          if (isReached) {
            const tunnelStrength = 0.28 + localHighlight * 0.68;
            const treeStrength = isHovered ? 0.96 : 0.46 + starPulseBoost * 0.36;
            const bStrength = tunnelStrength + (treeStrength - tunnelStrength) * spreadEase;
            const coreW =
              (0.7 + localHighlight * 0.6) * (1 - spreadEase) +
              (isHovered ? 1.55 : 0.92 + starPulseBoost * 0.36) * spreadEase;
            const gScale =
              (0.48 + localHighlight * 0.4) * (1 - spreadEase) +
              (isHovered ? 1.05 : 0.62 + starPulseBoost * 0.26) * spreadEase;

            drawSeamlessEnergyBeam(ctx, branchPts, portal.accent, {
              baseAlpha: bStrength * depthFade,
              coreWidth: coreW,
              glowScale: gScale,
              fadeStart: true,
              fadeEnd: false,
            });

            // Tunnel station active branch spark
            if (localHighlight > 0.35 && charged && spreadEase < 0.25) {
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
                  Math.sin(pFrac * Math.PI) * localHighlight * 0.9 * (1 - spreadEase * 4),
                  0.72
                );
              }
            }

            // Overhead Worldline Tree traveling pulse sparks shooting along the bough -> bright star!
            for (const bf of branchPulses) {
              const maxIdx = branchPts.length - 1;
              const segStart = Math.max(0, Math.floor((bf - 0.26) * maxIdx));
              const segEnd = Math.min(maxIdx, Math.ceil(bf * maxIdx));
              const bSeg = branchPts.slice(segStart, segEnd + 1);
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
                bg.addColorStop(1, `rgba(255, 255, 255, ${0.9 * pulseAlpha * depthFade})`);
                traceSmoothSpline(ctx, bSeg);
                ctx.strokeStyle = bg;
                ctx.lineWidth = 2.0;
                ctx.stroke();
                ctx.restore();
              }
              const sparkIdx = Math.max(0, Math.min(maxIdx, Math.round(bf * maxIdx)));
              const sparkPos = branchPts[sparkIdx];
              if (sparkPos) {
                drawOpticalStarFlare(
                  ctx,
                  sparkPos.x,
                  sparkPos.y,
                  Math.max(4, 5.8 * sparkPos.scale * altScaleComp),
                  portal.accent,
                  0.92 * pulseAlpha * depthFade,
                  0.82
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

        // Radiant Station Bright Star (smoothly compensates altitude scale so every star shines like a jewel!)
        const effNodeScale = nodePt.scale * altScaleComp;
        const twinkle =
          1 - spreadEase * 0.12 +
          spreadEase * 0.12 * Math.sin(time * (2.2 + (stationNum % 4) * 0.45) + stationNum);
        const tunnelStarR = (4.6 + localHighlight * 6.8 + (isReached ? 1.8 : 0)) * nodePt.scale;
        const treeStarR =
          (8.0 + starPulseBoost * 5.0 + (isHovered ? 5.6 : 0)) * effNodeScale * twinkle;
        const starRadius = Math.max(4.0, tunnelStarR + (treeStarR - tunnelStarR) * spreadEase);
        const starAlpha = Math.min(
          1,
          depthFade *
            ((0.48 + localHighlight * 0.52) * (1 - spreadEase) +
              (0.78 + starPulseBoost * 0.22 + (isHovered ? 0.22 : 0)) * spreadEase)
        );
        const starIntensity =
          (0.7 + localHighlight * 0.45) * (1 - spreadEase) +
          (0.96 + starPulseBoost * 0.4 + (isHovered ? 0.46 : 0)) * spreadEase;

        drawOpticalStarFlare(
          ctx,
          nodePt.x,
          nodePt.y,
          starRadius,
          isReached ? portal.accent : '#88b4eb',
          starAlpha,
          starIntensity
        );

        if (treeActiveNow) {
          nextTreeStars.push({
            stationNum,
            portal,
            x: nodePt.x,
            y: nodePt.y,
            scale: effNodeScale,
          });
        } else if (
          !isReached &&
          !returning &&
          treeMorph < 0.08 &&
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

      // Animated Lusion-synced optical hairline tether & rotating Kaladesh star halo (extends on open, retracts on close!)
      const tetherTarget = treeActiveNow && miniWindowRef.current?.phase === 'open' ? 1 : 0;
      tetherProgressRef.current +=
        (tetherTarget - tetherProgressRef.current) * dampLerp(tetherTarget > 0.5 ? 0.24 : 0.28, dtScale);
      if (tetherTarget === 0 && tetherProgressRef.current < 0.006) {
        tetherProgressRef.current = 0;
      }

      const tetherP = tetherProgressRef.current;
      const tetherStar = activeTetherStarRef.current;
      if (tetherP > 0.015 && tetherStar && !returning) {
        const liveStar = nextTreeStars.find((s) => s.stationNum === tetherStar.stationNum);
        const sx = liveStar?.x ?? tetherStar.x;
        const sy = liveStar?.y ?? tetherStar.y;
        const sScale = liveStar?.scale ?? 1;
        const accent = tetherStar.color;

        const ringR = Math.max(14, 20 * sScale) * (0.72 + 0.28 * tetherP);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = hexToRgba(accent, 0.74 * tetherP);
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, time * 1.15, time * 1.15 + Math.PI * 1.38);
        ctx.stroke();

        ctx.strokeStyle = hexToRgba('#f5cc84', 0.56 * tetherP);
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR * 1.32, -time * 0.78, -time * 0.78 + Math.PI * 1.15);
        ctx.stroke();

        const layout = getTreeMiniPageLayout(sx, sy, width, height);
        const easeP = 1 - Math.pow(1 - tetherP, 3);
        const endX = sx + (layout.edgeX - sx) * easeP;
        const endY = sy + (layout.edgeY - sy) * easeP;

        const tGrad = ctx.createLinearGradient(sx, sy, endX, endY);
        tGrad.addColorStop(0, hexToRgba(accent, 0.92 * tetherP));
        tGrad.addColorStop(0.55, `rgba(255, 255, 255, ${0.76 * tetherP})`);
        tGrad.addColorStop(1, hexToRgba(accent, 0.26 * tetherP));

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(endX, endY);
        ctx.strokeStyle = hexToRgba(accent, 0.24 * tetherP);
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = tGrad;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Crisp optical coupling spark riding the extending/retracting hairline tip
        ctx.beginPath();
        ctx.arc(endX, endY, 2.2 * tetherP, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.92 * tetherP})`;
        ctx.fill();
        ctx.restore();
      }

      // Save live star screen coordinates & run smooth mouse-proximity hover open / leave close detection
      treeStarsRef.current = nextTreeStars;
      if (treeActiveNow && pointerPxRef.current.active && !hoverLockedByTapRef.current) {
        const mx = pointerPxRef.current.x;
        const my = pointerPxRef.current.y;
        let closestDist = TREE_STAR_HOVER_RADIUS;
        let closestStar: ProjectedTreeStar | null = null;

        for (const st of nextTreeStars) {
          const d = Math.hypot(mx - st.x, my - st.y);
          if (d <= closestDist) {
            closestDist = d;
            closestStar = st;
          }
        }

        if (closestStar) {
          liveRef.current.openMiniWindow(closestStar, false);
        } else if (
          hoveredTreeStationRef.current !== null &&
          !isPointerOverMiniPageRef.current &&
          !miniPageCloseTimerRef.current
        ) {
          // 140ms hover-bridge so gliding cursor onto the Lusion mini-window never flickers, then plays smooth 235ms close!
          liveRef.current.triggerMiniWindowClose(140);
        }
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

        const r = (12 + Math.pow(sw.progress, 0.7) * 124) * p.scale * altScaleComp;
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
      liveRef.current.clearMiniWindowTimers();
    };
  }, []);

  const displayedPortal =
    displayedStation && displayedStation > 0 ? PORTALS[displayedStation - 1] : null;
  const activeMiniPortal = miniWindow?.portal ?? null;

  const liveMiniStarPos = miniWindow
    ? (() => {
        const found = treeStars.find((s) => s.stationNum === miniWindow.stationNum);
        return found ? { x: found.x, y: found.y } : { x: miniWindow.starX, y: miniWindow.starY };
      })()
    : null;

  const treeMiniPageLayout =
    miniWindow && liveMiniStarPos && typeof window !== 'undefined'
      ? getTreeMiniPageLayout(
          liveMiniStarPos.x,
          liveMiniStarPos.y,
          window.innerWidth,
          window.innerHeight
        )
      : null;

  const dismissTreeMiniPage = () => {
    triggerMiniWindowClose(0);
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
      triggerMiniWindowClose(0);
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
      const st = isTreeViewRef.current
        ? OVERHEAD_TREE_STATIONS[idx].tip
        : getStationWorldPos(idx + 1);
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
          '--station-accent':
            (miniWindow?.phase === 'open' ? activeMiniPortal?.accent : null) ??
            displayedPortal?.accent ??
            '#67e8ff',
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

      {/* Overhead Worldline Tree Interactive Bright Star Hitboxes & Subtle Top Whisper */}
      {isTreeViewActive && (
        <>
          <div className="wl3d-tree-hint" aria-hidden="true">
            <span className="wl3d-tree-hint-rule" />
            <span className="wl3d-tree-hint-text">世界线树 · 靠近预览，点击亮星跳转站点，上滑返回</span>
            <span className="wl3d-tree-hint-rule" />
          </div>

          <div className="wl3d-tree-stars-layer" aria-label="世界线树站点亮星">
            {treeStars.map((st) => (
              <a
                key={st.portal.id}
                href={st.portal.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`wl3d-tree-star-hitbox ${
                  miniWindow?.phase === 'open' && miniWindow.stationNum === st.stationNum
                    ? 'wl3d-tree-star-hitbox--active'
                    : ''
                }`}
                style={{
                  left: `${st.x}px`,
                  top: `${st.y}px`,
                }}
                onMouseEnter={() => {
                  openMiniWindow(st, false);
                }}
                onFocus={() => {
                  openMiniWindow(st, false);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  const isCoarseTouch =
                    typeof window !== 'undefined' &&
                    window.matchMedia('(hover: none) and (pointer: coarse)').matches;
                  if (
                    isCoarseTouch &&
                    !(
                      miniWindowRef.current?.stationNum === st.stationNum &&
                      miniWindowRef.current.phase === 'open'
                    )
                  ) {
                    e.preventDefault();
                    openMiniWindow(st, true);
                    return;
                  }
                  handleOpenPortalSite(st.portal);
                }}
                aria-label={`访问 ${st.portal.title}（${st.portal.code}）`}
              />
            ))}
          </div>
        </>
      )}

      {/* Lusion-Inspired Silky Open & Symmetrical Close Mini-Window on Star Proximity */}
      {miniWindow && activeMiniPortal && treeMiniPageLayout && (
        <article
          key={activeMiniPortal.id}
          className={`wl3d-tree-minipage wl3d-tree-minipage--side-${treeMiniPageLayout.side} ${
            miniWindow.phase === 'closing'
              ? 'wl3d-tree-minipage--closing'
              : 'wl3d-tree-minipage--open'
          }`}
          style={
            {
              left: `${treeMiniPageLayout.left}px`,
              top: `${treeMiniPageLayout.top}px`,
              width: `${treeMiniPageLayout.width}px`,
              '--mini-accent': activeMiniPortal.accent,
            } as React.CSSProperties
          }
          onMouseEnter={() => {
            isPointerOverMiniPageRef.current = true;
            if (miniWindowRef.current?.phase === 'closing') {
              const found = treeStarsRef.current.find(
                (s) => s.stationNum === miniWindowRef.current!.stationNum
              );
              if (found) {
                openMiniWindow(found, false);
              }
            } else if (miniPageCloseTimerRef.current) {
              window.clearTimeout(miniPageCloseTimerRef.current);
              miniPageCloseTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            isPointerOverMiniPageRef.current = false;
            if (hoverLockedByTapRef.current) return;
            triggerMiniWindowClose(115);
          }}
          aria-label={`${activeMiniPortal.title} 站点小页面预览`}
        >
          <a
            href={activeMiniPortal.url}
            target="_blank"
            rel="noopener noreferrer"
            className="wl3d-minipage-link"
            onClick={() => handleOpenPortalSite(activeMiniPortal)}
          >
            <div className="wl3d-minipage-media-frame">
              <div className="wl3d-minipage-viewport">
                <div
                  className="wl3d-minipage-shot"
                  style={{ backgroundImage: `url(${activeMiniPortal.backdropImage})` }}
                />
                <div className="wl3d-minipage-sheen" aria-hidden="true" />
                <span className="wl3d-minipage-status-pill">
                  <i
                    className={`wl3d-minipage-status wl3d-minipage-status--${activeMiniPortal.status}`}
                  />
                  {TREE_STATUS_LABEL[activeMiniPortal.status]}
                </span>
                <span className="wl3d-minipage-div">{activeMiniPortal.divergence}</span>
              </div>
            </div>

            <div className="wl3d-minipage-body">
              <div className="wl3d-minipage-kicker">
                <ScrambleText
                  text={`${activeMiniPortal.code} • ${formatPortalHost(activeMiniPortal.url).toUpperCase()}`}
                  active={miniWindow.phase === 'open'}
                  duration={320}
                />
              </div>

              <div className="wl3d-minipage-title-row">
                <span className="wl3d-minipage-title-track">
                  <ArrowRight size={15} className="wl3d-minipage-slide-arrow" aria-hidden="true" />
                  <strong className="wl3d-minipage-title">{activeMiniPortal.title}</strong>
                </span>
                <ArrowUpRight size={14} className="wl3d-minipage-ext-icon" aria-hidden="true" />
              </div>

              <span className="wl3d-minipage-desc">{activeMiniPortal.description}</span>
            </div>
          </a>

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
