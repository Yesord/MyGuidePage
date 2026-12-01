import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChronicleDrawer } from './components/ChronicleDrawer';
import { CommandPalette } from './components/CommandPalette';
import { FloatingDivergenceBar } from './components/FloatingDivergenceBar';
import { FloatingSettingsButton } from './components/FloatingSettingsButton';
import { ClickSparkLayer } from './components/MotionPrimitives';
import { PortalGatewayStage } from './components/PortalGatewayStage';
import { QrModal } from './components/QrModal';
import { Worldline3DStage, type WorldlineTelemetry } from './components/Worldline3DStage';
import { PORTALS, type PortalArtworkId } from './data/portals';

type StageMode = 'portal' | 'warping-in' | 'worldlines' | 'warping-out';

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

export const App: React.FC = () => {
  const [stageMode, setStageMode] = useState<StageMode>('portal');
  const [portalInitialApproach, setPortalInitialApproach] = useState(0);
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
  const [isChronicleOpen, setIsChronicleOpen] = useState(false);
  const [qrState, setQrState] = useState<{ title: string; imgSrc: string } | null>(null);

  const entryTimerRef = useRef<number | null>(null);
  const returnTimerRef = useRef<number | null>(null);
  const autoExtendTimerRef = useRef<number | null>(null);
  const surgeTimerRef = useRef<number | null>(null);
  const jumpSeqRef = useRef(0);
  const lastWarpStationRef = useRef<number | null>(null);

  // Fullscreen spatial canvas app: keep body overflow locked cleanly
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

  /**
   * 零闪断双层同步穿入时空渡桥：
   * - warping-in (1140ms): Worldline3DStage 立即在底层挂载并缓缓推近原点星点；
   *   PortalGatewayStage 顶层 GPU 径向动态模糊 + 液态金青次元光圈从门心敞开直通 3D 星空；
   * - 1140ms 后光圈已 100% 透明，静默卸除门层并自然升起底部辉光管，随即由原点延申至首站！
   */
  const handleEnterWorldlines = useCallback(
    (initialTarget = 1) => {
      if (stageMode !== 'portal') return;
      clearTransitionTimers();
      setIsSettingsOpen(false);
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

  /**
   * 零闪断双层同步丝滑退回时空渡桥：
   * - warping-out (1220ms): Worldline3DStage 留在底层丝滑倒飞并收拢辉光管；
   *   PortalGatewayStage 顶层携同步缓存的 2K 油画纹理从 100% 透明起步，液态金青次元光圈从四周向原点星点收束，
   *   平滑拉回至完整 2K 油画渡桥后于 1220ms 静默卸除世界线层（零白屏、零切帧）！
   */
  const handleReturnToPortal = useCallback(() => {
    if (stageMode !== 'worldlines') return;
    clearTransitionTimers();
    setIsSettingsOpen(false);
    setIsPaletteOpen(false);
    setIsChronicleOpen(false);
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

  const handleFlyToStation = useCallback(
    (stationNum: number) => {
      const clamped = Math.max(0, Math.min(PORTALS.length, stationNum));
      if (stageMode === 'worldlines') {
        triggerJump(clamped);
        return;
      }
      if (stageMode === 'portal') {
        handleEnterWorldlines(clamped || 1);
      }
    },
    [handleEnterWorldlines, stageMode, triggerJump]
  );

  /**
   * 致敬万智牌时空渡桥 {8}, {T} 启动异能：
   * 启动加速延申，将 3D 世界线高速推进至随机位面节点并展开内容
   */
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
  }, [handleEnterWorldlines, stageMode, triggerJump]);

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
        stageMode === 'worldlines' &&
        !isPaletteOpen &&
        !isChronicleOpen &&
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
  }, [stageMode, isPaletteOpen, isChronicleOpen, qrState]);

  const isUiBlocked = isSettingsOpen || isPaletteOpen || isChronicleOpen || Boolean(qrState);
  const showPortalStage =
    stageMode === 'portal' || stageMode === 'warping-in' || stageMode === 'warping-out';
  const showWorldlinesStage =
    stageMode === 'warping-in' || stageMode === 'worldlines' || stageMode === 'warping-out';
  const showNixieMeter = stageMode === 'worldlines' || stageMode === 'warping-out';

  return (
    <div id="top" className="page-shell">
      <ClickSparkLayer enabled={isCharged} />

      {/* Layer A (Base): Continuous Free-Scroll 3D Worldline Space — pre-mounted underneath during portal transitions */}
      {showWorldlinesStage && (
        <div className="worldlines-shell">
          <Worldline3DStage
            jumpCommand={jumpCommand}
            isCharged={isCharged}
            isSurging={isSurging}
            isEntering={stageMode === 'warping-in'}
            isReturning={stageMode === 'warping-out'}
            isUiBlocked={isUiBlocked}
            onTelemetryChange={setTelemetry}
            onReturnToPortal={handleReturnToPortal}
          />

          {showNixieMeter && (
            <FloatingDivergenceBar
              telemetry={telemetry}
              isReturning={stageMode === 'warping-out'}
              isCharged={isCharged}
              isSurging={isSurging}
            />
          )}
        </div>
      )}

      {/* Layer B (Overlay): Pure 2K Living MTG Oil-Painting Portal with Far-Vista Approach & Dimensional Aperture */}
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

      {/* Persistent Bottom-Right Icon-Only Floating Settings Control */}
      <FloatingSettingsButton
        isOpen={isSettingsOpen}
        inWorldlines={stageMode === 'worldlines'}
        artworkId={artworkId}
        isCharged={isCharged}
        onToggleOpen={() => setIsSettingsOpen((prev) => !prev)}
        onClose={() => setIsSettingsOpen(false)}
        onChangeArtwork={setArtworkId}
        onToggleCharged={() => setIsCharged((prev) => !prev)}
        onToggleScene={() => {
          if (stageMode === 'worldlines') handleReturnToPortal();
          else if (stageMode === 'portal') handleEnterWorldlines(1);
        }}
        onOpenSearch={() => setIsPaletteOpen(true)}
        onActivateRandomWarp={handleActivateRandomWarp}
        onOpenChronicle={() => setIsChronicleOpen(true)}
        onOpenQr={(title, imgSrc) => setQrState({ title, imgSrc })}
      />

      {/* Modals & Drawers */}
      <CommandPalette
        isOpen={isPaletteOpen}
        isCharged={isCharged}
        onClose={() => setIsPaletteOpen(false)}
        onActivateBridge={handleActivateRandomWarp}
        onToggleCharged={() => setIsCharged((prev) => !prev)}
        onOpenChronicle={() => setIsChronicleOpen(true)}
        onFocusStation={handleFlyToStation}
      />

      <ChronicleDrawer
        isOpen={isChronicleOpen}
        onClose={() => setIsChronicleOpen(false)}
        onOpenQr={(title, imgSrc) => setQrState({ title, imgSrc })}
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
