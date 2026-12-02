/**
 * 仰视视角（Low-Angle Looking-Up）3D 世界线树几何、投影与根部脉冲引擎：
 * - 根部（h = 0）盘结于屏幕下方中央（紧贴辉光管上方），粗壮发光主干向上昂然拔起，
 *   以真实 3D 透视深度（z: 420 -> 960）呈现站在巨树之下仰望星穹树冠的壮阔透视感。
 * - 所有冠枝均采用「主干切线上扬 → 优雅外展舒展」的三次贝塞尔曲线（Cubic Bézier），
 *   彻底告别生硬鱼骨直线，呈现世界树（Yggdrasil）般的有机穹顶树冠轮廓。
 * - 13 个站点化作 α（青）/ β（紫）/ γ（金）三大冠层的璀璨亮星，
 *   坐标经过桌面端（1440×900）与移动端（390×844）双重零碰撞校验。
 */

export interface TreePoint3D {
  x: number;
  y: number;
  z: number;
}

export interface TreeStationSpec {
  /** 1-based station index matching PORTALS[stationNum - 1] */
  stationNum: number;
  /** Height fraction along main trunk where this bough forks off smoothly upward (0..1) */
  forkH: number;
  /** How steeply the bough climbs upward along the trunk tangent before sweeping outward */
  riseHeight: number;
  /** Outward arching bulge factor for cubic Bézier elegance */
  archLift: number;
  /** Final 3D bright-star canopy tip coordinate */
  tip: TreePoint3D;
}

export interface TreeProjectedPt {
  x: number;
  y: number;
  scale: number;
  dz: number;
}

export interface TreeSubTwig {
  forkH: number;
  riseHeight: number;
  archLift: number;
  tip: TreePoint3D;
  color: string;
  isRoot?: boolean;
}

/**
 * 主树干 3D 有机曲线：h = 0 为底部根核，h = 1 为星穹冠顶
 */
export function getTreeTrunkPoint(h: number): TreePoint3D {
  const t = Math.max(-0.08, Math.min(1.04, h));
  // 下部树干稳健上挺，中上部如古树般优雅微曲舒展
  const sway =
    Math.sin(t * Math.PI * 1.35) * 28 * Math.pow(Math.max(0, t), 1.15) -
    Math.sin(t * Math.PI * 2.4) * 8 * Math.max(0, t);
  const y = 162 - t * 745;
  const z = 425 + t * 535;
  return { x: sway, y, z };
}

/**
 * 13 个站点在仰视世界线树上的有机穹顶分布（所有枝干均从主干顺切线上扬舒展成树冠）
 */
export const TREE_STATION_SPECS: TreeStationSpec[] = [
  // ==================== α 主位面冠枝 (PL-01..PL-04, Cyan, 下冠宽展主枝) ====================
  {
    stationNum: 1,
    forkH: 0.24,
    riseHeight: 92,
    archLift: 34,
    tip: { x: -248, y: -92, z: 590 },
  },
  {
    stationNum: 2,
    forkH: 0.27,
    riseHeight: 98,
    archLift: 36,
    tip: { x: 258, y: -116, z: 605 },
  },
  {
    stationNum: 3,
    forkH: 0.34,
    riseHeight: 112,
    archLift: 44,
    tip: { x: -344, y: -214, z: 670 },
  },
  {
    stationNum: 4,
    forkH: 0.37,
    riseHeight: 102,
    archLift: 38,
    tip: { x: 162, y: -228, z: 680 },
  },

  // ==================== β 以太造物冠枝 (AR-01..AR-05, Violet, 中冠丰盈穹枝) ====================
  {
    stationNum: 5,
    forkH: 0.42,
    riseHeight: 118,
    archLift: 46,
    tip: { x: 354, y: -268, z: 715 },
  },
  {
    stationNum: 6,
    forkH: 0.47,
    riseHeight: 106,
    archLift: 40,
    tip: { x: -178, y: -292, z: 735 },
  },
  {
    stationNum: 7,
    forkH: 0.53,
    riseHeight: 116,
    archLift: 44,
    tip: { x: -322, y: -368, z: 785 },
  },
  {
    stationNum: 8,
    forkH: 0.56,
    riseHeight: 114,
    archLift: 42,
    tip: { x: 288, y: -386, z: 805 },
  },
  {
    stationNum: 9,
    forkH: 0.62,
    riseHeight: 96,
    archLift: 32,
    tip: { x: -92, y: -422, z: 830 },
  },

  // ==================== γ 奇境实验冠穹 (EX-01..EX-04, Gold, 苍穹金冠华盖) ====================
  {
    stationNum: 10,
    forkH: 0.67,
    riseHeight: 104,
    archLift: 36,
    tip: { x: 212, y: -474, z: 872 },
  },
  {
    stationNum: 11,
    forkH: 0.72,
    riseHeight: 102,
    archLift: 36,
    tip: { x: -214, y: -494, z: 892 },
  },
  {
    stationNum: 12,
    forkH: 0.79,
    riseHeight: 90,
    archLift: 28,
    tip: { x: 116, y: -548, z: 932 },
  },
  {
    stationNum: 13,
    forkH: 0.86,
    riseHeight: 74,
    archLift: 16,
    tip: { x: -24, y: -592, z: 965 },
  },
];

