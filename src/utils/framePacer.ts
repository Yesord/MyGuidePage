/**
 * 自适应 30–60 FPS 帧率控制器（兼顾 120Hz/144Hz/240Hz 高刷屏与轻薄本能耗）：
 * - 交互 / 滚动 / 过渡动画期间：最高锁定 60 FPS（消除高刷屏 144Hz 过载渲染）
 * - 静置观景期间（超过 1.2s 无交互）：平滑降频至约 36 FPS（稳定落在 30–60 FPS 舒适区间）
 * - 页面切至后台标签页（document.hidden）：暂停绘制（0 FPS）
 * - 配合 dtScale 与 dampLerp 保证 30~60 FPS 任意帧率下物理速度与动画时长完全一致
 */

// 15.17ms cleanly hits every vsync on 60Hz (immune to ±1.4ms DWM jitter),
// every 2nd on 120Hz (60fps), every 3rd on 144Hz (48fps) & 165Hz (55fps), every 4th on 240Hz (60fps).
const ACTIVE_INTERVAL_MS = 15.17;
// 26.5ms cleanly paces idle to 30fps (60/90/120Hz), 36fps (144Hz), 33fps (165Hz), 34fps (240Hz).
const IDLE_INTERVAL_MS = 26.5;
const IDLE_GRACE_MS = 1200;

export class AdaptiveFramePacer {
  private lastRenderTime = 0;
  private lastActiveTime = 0;

  constructor(now = performance.now()) {
    this.lastRenderTime = now - ACTIVE_INTERVAL_MS;
    this.lastActiveTime = now;
  }

  markActive(now = performance.now()) {
    this.lastActiveTime = now;
  }

  /**
   * Returns whether this rAF callback should render a frame, along with
   * frame-rate independent delta scaling (`dtScale = 1.0` at 60 FPS, `~1.67` at 36 FPS).
   */
  step(now: number, isActive: boolean): { shouldDraw: boolean; dtMs: number; dtScale: number } {
    if (typeof document !== 'undefined' && document.hidden) {
      this.lastRenderTime = now;
      return { shouldDraw: false, dtMs: 0, dtScale: 1 };
    }

    if (isActive) {
      this.lastActiveTime = now;
    }

    const inActiveWindow = isActive || now - this.lastActiveTime < IDLE_GRACE_MS;
    const minInterval = inActiveWindow ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
    const elapsed = now - this.lastRenderTime;

    if (elapsed < minInterval) {
      return { shouldDraw: false, dtMs: 0, dtScale: 1 };
    }

    this.lastRenderTime = now;
    // Clamp dtMs to <= 50ms so returning from background tab never causes a physics teleport
    const clampedDt = Math.min(50, Math.max(8, elapsed));
    return {
      shouldDraw: true,
      dtMs: clampedDt,
      dtScale: clampedDt / 16.6667,
    };
  }
}

/**
 * 帧率无关阻尼插值因子：在 30fps / 36fps / 60fps 下得到完全一致的物理缓动曲线
 */
export function dampLerp(rateAt60Fps: number, dtScale: number): number {
  return 1 - Math.pow(1 - rateAt60Fps, dtScale);
}
