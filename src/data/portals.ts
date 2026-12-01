export type PortalCategoryId = 'all' | 'site' | 'function' | 'project';

export type WorldlineBranchKey = 'alpha' | 'beta' | 'gamma';

export type PortalArtworkId = 'mps' | 'aer';

export type PortalIconKey =
  | 'home'
  | 'code'
  | 'book'
  | 'heart'
  | 'image'
  | 'film'
  | 'music'
  | 'palette'
  | 'terminal'
  | 'gamepad'
  | 'cpu'
  | 'route'
  | 'sparkles'
  | 'camera';

export type PortalStatus = 'online' | 'subsite' | 'wip';

export interface PortalArtworkConfig {
  id: PortalArtworkId;
  shortLabel: string;
  title: string;
  artist: string;
  setCode: string;
  imageSrc: string;
  portalCenter: [number, number];
  portalRadius: number;
  primaryRgb: [number, number, number];
  secondaryRgb: [number, number, number];
  flavorQuote: string;
  flavorCredit: string;
}

export interface PortalItem {
  id: string;
  /** 位面坐标编号，如 PL-01 / AR-01 / EX-01 */
  code: string;
  /** 世界线分歧归属 */
  branch: WorldlineBranchKey;
  /** 世界线变动率（如 1.048596） */
  divergence: string;
  title: string;
  subtitle: string;
  description: string;
  url: string;
  /** 世界线抵达该站点时，页面背景淡入展示的实景/主题图片 */
  backdropImage: string;
  category: Exclude<PortalCategoryId, 'all'>;
  icon: PortalIconKey;
  /** 悬停/抵达时传递至世界线与变动率仪的共振色 */
  accent: string;
  status: PortalStatus;
  tags: string[];
  /** 是否可被随机跃迁抽中（占位项设为 false） */
  warpable?: boolean;
}

export interface PortalCategoryMeta {
  id: PortalCategoryId;
  branch?: WorldlineBranchKey;
  greek?: string;
  divergenceBand?: string;
  branchColor?: string;
  label: string;
  enLabel: string;
  subtitle: string;
}

export interface TimelineMilestone {
  date: string;
  event: string;
  highlight?: boolean;
}

/**
 * 自定义开场传送门视频路径（预留插槽）
 * 放入 public/static/video/planar-bridge.mp4 后改为 './static/video/planar-bridge.mp4' 即可启用视频开场
 */
export const CUSTOM_PORTAL_VIDEO_URL: string | null = null;

export const PORTAL_ARTWORKS: Record<PortalArtworkId, PortalArtworkConfig> = {
  mps: {
    id: 'mps',
    shortLabel: '发明杰作 · MPS',
    title: 'Planar Bridge · Kaladesh Inventions',
    artist: 'Raymond Swanland',
    setCode: 'MPS #045',
    imageSrc: './static/img/planar-bridge-mps.jpg',
    portalCenter: [0.54, 0.49],
    portalRadius: 0.36,
    primaryRgb: [103, 232, 255],
    secondaryRgb: [167, 139, 250],
    flavorQuote:
      "Rashmi's design was just the beginning. We are most eager to see what the High Consul has planned for it.",
    flavorCredit: "Consulate engineer's log · MPS #045",
  },
  aer: {
    id: 'aer',
    shortLabel: '乙太之乱 · AER',
    title: 'Planar Bridge · Aether Revolt',
    artist: 'Chase Stone',
    setCode: 'AER #171',
    imageSrc: './static/img/planar-bridge-aer.jpg',
    portalCenter: [0.505, 0.455],
    portalRadius: 0.27,
    primaryRgb: [96, 236, 255],
    secondaryRgb: [244, 140, 168],
    flavorQuote: 'It is finished. Now the real work can begin.',
    flavorCredit: 'Tezzeret · AER #171',
  },
};

export const PORTAL_CATEGORIES: PortalCategoryMeta[] = [
  {
    id: 'all',
    label: '全部世界线',
    enLabel: 'ALL WORLDLINES',
    subtitle: '跨越 α / β / γ 收束域的完整多重位面图谱',
  },
  {
    id: 'site',
    branch: 'alpha',
    greek: 'α',
    divergenceBand: '1.048xxx%',
    branchColor: '#5be6ff',
    label: '主位面',
    enLabel: 'α-WORLDLINE · REALMS',
    subtitle: '生活、技术、学术与心安之所的核心世界线',
  },
  {
    id: 'function',
    branch: 'beta',
    greek: 'β',
    divergenceBand: '2.071xxx%',
    branchColor: '#a78bfa',
    label: '以太造物',
    enLabel: 'β-WORLDLINE · ARTIFACTS',
    subtitle: '图床、影音、音乐与博客创作实用造物',
  },
  {
    id: 'project',
    branch: 'gamma',
    greek: 'γ',
    divergenceBand: '3.141xxx%',
    branchColor: '#f4cd88',
    label: '奇境实验',
    enLabel: 'γ-WORLDLINE · ARCADE',
    subtitle: '轻松解压的摸鱼小游戏与实验工坊',
  },
];