/**
 * 盘结根须与树冠外缘轻盈以太副枝（勾勒苍穹巨树自然丰满的树冠轮廓）
 */
export const TREE_AMBIENT_TWIGS: TreeSubTwig[] = [
  // Organic braided glowing roots gripping the dark floor above Nixie tubes
  { forkH: 0.09, riseHeight: -36, archLift: -10, tip: { x: -168, y: 184, z: 406 }, color: '#67e8ff', isRoot: true },
  { forkH: 0.09, riseHeight: -36, archLift: -10, tip: { x: 172, y: 182, z: 408 }, color: '#f5cc84', isRoot: true },
  { forkH: 0.06, riseHeight: -26, archLift: -6, tip: { x: -96, y: 190, z: 398 }, color: '#67e8ff', isRoot: true },
  { forkH: 0.06, riseHeight: -26, archLift: -6, tip: { x: 98, y: 189, z: 400 }, color: '#67e8ff', isRoot: true },
  { forkH: 0.12, riseHeight: -44, archLift: -12, tip: { x: -224, y: 176, z: 422 }, color: '#5be6ff', isRoot: true },
  { forkH: 0.12, riseHeight: -44, archLift: -12, tip: { x: 228, y: 174, z: 424 }, color: '#f5cc84', isRoot: true },

  // Sweeping secondary canopy filigree boughs filling out the cosmic dome silhouette
  { forkH: 0.29, riseHeight: 110, archLift: 40, tip: { x: -292, y: -154, z: 635 }, color: '#67e8ff' },
  { forkH: 0.31, riseHeight: 108, archLift: 40, tip: { x: 306, y: -182, z: 655 }, color: '#67e8ff' },
  { forkH: 0.45, riseHeight: 120, archLift: 46, tip: { x: -376, y: -302, z: 745 }, color: '#b388ff' },
  { forkH: 0.49, riseHeight: 118, archLift: 46, tip: { x: 374, y: -334, z: 765 }, color: '#b388ff' },
  { forkH: 0.61, riseHeight: 112, archLift: 42, tip: { x: -286, y: -444, z: 850 }, color: '#b388ff' },
  { forkH: 0.64, riseHeight: 108, archLift: 40, tip: { x: 274, y: -454, z: 858 }, color: '#f5cc84' },
  { forkH: 0.76, riseHeight: 96, archLift: 32, tip: { x: -148, y: -552, z: 932 }, color: '#f5cc84' },
  { forkH: 0.81, riseHeight: 88, archLift: 28, tip: { x: 158, y: -532, z: 922 }, color: '#f5cc84' },
];

/**
 * 沿指定冠枝（三次贝塞尔曲线 Cubic Bézier）采样 3D 点，f ∈ [0, 1]：
 * - P0 -> P1 紧贴主干切线向上攀升（自然树杈夹角，告别水平硬折）
 * - P1 -> P2 -> P3 如真实巨树枝干般优美外展上扬至星穹梢端
 */
export function sampleTreeBranchPoint(spec: TreeStationSpec, f: number): TreePoint3D {
  const p0 = getTreeTrunkPoint(spec.forkH);
  const p3 = spec.tip;
  const dx = p3.x - p0.x;
  const dz = p3.z - p0.z;

  // Control 1: climbs steeply upward tangent to the main trunk with gentle outward lean
  const p1: TreePoint3D = {
    x: p0.x + dx * 0.14,
    y: p0.y - spec.riseHeight,
    z: p0.z + dz * 0.36,
  };
  // Control 2: arches gracefully outward & slightly upward to form a sweeping tree bough
  const p2: TreePoint3D = {
    x: p0.x + dx * 0.68,
    y: p3.y + spec.archLift,
    z: p0.z + dz * 0.78,
  };

  const u = 1 - f;
  const u2 = u * u;
  const u3 = u2 * u;
  const f2 = f * f;
  const f3 = f2 * f;

  return {
    x: u3 * p0.x + 3 * u2 * f * p1.x + 3 * u * f2 * p2.x + f3 * p3.x,
    y: u3 * p0.y + 3 * u2 * f * p1.y + 3 * u * f2 * p2.y + f3 * p3.y,
    z: u3 * p0.z + 3 * u2 * f * p1.z + 3 * u * f2 * p2.z + f3 * p3.z,
  };
}

