import React, { useEffect, useRef, useState } from 'react';
import type { WorldlineField, WorldlineTelemetry } from './Worldline3DStage';
import './FloatingDivergenceBar.css';

interface FloatingDivergenceBarProps {
  telemetry: WorldlineTelemetry;
  isReturning: boolean;
  isCharged: boolean;
  isSurging: boolean;
}

/**
 * 苏联 IN-18 / IN-14 辉光管精密阴极金属丝数字路径 (viewBox 0 0 36 66)
 */
const NIXIE_DIGIT_PATHS: Record<string, string> = {
  '0': 'M 18 13 C 24.8 13 27.5 20.5 27.5 33 C 27.5 45.5 24.8 53 18 53 C 11.2 53 8.5 45.5 8.5 33 C 8.5 20.5 11.2 13 18 13 Z',
  '1': 'M 14 19 L 19 13.4 L 19 53',
  '2': 'M 10 23.2 C 10 16.2 13.6 13 18.2 13 C 23.4 13 26.8 16.4 26.8 22 C 26.8 27.5 23 32 17 38.8 L 10 51.2 L 10 53 L 27.2 53',
  '3': 'M 10.5 14.2 L 26 14.2 L 17.5 28.4 C 23.6 28.4 27.2 33 27.2 40.6 C 27.2 48.4 23.2 53 17.5 53 C 12.6 53 9.8 50 9.2 46',
  '4': 'M 23.2 53 L 23.2 13.4 L 8.6 41 L 28.2 41',
  '5': 'M 25.8 14 L 12.4 14 L 11 29.4 C 13.4 27.6 15.8 27 18.5 27 C 24 27 27.2 31.6 27.2 40 C 27.2 48.2 23.2 53 17.5 53 C 12.6 53 9.8 50 9.2 46.2',
  '6': 'M 23.8 15.4 C 21.5 13.5 19.5 13 17.2 13 C 11.4 13 8.8 21.2 8.8 34.8 C 8.8 47.2 12.4 53 18.2 53 C 24 53 27.2 48.4 27.2 40.8 C 27.2 33.4 23.6 28.8 18.2 28.8 C 13.4 28.8 10.2 32.4 9.2 37.6',
  '7': 'M 9.6 14.2 L 26.8 14.2 L 14.8 53',
  '8': 'M 18 31.2 C 12.4 31.2 9.8 27.2 9.8 21.8 C 9.8 16.4 13.2 13 18 13 C 22.8 13 26.2 16.4 26.2 21.8 C 26.2 27.2 23.6 31.2 18 31.2 C 11.6 31.2 8.8 35.8 8.8 42.4 C 8.8 49 12.6 53 18 53 C 23.4 53 27.2 49 27.2 42.4 C 27.2 35.8 24.4 31.2 18 31.2',
  '9': 'M 12.2 50.6 C 14.5 52.5 16.5 53 18.8 53 C 24.6 53 27.2 44.8 27.2 31.2 C 27.2 18.8 23.6 13 17.8 13 C 12 13 8.8 17.6 8.8 25.2 C 8.8 32.6 12.4 37.2 17.8 37.2 C 22.6 37.2 25.8 33.6 26.8 28.4',
};

function randDigit(): string {
  return String(Math.floor(Math.random() * 10));
}

function formatMicros(micros: number): string {
  const safe = Math.max(0, Math.min(9_999_999, Math.round(micros)));
  const intPart = Math.floor(safe / 1_000_000);
  const fracPart = String(safe % 1_000_000).padStart(6, '0');
  return `${intPart}.${fracPart}`;
}

/**
 * 在当前两站点的变动率开区间 [rangeMinMicros, rangeMaxMicros] 内，
 * 围绕当前 3D 位置对应的基准变动率 baseMicros 做有界随机增减（均值回归随机游走），
 * 保证绝不超出相邻两个站点的变动率上下限。
 */
