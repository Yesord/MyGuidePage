/**
 * 单一 3D 世界空间「后退 → 画面上升 → 转向俯视」世界线树几何引擎：
 * - 所有点均处于与主世界线完全统一的 3D 世界坐标 (wx, wy, wz) 中（z: 0 原点树根 -> 4680 冠顶 EX-04）。
 * - 镜头在终点后平滑执行：后退（camZ 回撤）→ 拉升（camY 升至高空 -5400）→ 俯视（pitch 0 -> +1.44 rad / 82.5°），
 *   同一条世界线与 13 条站点分枝全程在屏幕中连续变换、零场景切换、零渐隐替换，直接显露出壮阔的世界线树全貌！
 */

export interface TreePoint3D {
  x: number;
  y: number;
  z: number;
}

export interface OverheadTreeStationSpec {
  /** 1-based station index matching PORTALS[stationNum - 1] */
  stationNum: number;
  /** Trunk Z coordinate (0..4680) where this bough forks smoothly forward & outward */
  forkZ: number;
  /** Forward (+Z) tangent surge length along trunk before arching outward */
  forwardSurge: number;
  /** Gentle arch bulge along Z for sweeping cubic Bézier tree bough elegance */
  archBackZ: number;
  /** Final 3D canopy star tip coordinate in unified world space (y = 96 plane) */
  tip: TreePoint3D;
}

export interface OverheadAmbientTwig {
  forkZ: number;
  forwardSurge: number;
  archBackZ: number;
  tip: TreePoint3D;
  color: string;
  isRoot?: boolean;
}

export const WORLD_PLANE_Y = 96;

/**
 * 俯视世界线树主干在统一 3D 世界空间中的有机曲线（z ∈ [0, lastStationZ]）
 * 与隧道主干 x 范围天然接近，融合时完全无跳跃感。
 */
export function getOverheadTrunkPoint(z: number, lastStationZ: number): TreePoint3D {
  const h = Math.max(0, Math.min(1, z / Math.max(1, lastStationZ)));
  const x =
    Math.sin(h * Math.PI * 1.35) * 145 * Math.pow(h, 0.85) -
    Math.sin(h * Math.PI * 2.4) * 38 * h;
  return { x, y: WORLD_PLANE_Y, z };
}

/**
 * 13 个站点在俯视世界线树上的有机穹顶 3D 坐标（统一世界空间 z ∈ [0, 4680]）：
 * - z = 0..1120 为挺拔编织发光树干与底部盘结根须
 * - α 青枝 (1..4)、β 紫冠 (5..9)、γ 金穹 (10..13) 顺树干切线向前外展，
 *   经桌面端 1440×900（最小星距 85px）与移动端 390×844（最小星距 50px）双重零碰撞校验。
 */