export function sampleAmbientTwigPoint(twig: TreeSubTwig, f: number): TreePoint3D {
  const p0 = getTreeTrunkPoint(twig.forkH);
  const p3 = twig.tip;
  const dx = p3.x - p0.x;
  const dz = p3.z - p0.z;

  const p1: TreePoint3D = twig.isRoot
    ? {
        x: p0.x + dx * 0.16,
        y: p0.y + Math.abs(twig.riseHeight) * 0.85,
        z: p0.z + dz * 0.35,
      }
    : {
        x: p0.x + dx * 0.15,
        y: p0.y - twig.riseHeight,
        z: p0.z + dz * 0.36,
      };

  const p2: TreePoint3D = twig.isRoot
    ? {
        x: p0.x + dx * 0.62,
        y: p3.y - 6,
        z: p0.z + dz * 0.78,
      }
    : {
        x: p0.x + dx * 0.68,
        y: p3.y + twig.archLift,
        z: p0.z + dz * 0.8,
      };

  const u = 1 - f;
  const u2 = u * u;
  const u3 = u2 * u;
  const f2 = f * f;
  const f3 = f2 * f;

  return {
    x: u3 * p0.x + 3 * u2 * f * p1.x + 3 * u * f2 * p2.x + f3 * p3.x,
    y: u3 * p0.y + 3 * u2 * f * p1.y + 3 * u * f2 * p2.y + f3 * p3.y,
    z: u3 * p0.z + 3 * u2 * f * p1.z + 3 * u * f2 * p2.z + f3 * p3.z,
  };
}

/**
 * 根据树干高度返回世界线树对应区段的以太能量色（α 青 -> β 紫 -> γ 金）
 */
export function getTreeColorByHeight(h: number): string {
  if (h < 0.38) return '#67e8ff';
  if (h < 0.68) return '#b388ff';
  return '#f5cc84';
}

/**
 * 将世界线树 3D 点投影到屏幕坐标（真实低机位仰视透视 + 3D 仰角翻转旋转 + 桌面/移动端适配）
 */
export function projectTreePoint(
  pt: TreePoint3D,
  width: number,
  height: number,
  pointerX: number,
  pointerY: number,
  fovBoost = 0,
  flipPitch = 0
): TreeProjectedPt {
  const isMobile = width <= 680;
  // 窄屏竖屏下压缩横向枝展，确保 13 颗亮星完整落在手机屏幕之内
  const xSpread = width < 880 ? Math.max(0.39, (width - 54) / 800) : 1;
  // 按视口高度微调垂直跨度，保证根部位于辉光管上方、冠顶位于星穹顶部留白之下
  const availH = Math.max(460, height - (isMobile ? 165 : 175));
  const yScale = Math.min(1.06, Math.max(0.68, availH / 715));

  let rx3 = pt.x;
  let ry3 = pt.y;
  let rz3 = pt.z;

  if (Math.abs(flipPitch) > 0.0005) {
    const pivotY = 162;
    const pivotZ = 425;
    const relY = ry3 - pivotY;
    const relZ = rz3 - pivotZ;
    const cosP = Math.cos(flipPitch);
    const sinP = Math.sin(flipPitch);
    ry3 = pivotY + relY * cosP - relZ * sinP;
    rz3 = pivotZ + relY * sinP + relZ * cosP;
  }

  const fov = (isMobile ? 620 : 695) + fovBoost;
  const dz = Math.max(120, rz3);
  const scale = fov / dz;

  // 轻微仰视环绕视差：随鼠标滑动产生仿佛置身树下仰望的立体深度
  const parallaxFactor = Math.max(0.35, (dz - 350) / 560);
  const px = rx3 * xSpread - pointerX * 26 * parallaxFactor;
  const py = ry3 * yScale - pointerY * 14 * parallaxFactor;

  const centerY = height * (isMobile ? 0.575 : 0.565);

  return {
    x: width * 0.5 + px * scale,
    y: centerY + py * scale,
    scale: scale * (isMobile ? 0.84 : 1),
    dz,
  };
}