function stepBoundedDivergence(
  currentMicros: number,
  tel: WorldlineTelemetry
): number {
  const minBound = tel.rangeMinMicros;
  const maxBound = tel.rangeMaxMicros;
  if (maxBound <= minBound) return minBound;

  const span = maxBound - minBound;
  const base = Math.max(minBound, Math.min(maxBound, tel.baseMicros));
  // 跨大世界线区间（span 较大）限制在合理局部波段；同世界线两站之间按间距比例收束
  const maxLocalRadius = span > 10_000 ? 85 : 32;
  const localHalfBand = Math.max(4, Math.min(maxLocalRadius, Math.floor(span * 0.24)));

  const bandMin = Math.max(minBound, base - localHalfBand);
  const bandMax = Math.min(maxBound, base + localHalfBand);

  // 如果用户正在滑行且当前读数落后于新位置波段，先平滑追向当前插值基准
  let anchor = currentMicros;
  if (anchor < bandMin || anchor > bandMax) {
    anchor = Math.round(anchor + (base - anchor) * (tel.isMoving ? 0.55 : 0.4));
    anchor = Math.max(bandMin, Math.min(bandMax, anchor));
  }

  // 随机增减步长（移动中略活跃，停驻中途更细腻）
  const maxStep = tel.isMoving
    ? Math.max(3, Math.min(18, Math.floor(localHalfBand * 0.45)))
    : Math.max(1, Math.min(7, Math.floor(localHalfBand * 0.26)));
  const stepMag = 1 + Math.floor(Math.random() * maxStep);

  // 轻微均值回归偏向，使随机增减始终自然往复，不会长时间贴死单侧边界
  const bias = (base - anchor) / Math.max(1, localHalfBand);
  const probUp = Math.max(0.18, Math.min(0.82, 0.5 + bias * 0.3));
  const dir = Math.random() < probUp ? 1 : -1;

  let next = Math.max(bandMin, Math.min(bandMax, anchor + dir * stepMag));
  if (next === anchor && bandMax > bandMin) {
    next = anchor < bandMax ? anchor + 1 : anchor - 1;
  }

  return Math.max(minBound, Math.min(maxBound, next));
}

interface NixieBulbProps {
  char: string;
  index: number;
  isSurgingTube: boolean;
  isFlickeringTail: boolean;
  isSettledFlash: boolean;
}

const NixieBulb: React.FC<NixieBulbProps> = React.memo(
  ({ char, index, isSurgingTube, isFlickeringTail, isSettledFlash }) => {
    const isDot = char === '.';
    const pathD = !isDot ? (NIXIE_DIGIT_PATHS[char] ?? NIXIE_DIGIT_PATHS['0']) : '';

    return (
      <div
        className={`nixie-unit ${isDot ? 'nixie-unit--dot' : ''} ${
          isSurgingTube ? 'nixie-unit--surge' : ''
        } ${isFlickeringTail ? 'nixie-unit--active-tail' : ''} ${
          isSettledFlash ? 'nixie-unit--lock-flash' : ''
        }`}
        style={{ '--tube-idx': index } as React.CSSProperties}
      >
        {/* Crystal-clear borosilicate vacuum glass envelope */}
        <div className="nixie-glass">
          <span className="nixie-exhaust-pip" aria-hidden="true" />
          <span className="nixie-dome-meniscus" aria-hidden="true" />
          <span className="nixie-anode-mesh" aria-hidden="true" />
          <span className="nixie-localized-gas" aria-hidden="true" />

          <svg className="nixie-svg" viewBox="0 0 36 66" fill="none" aria-hidden="true">
            {/* Internal precision metallic hardware: top getter ring, mica disc, vertical anode rods & bottom cathode pins */}
            <g className="nixie-hardware">
              <ellipse cx="18" cy="8.2" rx={isDot ? 6.5 : 10.5} ry="1.7" />
              <line x1={isDot ? 11.2 : 6.2} y1="8.5" x2={isDot ? 11.2 : 6.2} y2="57.5" />
              <line x1={isDot ? 24.8 : 29.8} y1="8.5" x2={isDot ? 24.8 : 29.8} y2="57.5" />
              {/* Bottom ceramic wafer & slender metallic lead pins descending into socket */}
              <rect
                x={isDot ? 9.5 : 5.5}
                y="57.2"
                width={isDot ? 17 : 25}
                height="2.4"
                rx="0.9"
                className="nixie-wafer"
              />
              <line x1="11.5" y1="59.6" x2="11.5" y2="65.5" className="nixie-lead" />
              <line x1="15.8" y1="59.6" x2="15.8" y2="65.5" className="nixie-lead" />
              <line x1="20.2" y1="59.6" x2="20.2" y2="65.5" className="nixie-lead" />
              <line x1="24.5" y1="59.6" x2="24.5" y2="65.5" className="nixie-lead" />
            </g>

            {/* Unlit stacked dark metal cathode digits visible behind active glowing filament */}
            {!isDot && (
              <g className="nixie-ghost-stack">
                <path d={NIXIE_DIGIT_PATHS['8']} />
                <path d={NIXIE_DIGIT_PATHS['0']} />
                <path d={NIXIE_DIGIT_PATHS['5']} />
              </g>
            )}

            {/* Razor-thin glowing neon-argon plasma cathode filament */}
            {isDot ? (
              <g className="nixie-lit-group">
                <line
                  x1="18"
                  y1="49"
                  x2="18"
                  y2="57.5"
                  stroke="rgba(255, 136, 46, 0.28)"
                  strokeWidth="0.7"
                />
                <circle cx="18" cy="46.2" r="4.8" className="nixie-dot-aura" />
                <circle cx="18" cy="46.2" r="2.3" className="nixie-dot-mid" />
                <circle cx="18" cy="46.2" r="1.1" className="nixie-dot-core" />
              </g>
            ) : (
              <g className="nixie-lit-group">
                <path d={pathD} className="nixie-wire-aura" />
                <path d={pathD} className="nixie-wire-mid" />
                <path d={pathD} className="nixie-wire-core" />
              </g>
            )}
          </svg>

          {/* Razor-sharp borosilicate fresnel edge reflections */}
          <span className="nixie-glass-fresnel" aria-hidden="true" />
        </div>

        {/* Low-profile recessed dark bronze socket bezel */}
        <div className="nixie-socket-bezel" aria-hidden="true" />
      </div>
    );
  }
);

