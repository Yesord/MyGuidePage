import React from 'react';

interface IconProps {
  className?: string;
  size?: number;
}

/**
 * 卡拉德许发明杰作（Kaladesh Inventions）标志性尖塔雕花系列徽记
 */
export const KaladeshSpireMark: React.FC<IconProps> = ({ className, size = 18 }) => (
  <svg
    className={className}
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="kaladesh-spire-grad" x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#fbe8be" />
        <stop offset="45%" stopColor="#dd9652" />
        <stop offset="100%" stopColor="#7c3e1a" />
      </linearGradient>
    </defs>
    <path
      d="M16 2.5C17.8 7.5 21 10.6 25.5 13C21.6 15.2 20.6 19.6 22 25.5C18.8 23.4 17.2 25.2 16 29.5C14.8 25.2 13.2 23.4 10 25.5C11.4 19.6 10.4 15.2 6.5 13C11 10.6 14.2 7.5 16 2.5Z"
      stroke="url(#kaladesh-spire-grad)"
      strokeWidth="1.6"
      fill="rgba(221, 150, 82, 0.14)"
    />
    <circle cx="16" cy="15.2" r="3.2" stroke="#67e8ff" strokeWidth="1.4" fill="rgba(103, 232, 255, 0.2)" />
    <path d="M16 7V10.5M16 19.8V23.5" stroke="#f4cd88" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);

/**
 * 万智牌通用法术力圆章（如 ⑥ 或 ⑧）
 */
export const ManaCostPip: React.FC<{ value: string; className?: string }> = ({ value, className }) => (
  <span className={`mana-pip ${className ?? ''}`} aria-hidden="true">
    {value}
  </span>
);

/**
 * 万智牌横置符号 {T}（启动异能时顺时针旋转 90°）
 */
export const TapSymbolIcon: React.FC<IconProps> = ({ className, size = 16 }) => (
  <svg
    className={className}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.4" fill="rgba(244, 205, 136, 0.1)" />
    <path
      d="M8.4 15.8C7.1 13.7 7.4 10.7 9.4 9C11.1 7.5 13.5 7.4 15.4 8.5L16.5 9.3"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <path
      d="M15.6 5.7L17.4 9.8L13.1 10.4"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * 卡片四角卡拉德许鎏金卷草角饰（Corner Filigree Clasp）
 */
export const FiligreeCorner: React.FC<{ position: 'tl' | 'tr' | 'bl' | 'br' }> = ({ position }) => (
  <svg
    className={`filigree-corner filigree-corner--${position}`}
    width="26"
    height="26"
    viewBox="0 0 26 26"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M1.5 24V7.5C1.5 4.2 4.2 1.5 7.5 1.5H24"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
    />
    <path
      d="M5 17C5 10.2 10.2 5 17 5"
      stroke="currentColor"
      strokeWidth="0.9"
      strokeOpacity="0.65"
      strokeLinecap="round"
    />
    <circle cx="6.2" cy="6.2" r="1.4" fill="currentColor" fillOpacity="0.85" />
  </svg>
);

/**
 * 区块标题两侧对称卡拉德许雕花分割饰纹
 */
export const FiligreeDivider: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 240 16"
    fill="none"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="divider-copper-grad" x1="0" y1="8" x2="240" y2="8" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="rgba(221, 150, 82, 0)" />
        <stop offset="35%" stopColor="rgba(221, 150, 82, 0.55)" />
        <stop offset="50%" stopColor="rgba(244, 205, 136, 0.9)" />
        <stop offset="65%" stopColor="rgba(221, 150, 82, 0.55)" />
        <stop offset="100%" stopColor="rgba(221, 150, 82, 0)" />
      </linearGradient>
    </defs>
    <path d="M0 8H106M134 8H240" stroke="url(#divider-copper-grad)" strokeWidth="1" />
    <path
      d="M108 8L120 2.5L132 8L120 13.5L108 8Z"
      stroke="#f4cd88"
      strokeWidth="1"
      fill="rgba(103, 232, 255, 0.16)"
    />
    <circle cx="120" cy="8" r="2" fill="#67e8ff" />
  </svg>
);