/**
 * 时空渡桥世界线索引总表
 * 后续新增站点或替换任意站点的到站背景图，只需直接修改此处数组中的 backdropImage 即可。
 */
export const PORTALS: PortalItem[] = [
  // ==================== α 世界线：主位面 (site) ====================
  {
    id: 'life',
    code: 'PL-01',
    branch: 'alpha',
    divergence: '1.048596',
    title: '生活',
    subtitle: 'Home Realm',
    description: '记录摆烂日常',
    url: 'https://home.yesord.top',
    backdropImage: './static/img/previews/life.jpg',
    category: 'site',
    icon: 'home',
    accent: '#5be6ff',
    status: 'online',
    tags: ['日常', '生活', 'home'],
    warpable: true,
  },
  {
    id: 'tech',
    code: 'PL-02',
    branch: 'alpha',
    divergence: '1.048712',
    title: '技术',
    subtitle: 'Arcane Codex',
    description: '没用的小知识',
    url: 'https://blog.yesord.top',
    backdropImage: './static/img/previews/tech.jpg',
    category: 'site',
    icon: 'code',
    accent: '#4da8ff',
    status: 'online',
    tags: ['博客', '技术', 'blog', '开发'],
    warpable: true,
  },
  {
    id: 'academic',
    code: 'PL-03',
    branch: 'alpha',
    divergence: '1.048845',
    title: '学术',
    subtitle: 'Scholar Archive',
    description: '学术学术，不学无术',
    url: 'https://academic.yesord.top',
    backdropImage: './static/img/previews/academic.jpg',
    category: 'site',
    icon: 'book',
    accent: '#a78bfa',
    status: 'online',
    tags: ['学术', '论文', 'academic', '笔记'],
    warpable: true,
  },
  {
    id: 'love',
    code: 'PL-04',
    branch: 'alpha',
    divergence: '1.048999',
    title: '缘分',
    subtitle: 'Sanctuary',
    description: '此心安处',
    url: 'https://love.yesord.top',
    backdropImage: './static/img/previews/love.jpg',
    category: 'site',
    icon: 'heart',
    accent: '#f472b6',
    status: 'online',
    tags: ['恋爱', '纪念', 'love', '缘分'],
    warpable: true,
  },

  // ==================== β 世界线：以太造物 (function) ====================
  {
    id: 'imgbed',
    code: 'AR-01',
    branch: 'beta',
    divergence: '2.071104',
    title: '图床',
    subtitle: 'Aether Vault',
    description: '芝士图床',
    url: 'http://imgbed.yesord.top',
    backdropImage: './static/img/previews/imgbed.jpg',
    category: 'function',
    icon: 'image',
    accent: '#38bdf8',
    status: 'online',
    tags: ['图床', '图片', 'imgbed', '工具'],
    warpable: true,
  },
  {
    id: 'video',
    code: 'AR-02',
    branch: 'beta',
    divergence: '2.071318',
    title: '看片',
    subtitle: 'Vision Prism',
    description: '电影、追剧、追番',
    url: 'https://video.yesord.top/',
    backdropImage: './static/img/previews/video.jpg',
    category: 'function',
    icon: 'film',
    accent: '#818cf8',
    status: 'online',
    tags: ['电影', '追剧', '追番', 'video', '影视'],
    warpable: true,
  },
  {
    id: 'music',
    code: 'AR-03',
    branch: 'beta',
    divergence: '2.071524',
    title: '音乐',
    subtitle: 'Harmonic Spire',
    description: '城南花已开',
    url: './static/subsite/music/index.html',
    backdropImage: './static/img/previews/music.jpg',
    category: 'function',
    icon: 'music',
    accent: '#2dd4bf',
    status: 'subsite',
    tags: ['音乐', '播放器', 'music', '子站'],
    warpable: true,
  },
  {
    id: 'cover-maker',
    code: 'AR-04',
    branch: 'beta',
    divergence: '2.071740',
    title: '封面制作',
    subtitle: 'Cover Forge',
    description: '制作博客的封面',
    url: './static/subsite/cover-maker/index.html',
    backdropImage: './static/img/previews/cover-maker.jpg',
    category: 'function',
    icon: 'palette',
    accent: '#f5b963',
    status: 'subsite',
    tags: ['封面', '设计', 'cover', '博客工具'],
    warpable: true,
  },
  {
    id: 'dev-wip',
    code: 'AR-05',
    branch: 'beta',
    divergence: '2.071900',
    title: '开发ing',
    subtitle: 'Uncharted Rift',
    description: '前面的区域以后再来探索吧~',
    url: 'https://blog.yesord.top',
    backdropImage: './static/img/planar-bridge-mps.jpg',
    category: 'function',
    icon: 'terminal',
    accent: '#94a3b8',
    status: 'wip',
    tags: ['开发中', '探索', 'wip'],
    warpable: false,
  },

  // ==================== γ 世界线：奇境实验 (project) ====================
  {
    id: 'lion',
    code: 'EX-01',
    branch: 'gamma',
    divergence: '3.141159',
    title: '小狮子',
    subtitle: 'Chill Lion',
    description: '摸鱼小游戏',
    url: './static/subsite/lion/lion.html',
    backdropImage: './static/img/previews/lion.jpg',
    category: 'project',
    icon: 'gamepad',
    accent: '#fbbf24',
    status: 'subsite',
    tags: ['小游戏', '摸鱼', 'lion', '互动'],
    warpable: true,
  },
  {
    id: 'xx142-b2',
    code: 'EX-02',
    branch: 'gamma',
    divergence: '3.141382',
    title: 'xx142-b2',
    subtitle: 'Signal Relay',
    description: '摸鱼小游戏',
    url: './static/subsite/xx142-b2/index.html',
    backdropImage: './static/img/previews/xx142-b2.jpg',
    category: 'project',
    icon: 'cpu',
    accent: '#c084fc',
    status: 'subsite',
    tags: ['小游戏', '摸鱼', 'xx142-b2', 'xx141-b2'],
    warpable: true,
  },
  {
    id: 'cross-road',
    code: 'EX-03',
    branch: 'gamma',
    divergence: '3.141592',
    title: 'cross-road',
    subtitle: 'Cross Road',
    description: '摸鱼小游戏',
    url: './static/subsite/cross-road/cross-road.html',
    backdropImage: './static/img/previews/cross-road.jpg',
    category: 'project',
    icon: 'route',
    accent: '#34d399',
    status: 'subsite',
    tags: ['小游戏', '摸鱼', 'cross-road', '过马路'],
    warpable: true,
  },
  {
    id: 'tbd',
    code: 'EX-04',
    branch: 'gamma',
    divergence: '3.141999',
    title: '未完待续',
    subtitle: 'Draft Slot',
    description: '已经新建文件夹啦~',
    url: 'https://guide.yesord.top',
    backdropImage: './static/img/planar-bridge-aer.jpg',
    category: 'project',
    icon: 'sparkles',
    accent: '#94a3b8',
    status: 'wip',
    tags: ['未完待续', '新建文件夹', '占位'],
    warpable: false,
  },
];