NixieBulb.displayName = 'NixieBulb';

/**
 * 精密硼硅玻璃 IN-18 辉光管世界线变动率仪（仅显示 8 支辉光管）：
 * - 未靠站（移动或中途停驻）期间：围绕当前位置基准变动率做有界随机增减波动，严格限定在前后相邻两个站点的变动率开区间内；抵达站点时稳固锁定。
 * - 跨越大型世界线分歧（origin ↔ α ↔ β ↔ γ）或启动随机跃迁：全 8 支辉光管触发高压 Reading Steiner 级联跳变并落定至目标区间/站点。
 */
export const FloatingDivergenceBar: React.FC<FloatingDivergenceBarProps> = ({
  telemetry,
  isReturning,
  isCharged,
  isSurging,
}) => {
  const [displayDigits, setDisplayDigits] = useState(telemetry.divergence);
  const [isMajorShift, setIsMajorShift] = useState(false);
  const [shiftPhase, setShiftPhase] = useState(0);
  const [lockFlash, setLockFlash] = useState(false);

  const prevFieldRef = useRef<WorldlineField>(telemetry.field);
  const prevSettledRef = useRef<boolean>(telemetry.isSettledAtStation);
  const currentMicrosRef = useRef<number>(telemetry.baseMicros);
  const shiftActiveRef = useRef(false);
  const shiftTimerRef = useRef<number | null>(null);
  const lockFlashTimerRef = useRef<number | null>(null);
  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;

  const triggerMajorShiftCascade = (extended = false) => {
    if (shiftTimerRef.current) window.clearInterval(shiftTimerRef.current);

    if (!isCharged) {
      currentMicrosRef.current = telemetryRef.current.baseMicros;
      setDisplayDigits(telemetryRef.current.divergence);
      return;
    }

    shiftActiveRef.current = true;
    setIsMajorShift(true);
    setShiftPhase(0);

    let tick = 0;
    const totalTicks = extended ? 24 : 18;

    shiftTimerRef.current = window.setInterval(() => {
      tick += 1;
      const curTel = telemetryRef.current;
      const landedMicros = curTel.isSettledAtStation
        ? curTel.baseMicros
        : stepBoundedDivergence(currentMicrosRef.current, curTel);
      const finalTarget = curTel.isSettledAtStation
        ? curTel.divergence
        : formatMicros(landedMicros);

      const lockProgress = Math.max(0, (tick - Math.floor(totalTicks * 0.42)) / (totalTicks * 0.58));
      const lockedUpTo = curTel.isSettledAtStation
        ? Math.floor(lockProgress * 8)
        : Math.min(5, Math.floor(lockProgress * 5.6));

      setShiftPhase(lockedUpTo);

      if (tick >= totalTicks) {
        if (shiftTimerRef.current) {
          window.clearInterval(shiftTimerRef.current);
          shiftTimerRef.current = null;
        }
        shiftActiveRef.current = false;
        setIsMajorShift(false);
        setShiftPhase(8);
        currentMicrosRef.current = landedMicros;
        setDisplayDigits(finalTarget);
        return;
      }

      if (extended) {
        // Random multiverse warp: cascade across the full worldline span [0.000001, 3.141999]
        const randFull = formatMicros(1 + Math.floor(Math.random() * 3_141_998));
        const nextChars = finalTarget.split('').map((ch, idx) => {
          if (ch === '.') return '.';
          if (idx < lockedUpTo) return ch;
          return randFull[idx] ?? randDigit();
        });
        setDisplayDigits(nextChars.join(''));
        return;
      }

      // Bounded worldline crossing cascade: every single intermediate reading stays strictly inside [rangeMinMicros, rangeMaxMicros]
      const lo = curTel.rangeMinMicros;
      const hi = curTel.rangeMaxMicros;
      if (hi > lo) {
        const progress = tick / totalTicks;
        const spread = Math.max(8, Math.round((hi - lo) * (1 - progress * 0.72)));
        const winLo = Math.max(lo, landedMicros - spread);
        const winHi = Math.min(hi, landedMicros + spread);
        const sample = winLo + Math.floor(Math.random() * Math.max(1, winHi - winLo + 1));
        setDisplayDigits(formatMicros(Math.max(lo, Math.min(hi, sample))));
      } else {
        setDisplayDigits(finalTarget);
      }
    }, 42);
  };

  useEffect(() => {
    if (telemetry.field !== prevFieldRef.current) {
      prevFieldRef.current = telemetry.field;
      triggerMajorShiftCascade(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telemetry.field, isCharged]);

  useEffect(() => {
    if (isSurging) {
      triggerMajorShiftCascade(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSurging]);

  useEffect(() => {
    const justSettled = telemetry.isSettledAtStation && !prevSettledRef.current;
    prevSettledRef.current = telemetry.isSettledAtStation;

    if (justSettled && isCharged) {
      setLockFlash(true);
      if (lockFlashTimerRef.current) window.clearTimeout(lockFlashTimerRef.current);
      lockFlashTimerRef.current = window.setTimeout(() => setLockFlash(false), 300);
    }
  }, [telemetry.isSettledAtStation, isCharged]);

  // Sync exact station value when settled or when reduced-motion/静默态 is active
  useEffect(() => {
    if (shiftActiveRef.current) return;
    if (telemetry.isSettledAtStation || !isCharged) {
      currentMicrosRef.current = telemetry.baseMicros;
      setDisplayDigits(telemetry.divergence);
    }
  }, [telemetry.divergence, telemetry.baseMicros, telemetry.isSettledAtStation, isCharged]);

  // Bounded random increment/decrement walk whenever NOT settled at a station (strictly between the two adjacent stations)
  useEffect(() => {
    if (telemetry.isSettledAtStation || !isCharged) {
      return undefined;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const curTel = telemetryRef.current;
      const delayMs = curTel.isMoving
        ? Math.max(52, Math.round(98 - curTel.speedNorm * 46))
        : 185;
      timerId = window.setTimeout(runTick, delayMs);
    };

    const runTick = () => {
      if (cancelled) return;
      const curTel = telemetryRef.current;
      if (curTel.isSettledAtStation) return;

      if (!shiftActiveRef.current) {
        const nextMicros = stepBoundedDivergence(currentMicrosRef.current, curTel);
        currentMicrosRef.current = nextMicros;
        setDisplayDigits(formatMicros(nextMicros));
      }
      scheduleNext();
    };

    runTick();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [telemetry.isSettledAtStation, isCharged]);

  useEffect(() => {
    return () => {
      if (shiftTimerRef.current) window.clearInterval(shiftTimerRef.current);
      if (lockFlashTimerRef.current) window.clearTimeout(lockFlashTimerRef.current);
    };
  }, []);

  const normalizedDigits =
    displayDigits.length === 8 ? displayDigits : telemetry.divergence.padEnd(8, '0').slice(0, 8);

  return (
    <aside
      className={`nixie-meter ${isMajorShift ? 'nixie-meter--shifting' : ''} ${
        telemetry.isSettledAtStation ? 'nixie-meter--settled' : 'nixie-meter--transit'
      } ${isReturning ? 'nixie-meter--returning' : ''}`}
      aria-label={`世界线变动率仪 ${normalizedDigits}`}
    >
      <div className="nixie-tube-row" role="status" aria-live="off">
        {normalizedDigits.split('').map((ch, idx) => (
          <NixieBulb
            key={idx}
            char={ch}
            index={idx}
            isSurgingTube={isMajorShift && idx >= shiftPhase}
            isFlickeringTail={!isMajorShift && !telemetry.isSettledAtStation && idx >= 5}
            isSettledFlash={lockFlash && idx >= 5}
          />
        ))}
      </div>

      {/* Ultra-slim precision machined dark brushed titanium & bronze instrument rail */}
      <div className="nixie-rail" aria-hidden="true">
        <span className="nixie-rail-specular" />
        <span className="nixie-rail-copper-trace" />
      </div>
    </aside>
  );
};