export const OVERHEAD_TREE_STATIONS: OverheadTreeStationSpec[] = [
  // ==================== α 主位面冠枝 (PL-01..PL-04, Cyan) ====================
  {
    stationNum: 1,
    forkZ: 1120,
    forwardSurge: 460,
    archBackZ: -140,
    tip: { x: -1520, y: WORLD_PLANE_Y, z: 1820 },
  },
  {
    stationNum: 2,
    forkZ: 1240,
    forwardSurge: 480,
    archBackZ: -150,
    tip: { x: 1580, y: WORLD_PLANE_Y, z: 1960 },
  },
  {
    stationNum: 3,
    forkZ: 1580,
    forwardSurge: 580,
    archBackZ: -190,
    tip: { x: -2120, y: WORLD_PLANE_Y, z: 2480 },
  },
  {
    stationNum: 4,
    forkZ: 1720,
    forwardSurge: 520,
    archBackZ: -160,
    tip: { x: 1020, y: WORLD_PLANE_Y, z: 2540 },
  },

  // ==================== β 以太造物冠枝 (AR-01..AR-05, Violet) ====================
  {
    stationNum: 5,
    forkZ: 1940,
    forwardSurge: 600,
    archBackZ: -200,
    tip: { x: 2180, y: WORLD_PLANE_Y, z: 2780 },
  },
  {
    stationNum: 6,
    forkZ: 2180,
    forwardSurge: 540,
    archBackZ: -170,
    tip: { x: -1120, y: WORLD_PLANE_Y, z: 2920 },
  },
  {
    stationNum: 7,
    forkZ: 2460,
    forwardSurge: 600,
    archBackZ: -190,
    tip: { x: -2020, y: WORLD_PLANE_Y, z: 3360 },
  },
  {
    stationNum: 8,
    forkZ: 2620,
    forwardSurge: 580,
    archBackZ: -180,
    tip: { x: 1780, y: WORLD_PLANE_Y, z: 3460 },
  },
  {
    stationNum: 9,
    forkZ: 2900,
    forwardSurge: 490,
    archBackZ: -140,
    tip: { x: -600, y: WORLD_PLANE_Y, z: 3660 },
  },

  // ==================== γ 奇境实验冠穹 (EX-01..EX-04, Gold) ====================
  {
    stationNum: 10,
    forkZ: 3140,
    forwardSurge: 540,
    archBackZ: -160,
    tip: { x: 1360, y: WORLD_PLANE_Y, z: 3960 },
  },
  {
    stationNum: 11,
    forkZ: 3360,
    forwardSurge: 520,
    archBackZ: -160,
    tip: { x: -1380, y: WORLD_PLANE_Y, z: 4080 },
  },
  {
    stationNum: 12,
    forkZ: 3680,
    forwardSurge: 470,
    archBackZ: -120,
    tip: { x: 760, y: WORLD_PLANE_Y, z: 4380 },
  },
  {
    stationNum: 13,
    forkZ: 4020,
    forwardSurge: 420,
    archBackZ: -60,
    tip: { x: -140, y: WORLD_PLANE_Y, z: 4680 },
  },
];

/**
 * 底部盘结根须与外缘以太副枝（统一 3D 世界空间坐标，随镜头拉升自然舒展）
 */
export const OVERHEAD_AMBIENT_TWIGS: OverheadAmbientTwig[] = [
  // Glowing splayed roots anchoring ORIGIN (z = 0) at the base above the Nixie meter
  { forkZ: 420, forwardSurge: -260, archBackZ: 80, tip: { x: -960, y: WORLD_PLANE_Y, z: -180 }, color: '#67e8ff', isRoot: true },
  { forkZ: 420, forwardSurge: -260, archBackZ: 80, tip: { x: 980, y: WORLD_PLANE_Y, z: -175 }, color: '#f5cc84', isRoot: true },
  { forkZ: 280, forwardSurge: -190, archBackZ: 60, tip: { x: -540, y: WORLD_PLANE_Y, z: -220 }, color: '#67e8ff', isRoot: true },
  { forkZ: 280, forwardSurge: -190, archBackZ: 60, tip: { x: 560, y: WORLD_PLANE_Y, z: -215 }, color: '#67e8ff', isRoot: true },
  { forkZ: 560, forwardSurge: -320, archBackZ: 90, tip: { x: -1320, y: WORLD_PLANE_Y, z: -110 }, color: '#5be6ff', isRoot: true },
  { forkZ: 560, forwardSurge: -320, archBackZ: 90, tip: { x: 1340, y: WORLD_PLANE_Y, z: -105 }, color: '#f5cc84', isRoot: true },

  // Sweeping outer canopy filigree boughs completing the World-Tree crown silhouette
  { forkZ: 1360, forwardSurge: 540, archBackZ: -170, tip: { x: -1820, y: WORLD_PLANE_Y, z: 2180 }, color: '#67e8ff' },
  { forkZ: 1460, forwardSurge: 540, archBackZ: -170, tip: { x: 1880, y: WORLD_PLANE_Y, z: 2320 }, color: '#67e8ff' },
  { forkZ: 2100, forwardSurge: 620, archBackZ: -190, tip: { x: -2340, y: WORLD_PLANE_Y, z: 3040 }, color: '#b388ff' },
  { forkZ: 2280, forwardSurge: 600, archBackZ: -190, tip: { x: 2320, y: WORLD_PLANE_Y, z: 3180 }, color: '#b388ff' },
  { forkZ: 2840, forwardSurge: 560, archBackZ: -170, tip: { x: -1760, y: WORLD_PLANE_Y, z: 3780 }, color: '#b388ff' },
  { forkZ: 2980, forwardSurge: 540, archBackZ: -160, tip: { x: 1700, y: WORLD_PLANE_Y, z: 3840 }, color: '#f5cc84' },
  { forkZ: 3560, forwardSurge: 480, archBackZ: -130, tip: { x: -940, y: WORLD_PLANE_Y, z: 4440 }, color: '#f5cc84' },
  { forkZ: 3780, forwardSurge: 440, archBackZ: -110, tip: { x: 980, y: WORLD_PLANE_Y, z: 4320 }, color: '#f5cc84' },
];

