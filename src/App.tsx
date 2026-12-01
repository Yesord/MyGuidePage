import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChroniclePage } from './components/ChroniclePage';
import { CommandPalette } from './components/CommandPalette';
import { FloatingDivergenceBar } from './components/FloatingDivergenceBar';
import { FloatingSettingsButton } from './components/FloatingSettingsButton';
import { ClickSparkLayer } from './components/MotionPrimitives';
import { PortalGatewayStage } from './components/PortalGatewayStage';
import { QrModal } from './components/QrModal';
import { Worldline3DStage, type WorldlineTelemetry } from './components/Worldline3DStage';
import { PORTALS, type PortalArtworkId } from './data/portals';

type StageMode =
  | 'portal'
  | 'warping-in'
  | 'worldlines'
  | 'warping-out'
  | 'entering-chronicle'
  | 'chronicle'
  | 'leaving-chronicle';

const ORIGIN_TELEMETRY: WorldlineTelemetry = {
  stationIndex: 0,
  field: 'origin',
  divergence: '0.000000',
  isSettledAtStation: true,
  isMoving: false,
  speedNorm: 0,
  accent: '#67e8ff',
  continuousIndex: 0,
};

const FINAL_STATION = PORTALS[PORTALS.length - 1];
const TERMINUS_RETURN_TELEMETRY: WorldlineTelemetry = {
  stationIndex: PORTALS.length,
  field: FINAL_STATION.branch,
  divergence: FINAL_STATION.divergence,
  isSettledAtStation: true,
  isMoving: false,
  speedNorm: 0,
  accent: FINAL_STATION.accent,
  continuousIndex: PORTALS.length,
};