export const CHRONICLE_PROFILE = {
  name: 'Rony',
  alias: 'Planar Architect · 位面构筑者',
  motto: '整天半吊子和不学无术的坏孩子，梦想成为庄稼地里的读书人……',
  location: 'China · GuangDong',
  affiliation: 'SZU',
  avatar: './static/img/logo.png',
  planeswalkerImage: './static/img/planeswalker-chronicle.jpg',
  planeswalkerName: 'Jace, the Mind Sculptor · 心灵塑师杰斯',
  planeswalkerArtist: 'Jason Chan',
  tags: ['博一', '摄影', '健身', '电子', '胶佬', 'ACGN', '旅行', '阅读', '牌佬'],
};

export const CHRONICLE_TIMELINE: TimelineMilestone[] = [
  { date: '2026.12', event: '重构时空渡桥', highlight: true },
  { date: '2026.2', event: '搭建恋爱记录网站', highlight: true },
  { date: '2025.4', event: '搭建自己的视频资源站' },
  { date: '2025.4', event: '搭建自己的图床' },
  { date: '2025.3', event: '炸了 academic 从零搭' },
  { date: '2025.2', event: '搭建本引导页（时空渡桥初版）', highlight: true },
  { date: '2024.6', event: '搭建第三个网站 academic' },
  { date: '2024.3', event: '搭建第二个网站 home' },
  { date: '2023.12', event: '注册域名 yesord.top', highlight: true },
  { date: '...', event: '在漫长时光里持续折腾与探索' },
  { date: '2023.10', event: '搭建第一个网站 blog' },
];

export const SOCIAL_CONTACTS = {
  github: 'https://github.com/yesord',
  email: 'mailto:xurolun@foxmail.com',
  emailText: 'xurolun@foxmail.com',
  wechatQr: './static/img/wxzsm.jpg',
  qqQr: './static/img/qq.jpg',
  icpText: '萌ICP备20252005号',
  icpUrl: 'https://icp.gov.moe/?keyword=20252005',
};

export function formatPortalHost(url: string): string {
  if (url.startsWith('./') || url.startsWith('/')) {
    const clean = url
      .replace(/^\.\/static\/subsite\//, 'subsite/')
      .replace(/\/index\.html$/, '')
      .replace(/\.html$/, '');
    return clean;
  }
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
