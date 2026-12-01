import React, { useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Camera,
  Check,
  Code2,
  Copy,
  Cpu,
  Film,
  Gamepad2,
  Heart,
  Home,
  Image as ImageIcon,
  Music,
  Palette,
  Route,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { formatPortalHost, type PortalIconKey, type PortalItem } from '../data/portals';
import { FiligreeCorner } from './KaladeshIcons';
import { Magnetic, ScrambleText, useProximityGlow } from './MotionPrimitives';
import './PortalCard.css';

interface PortalCardProps {
  portal: PortalItem;
  isWarpTarget: boolean;
  onFocusPortal: (portal: PortalItem | null) => void;
  onOpenSite?: (portal: PortalItem) => void;
}

const ICON_MAP: Record<PortalIconKey, React.FC<{ size?: number }>> = {
  home: Home,
  code: Code2,
  book: BookOpen,
  heart: Heart,
  image: ImageIcon,
  film: Film,
  music: Music,
  palette: Palette,
  terminal: Terminal,
  gamepad: Gamepad2,
  cpu: Cpu,
  route: Route,
  sparkles: Sparkles,
  camera: Camera,
};

const STATUS_LABEL: Record<PortalItem['status'], string> = {
  online: '在线',
  subsite: '内置子站',
  wip: '构筑中',
};

export const PortalCard: React.FC<PortalCardProps> = ({
  portal,
  isWarpTarget,
  onFocusPortal,
  onOpenSite,
}) => {
  const [copied, setCopied] = useState(false);
  const [launching, setLaunching] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const Icon = ICON_MAP[portal.icon] ?? Sparkles;
  const hostText = formatPortalHost(portal.url);

  // React Bits BorderGlow: illuminates the edge nearest to pointer within 240px
  useProximityGlow(cardRef, 240, true);

  const handleLinkClick = () => {
    setLaunching(true);
    onOpenSite?.(portal);
    window.setTimeout(() => setLaunching(false), 480);
  };

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
      return;
    }
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);

    // React Bits TiltedCard: smooth subtle 3D perspective tilt (±4.5 deg)
    const nx = (x / rect.width - 0.5) * 2;
    const ny = (y / rect.height - 0.5) * 2;
    el.style.setProperty('--tilt-x', `${(-ny * 4.5).toFixed(2)}deg`);
    el.style.setProperty('--tilt-y', `${(nx * 5.2).toFixed(2)}deg`);
  };

  const handleMouseLeave = () => {
    const el = cardRef.current;
    if (el) {
      el.style.setProperty('--tilt-x', '0deg');
      el.style.setProperty('--tilt-y', '0deg');
    }
    onFocusPortal(null);
  };

  const handleCopy = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const absoluteUrl = portal.url.startsWith('./')
      ? new URL(portal.url, window.location.href).href
      : portal.url;

    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback ignored quietly
    }
  };

  return (
    <div
      ref={cardRef}
      id={`portal-${portal.id}`}
      className={`portal-card ${portal.status === 'wip' ? 'portal-card--wip' : ''} ${
        isWarpTarget ? 'portal-card--warp-target' : ''
      } ${launching ? 'portal-card--launching' : ''}`}
      style={{ '--card-accent': portal.accent } as React.CSSProperties}
      onMouseMove={handleMouseMove}
      onMouseEnter={() => onFocusPortal(portal)}
      onMouseLeave={handleMouseLeave}
    >
      {/* React Bits Proximity Conic Border Glow */}
      <span className="portal-border-glow" aria-hidden="true" />
      {/* React Bits Diagonal -45deg Glare Hover Sweep */}
      <span className="portal-glare-sweep" aria-hidden="true" />

      {/* Kaladesh Burnished Copper Corner Filigree */}
      <FiligreeCorner position="tl" />
      <FiligreeCorner position="tr" />
      <FiligreeCorner position="bl" />
      <FiligreeCorner position="br" />

      <a
        href={portal.url}
        target="_blank"
        rel="noopener noreferrer"
        className="portal-card-link"
        onClick={handleLinkClick}
        onFocus={() => onFocusPortal(portal)}
        onBlur={() => onFocusPortal(null)}
      >
        <div className="portal-card-top">
          <span className="portal-coord">
            <ScrambleText text={portal.code} duration={300} />
          </span>
          <span className="portal-host" title={hostText}>
            <ScrambleText text={hostText} duration={420} />
          </span>
          <span className={`portal-status portal-status--${portal.status}`}>
            <span className="portal-status-dot" />
            {STATUS_LABEL[portal.status]}
          </span>
        </div>

        <div className="portal-card-body">
          <div className="portal-medallion">
            <span className="portal-medallion-ring" />
            <Icon size={21} />
          </div>

          <div className="portal-info">
            <div className="portal-title-row">
              <h3 className="portal-title">{portal.title}</h3>
              <span className="portal-subtitle">
                <ScrambleText text={portal.subtitle} duration={380} />
              </span>
            </div>
            <p className="portal-desc">{portal.description}</p>
          </div>
        </div>

        <div className="portal-card-footer">
          <div className="portal-tags">
            {portal.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="portal-tag">
                {tag}
              </span>
            ))}
          </div>

          {/* Lusion Dual-Stack Kinetic Roll CTA */}
          <span className="portal-warp-cta">
            <span className="kinetic-roll">
              <span className="kinetic-roll-track">
                <span className="kinetic-roll-line">跃迁</span>
                <span className="kinetic-roll-line" aria-hidden="true">
                  前往
                </span>
              </span>
            </span>
            <ArrowUpRight size={14} className="portal-warp-arrow" />
          </span>
        </div>
      </a>

      <div className="portal-copy-anchor">
        <Magnetic strength={0.35} maxOffset={5}>
          <button
            type="button"
            className={`portal-copy-btn ${copied ? 'portal-copy-btn--copied' : ''}`}
            onClick={handleCopy}
            title={copied ? '链接已复制' : '复制位面链接'}
            aria-label={`复制 ${portal.title} 链接`}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </Magnetic>
      </div>
    </div>
  );
};