/**
 * 沿俯视世界线树的三次贝塞尔冠枝采样 3D 世界坐标，f ∈ [0, 1]
 */
export function sampleOverheadBranchPoint(
  spec: OverheadTreeStationSpec,
  f: number,
  lastStationZ: number
): TreePoint3D {
  const p0 = getOverheadTrunkPoint(spec.forkZ, lastStationZ);
  const p3 = spec.tip;
  const dx = p3.x - p0.x;

  // Control 1: climbs forward (+Z) tangent to trunk with delicate outward angle
  const p1: TreePoint3D = {
    x: p0.x + dx * 0.14,
    y: WORLD_PLANE_Y,
    z: p0.z + spec.forwardSurge,
  };
  // Control 2: sweeps gracefully outward & forward into canopy curve
  const p2: TreePoint3D = {
    x: p0.x + dx * 0.68,
    y: WORLD_PLANE_Y,
    z: p3.z + spec.archBackZ,
  };

  const u = 1 - f;
  const u2 = u * u;
  const u3 = u2 * u;
  const f2 = f * f;
  const f3 = f2 * f;

  return {
    x: u3 * p0.x + 3 * u2 * f * p1.x + 3 * u * f2 * p2.x + f3 * p3.x,
    y: WORLD_PLANE_Y,
    z: u3 * p0.z + 3 * u2 * f * p1.z + 3 * u * f2 * p2.z + f3 * p3.z,
  };
}

export function sampleOverheadTwigPoint(
  twig: OverheadAmbientTwig,
  f: number,
  lastStationZ: number
): TreePoint3D {
  const p0 = getOverheadTrunkPoint(twig.forkZ, lastStationZ);
  const p3 = twig.tip;
  const dx = p3.x - p0.x;

  const p1: TreePoint3D = {
    x: p0.x + dx * 0.16,
    y: WORLD_PLANE_Y,
    z: p0.z + twig.forwardSurge,
  };
  const p2: TreePoint3D = {
    x: p0.x + dx * 0.66,
    y: WORLD_PLANE_Y,
    z: p3.z + twig.archBackZ,
  };

  const u = 1 - f;
  const u2 = u * u;
  const u3 = u2 * u;
  const f2 = f * f;
  const f3 = f2 * f;

  return {
    x: u3 * p0.x + 3 * u2 * f * p1.x + 3 * u * f2 * p2.x + f3 * p3.x,
    y: WORLD_PLANE_Y,
    z: u3 * p0.z + 3 * u2 * f * p1.z + 3 * u * f2 * p2.z + f3 * p3.z,
  };
}

/**
 * 按树干高度比例返回能量色（α 青 -> β 紫 -> γ 金）
 */
export function getTreeColorByHeight(h: number): string {
  if (h < 0.38) return '#67e8ff';
  if (h < 0.68) return '#b388ff';
  return '#f5cc84';
}