export const App: React.FC = () => {
  const [stageMode, setStageMode] = useState<StageMode>('portal');
  const [portalInitialApproach, setPortalInitialApproach] = useState(0);
  const [worldlinesInitialStation, setWorldlinesInitialStation] = useState(0);
  const [artworkId, setArtworkId] = useState<PortalArtworkId>('mps');
  const [isCharged, setIsCharged] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  // Continuous 3D worldline telemetry + imperative direct-jump command
  const [jumpCommand, setJumpCommand] = useState<{ stationIndex: number; seq: number } | null>(
    null
  );
  const [telemetry, setTelemetry] = useState<WorldlineTelemetry>(ORIGIN_TELEMETRY);
  const [isSurging, setIsSurging] = useState(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [qrState, setQrState] = useState<{ title: string; imgSrc: string } | null>(null);

  const chronicleReturnDestRef = useRef<'worldlines' | 'portal'>('worldlines');
  const entryTimerRef = useRef<number | null>(null);
  const returnTimerRef = useRef<number | null>(null);
  const chronicleTimerRef = useRef<number | null>(null);
  const autoExtendTimerRef = useRef<number | null>(null);
  const surgeTimerRef = useRef<number | null>(null);
  const jumpSeqRef = useRef(0);
  const lastWarpStationRef = useRef<number | null>(null);

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  const clearTransitionTimers = useCallback(() => {
    if (entryTimerRef.current) {
      window.clearTimeout(entryTimerRef.current);
      entryTimerRef.current = null;
    }
    if (returnTimerRef.current) {
      window.clearTimeout(returnTimerRef.current);
      returnTimerRef.current = null;
    }
    if (chronicleTimerRef.current) {
      window.clearTimeout(chronicleTimerRef.current);
      chronicleTimerRef.current = null;
    }
    if (autoExtendTimerRef.current) {
      window.clearTimeout(autoExtendTimerRef.current);
      autoExtendTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTransitionTimers();
      if (surgeTimerRef.current) window.clearTimeout(surgeTimerRef.current);
    };
  }, [clearTransitionTimers]);

  const triggerJump = useCallback((stationNum: number) => {
    const clamped = Math.max(0, Math.min(PORTALS.length, stationNum));
    jumpSeqRef.current += 1;
    setJumpCommand({ stationIndex: clamped, seq: jumpSeqRef.current });
  }, []);

  const handleEnterWorldlines = useCallback(
    (initialTarget = 1) => {
      if (stageMode !== 'portal') return;
      clearTransitionTimers();
      setIsSettingsOpen(false);
      setWorldlinesInitialStation(0);
      setJumpCommand(null);
      setTelemetry(ORIGIN_TELEMETRY);

      if (!isCharged) {
        setStageMode('worldlines');
        autoExtendTimerRef.current = window.setTimeout(() => {
          triggerJump(initialTarget);
        }, 180);
        return;
      }

      setStageMode('warping-in');
      entryTimerRef.current = window.setTimeout(() => {
        setStageMode('worldlines');
        autoExtendTimerRef.current = window.setTimeout(() => {
          triggerJump(initialTarget);
        }, 180);
      }, 1150);
    },
    [clearTransitionTimers, isCharged, stageMode, triggerJump]
  );

  const handleReturnToPortal = useCallback(() => {
    if (stageMode !== 'worldlines') return;
    clearTransitionTimers();
    setIsSettingsOpen(false);
    setIsPaletteOpen(false);
    setJumpCommand(null);

    if (!isCharged) {
      setPortalInitialApproach(1);
      setTelemetry(ORIGIN_TELEMETRY);
      setStageMode('portal');
      return;
    }

    setPortalInitialApproach(1);
    setStageMode('warping-out');
    returnTimerRef.current = window.setTimeout(() => {
      setTelemetry(ORIGIN_TELEMETRY);
      setStageMode('portal');
    }, 1220);
  }, [clearTransitionTimers, isCharged, stageMode]);

  /**
   * 抵达世界线最终段（EX-04 之后的终末星核）→ 丝滑进入独立「鹏洛客编年史」页面
   */
  const handleEnterChronicleFromTerminus = useCallback(() => {
    if (stageMode !== 'worldlines') return;
    clearTransitionTimers();
    chronicleReturnDestRef.current = 'worldlines';
    setIsSettingsOpen(false);
    setIsPaletteOpen(false);

    if (!isCharged) {
      setStageMode('chronicle');
      return;
    }

    setStageMode('entering-chronicle');
    chronicleTimerRef.current = window.setTimeout(() => {
      setStageMode('chronicle');
    }, 480);
  }, [clearTransitionTimers, isCharged, stageMode]);

  /**
   * 通过设置菜单 / Ctrl+K 直接进入独立「鹏洛客编年史」页面
   */
  const handleOpenChronicleDirect = useCallback(() => {
    if (stageMode === 'chronicle' || stageMode === 'entering-chronicle') return;
    clearTransitionTimers();
    chronicleReturnDestRef.current = stageMode === 'portal' ? 'portal' : 'worldlines';
    setIsSettingsOpen(false);
    setIsPaletteOpen(false);
    setStageMode('chronicle');
  }, [clearTransitionTimers, stageMode]);

  /**
   * 从独立编年史页面丝滑返回世界线末端（EX-04）或时空渡桥
   */
  const handleReturnFromChronicle = useCallback(() => {
    if (stageMode !== 'chronicle') return;
    clearTransitionTimers();
    setIsSettingsOpen(false);
    setIsPaletteOpen(false);
    const dest = chronicleReturnDestRef.current;

    if (dest === 'worldlines') {
      setWorldlinesInitialStation(PORTALS.length);
      setJumpCommand(null);
      setTelemetry(TERMINUS_RETURN_TELEMETRY);
    }

    if (!isCharged) {
      setStageMode(dest);
      return;
    }

    setStageMode('leaving-chronicle');
    chronicleTimerRef.current = window.setTimeout(() => {
      setStageMode(dest);
    }, 460);
  }, [clearTransitionTimers, isCharged, stageMode]);

  const handleFlyToStation = useCallback(
    (stationNum: number) => {
      const clamped = Math.max(0, Math.min(PORTALS.length, stationNum));
      if (stageMode === 'worldlines') {
        triggerJump(clamped);
        return;
      }
      if (stageMode === 'chronicle') {
        clearTransitionTimers();
        setWorldlinesInitialStation(clamped);
        setJumpCommand(null);
        setStageMode('worldlines');
        return;
      }
      if (stageMode === 'portal') {
        handleEnterWorldlines(clamped || 1);
      }
    },
    [clearTransitionTimers, handleEnterWorldlines, stageMode, triggerJump]
  );

  const handleActivateRandomWarp = useCallback(() => {
    const warpableIndices = PORTALS.map((item, i) => ({ item, stNum: i + 1 }))
      .filter((entry) => entry.item.warpable !== false)
      .map((entry) => entry.stNum);

    const pool =
      warpableIndices.length > 1
        ? warpableIndices.filter((idx) => idx !== lastWarpStationRef.current)
        : warpableIndices;

    const chosen = pool[Math.floor(Math.random() * pool.length)] ?? 1;
    lastWarpStationRef.current = chosen;

    if (stageMode === 'chronicle') {
      clearTransitionTimers();
      setWorldlinesInitialStation(chosen);
      setJumpCommand(null);
      setStageMode('worldlines');
      return;
    }

    if (stageMode !== 'worldlines') {
      if (stageMode === 'portal') handleEnterWorldlines(chosen);
      return;
    }

    setIsSurging(true);
    triggerJump(chosen);
    if (surgeTimerRef.current) window.clearTimeout(surgeTimerRef.current);
    surgeTimerRef.current = window.setTimeout(() => {
      setIsSurging(false);
    }, 1150);
  }, [clearTransitionTimers, handleEnterWorldlines, stageMode, triggerJump]);

  // Global keyboard shortcuts: Ctrl+K / Cmd+K / '/' opens Search Library
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsSettingsOpen(false);
        setIsPaletteOpen((prev) => !prev);
        return;
      }

      if (
        event.key === '/' &&
        (stageMode === 'worldlines' || stageMode === 'chronicle') &&
        !isPaletteOpen &&
        !qrState &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        event.preventDefault();
        setIsSettingsOpen(false);
        setIsPaletteOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stageMode, isPaletteOpen, qrState]);

  const isUiBlocked = isSettingsOpen || isPaletteOpen || Boolean(qrState);
  const showPortalStage =
    stageMode === 'portal' ||
    stageMode === 'warping-in' ||
    stageMode === 'warping-out' ||
    (stageMode === 'leaving-chronicle' && chronicleReturnDestRef.current === 'portal');
  const showWorldlinesStage =
    stageMode === 'warping-in' ||
    stageMode === 'worldlines' ||
    stageMode === 'warping-out' ||
    stageMode === 'entering-chronicle' ||
    (stageMode === 'leaving-chronicle' && chronicleReturnDestRef.current === 'worldlines');
  const showNixieMeter =
    stageMode === 'worldlines' ||
    stageMode === 'warping-out' ||
    stageMode === 'entering-chronicle';
  const showChroniclePage = stageMode === 'chronicle' || stageMode === 'leaving-chronicle';

  return (
    <div id="top" className="page-shell">
      <ClickSparkLayer enabled={isCharged} />

      {/* Layer A (Base): Continuous Free-Scroll 3D Worldline Space */}
      {showWorldlinesStage && (
        <div className="worldlines-shell">
          <Worldline3DStage
            initialStationIndex={worldlinesInitialStation}
            jumpCommand={jumpCommand}
            isCharged={isCharged}
            isSurging={isSurging}
            isEntering={stageMode === 'warping-in'}
            isReturning={stageMode === 'warping-out'}
            isEnteringChronicle={stageMode === 'entering-chronicle'}
            isUiBlocked={isUiBlocked}
            onTelemetryChange={setTelemetry}
            onReturnToPortal={handleReturnToPortal}
            onEnterChronicle={handleEnterChronicleFromTerminus}
          />

          {showNixieMeter && (
            <FloatingDivergenceBar
              telemetry={telemetry}
              isReturning={stageMode === 'warping-out' || stageMode === 'entering-chronicle'}
              isCharged={isCharged}
              isSurging={isSurging}
            />
          )}
        </div>
      )}

      {/* Layer B (Overlay): Pure 2K Living MTG Oil-Painting Portal */}
      {showPortalStage && (
        <PortalGatewayStage
          artworkId={artworkId}
          initialApproach={portalInitialApproach}
          isCharged={isCharged}
          isWarpingIn={stageMode === 'warping-in'}
          isEmerging={stageMode === 'warping-out'}
          isUiBlocked={isUiBlocked}
          onEnterWorldlines={() => handleEnterWorldlines(1)}
        />
      )}

      {/* Layer C (Worldline Terminus): Dedicated Full-Screen Planeswalker Chronicle Page */}
      {showChroniclePage && (
        <ChroniclePage
          isLeaving={stageMode === 'leaving-chronicle'}
          returnLabel={
            chronicleReturnDestRef.current === 'portal' ? '返回时空渡桥' : '返回世界线末端'
          }
          isUiBlocked={isUiBlocked}
          onReturn={handleReturnFromChronicle}
          onOpenQr={(title, imgSrc) => setQrState({ title, imgSrc })}
        />
      )}

      {/* Persistent Bottom-Right Icon-Only Floating Settings Control */}
      <FloatingSettingsButton
        isOpen={isSettingsOpen}
        inWorldlines={stageMode === 'worldlines' || stageMode === 'chronicle'}
        artworkId={artworkId}
        isCharged={isCharged}
        onToggleOpen={() => setIsSettingsOpen((prev) => !prev)}
        onClose={() => setIsSettingsOpen(false)}
        onChangeArtwork={setArtworkId}
        onToggleCharged={() => setIsCharged((prev) => !prev)}
        onToggleScene={() => {
          if (stageMode === 'worldlines') handleReturnToPortal();
          else if (stageMode === 'chronicle') {
            chronicleReturnDestRef.current = 'portal';
            handleReturnFromChronicle();
          } else if (stageMode === 'portal') handleEnterWorldlines(1);
        }}
        onOpenSearch={() => setIsPaletteOpen(true)}
        onActivateRandomWarp={handleActivateRandomWarp}
        onOpenChronicle={handleOpenChronicleDirect}
        onOpenQr={(title, imgSrc) => setQrState({ title, imgSrc })}
      />

      {/* Modals */}
      <CommandPalette
        isOpen={isPaletteOpen}
        isCharged={isCharged}
        onClose={() => setIsPaletteOpen(false)}
        onActivateBridge={handleActivateRandomWarp}
        onToggleCharged={() => setIsCharged((prev) => !prev)}
        onOpenChronicle={handleOpenChronicleDirect}
        onFocusStation={handleFlyToStation}
      />

      {qrState && (
        <QrModal
          title={qrState.title}
          imgSrc={qrState.imgSrc}
          onClose={() => setQrState(null)}
        />
      )}
    </div>
  );
};

export default App;
