import React, { useEffect, useRef } from 'react';
import {
  BookOpen,
  Compass,
  Github,
  HeartHandshake,
  Mail,
  MessageCircle,
  MoonStar,
  Search,
  Settings,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react';
import {
  PORTAL_ARTWORKS,
  SOCIAL_CONTACTS,
  type PortalArtworkId,
} from '../data/portals';
import { Magnetic, SpecularButton, useProximityGlow } from './MotionPrimitives';
import './FloatingSettingsButton.css';

interface FloatingSettingsButtonProps {
  isOpen: boolean;
  inWorldlines: boolean;
  artworkId: PortalArtworkId;
  isCharged: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onChangeArtwork: (id: PortalArtworkId) => void;
  onToggleCharged: () => void;
  onToggleScene: () => void;
  onOpenSearch: () => void;
  onActivateRandomWarp: () => void;
  onOpenChronicle: () => void;
  onOpenQr: (title: string, imgSrc: string) => void;
}

export const FloatingSettingsButton: React.FC<FloatingSettingsButtonProps> = ({
  isOpen,
  inWorldlines,
  artworkId,
  isCharged,
  onToggleOpen,
  onClose,
  onChangeArtwork,
  onToggleCharged,
  onToggleScene,
  onOpenSearch,
  onActivateRandomWarp,
  onOpenChronicle,
  onOpenQr,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);

  useProximityGlow(fabRef, 190, true);

  useEffect(() => {
    if (!isOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [isOpen, onClose]);

  return (
    <div ref={wrapRef} className="floating-settings-root">
      {isOpen && (
        <div className="settings-popover" role="dialog" aria-label="时空渡桥设置面板">
          <div className="settings-popover-header">
            <span>渡桥设定 · CONFIG</span>
            <button
              type="button"
              className="settings-close-icon"
              onClick={onClose}
              aria-label="关闭设置面板"
            >
              <X size={14} />
            </button>
          </div>

          <div className="settings-group">
            <span className="settings-group-label">传送门油画版本</span>
            <div className="settings-segmented">
              {(Object.values(PORTAL_ARTWORKS) as Array<(typeof PORTAL_ARTWORKS)[PortalArtworkId]>).map(
                (art) => (
                  <SpecularButton
                    key={art.id}
                    type="button"
                    accent="gold"
                    className={`settings-seg-btn ${
                      art.id === artworkId ? 'settings-seg-btn--active' : ''
                    }`}
                    onClick={() => onChangeArtwork(art.id)}
                  >
                    {art.shortLabel}
                  </SpecularButton>
                )
              )}
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-group-label">状态与场景</span>
            <div className="settings-grid-2">
              <SpecularButton
                type="button"
                className={`settings-action-btn ${isCharged ? 'settings-action-btn--lit' : ''}`}
                onClick={onToggleCharged}
              >
                {isCharged ? <Sparkles size={14} /> : <MoonStar size={14} />}
                <span>{isCharged ? '充能态' : '静默态'}</span>
              </SpecularButton>

              <SpecularButton
                type="button"
                accent="gold"
                className="settings-action-btn"
                onClick={() => {
                  onClose();
                  onToggleScene();
                }}
              >
                <Compass size={14} />
                <span>{inWorldlines ? '返回传送门' : '进入世界线'}</span>
              </SpecularButton>
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-group-label">位面导览</span>
            <div className="settings-stack">
              <SpecularButton
                type="button"
                className="settings-row-btn"
                onClick={() => {
                  onClose();
                  onOpenSearch();
                }}
              >
                <Search size={14} />
                <span className="settings-row-label">搜寻牌库 · 快速检索</span>
                <kbd className="settings-kbd--desktop">Ctrl K</kbd>
              </SpecularButton>

              <SpecularButton
                type="button"
                accent="gold"
                className="settings-row-btn"
                onClick={() => {
                  onClose();
                  onActivateRandomWarp();
                }}
              >
                <Shuffle size={14} />
                <span className="settings-row-label">启动渡桥 · 随机跃迁</span>
                <kbd>⑧, ↷</kbd>
              </SpecularButton>

              <SpecularButton
                type="button"
                className="settings-row-btn"
                onClick={() => {
                  onClose();
                  onOpenChronicle();
                }}
              >
                <BookOpen size={14} />
                <span className="settings-row-label">位面编年史与个人档案</span>
              </SpecularButton>
            </div>
          </div>

          <div className="settings-footer-strip">
            <div className="settings-social-icons">
              <Magnetic strength={0.35} maxOffset={4}>
                <a
                  href={SOCIAL_CONTACTS.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="settings-mini-icon"
                  title="GitHub"
                  aria-label="GitHub"
                >
                  <Github size={14} />
                </a>
              </Magnetic>
              <Magnetic strength={0.35} maxOffset={4}>
                <a
                  href={SOCIAL_CONTACTS.email}
                  className="settings-mini-icon"
                  title={SOCIAL_CONTACTS.emailText}
                  aria-label="Email"
                >
                  <Mail size={14} />
                </a>
              </Magnetic>
              <Magnetic strength={0.35} maxOffset={4}>
                <button
                  type="button"
                  className="settings-mini-icon"
                  onClick={() => {
                    onClose();
                    onOpenQr('微信赞赏支持', SOCIAL_CONTACTS.wechatQr);
                  }}
                  title="微信赞赏"
                  aria-label="微信赞赏"
                >
                  <HeartHandshake size={14} />
                </button>
              </Magnetic>
              <Magnetic strength={0.35} maxOffset={4}>
                <button
                  type="button"
                  className="settings-mini-icon"
                  onClick={() => {
                    onClose();
                    onOpenQr('QQ 联络名片', SOCIAL_CONTACTS.qqQr);
                  }}
                  title="QQ"
                  aria-label="QQ"
                >
                  <MessageCircle size={14} />
                </button>
              </Magnetic>
            </div>

            <a
              href={SOCIAL_CONTACTS.icpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="settings-icp-link"
            >
              {SOCIAL_CONTACTS.icpText}
            </a>
          </div>
        </div>
      )}

      {/* Icon-Only Floating Settings Button: React Bits Magnet + StarBorder + Specular Rim */}
      <Magnetic strength={0.32} maxOffset={7}>
        <button
          ref={fabRef}
          type="button"
          className={`floating-settings-fab ${isOpen ? 'floating-settings-fab--open' : ''}`}
          onClick={onToggleOpen}
          aria-label="打开设置"
          aria-expanded={isOpen}
        >
          <span className="star-border-ring" aria-hidden="true" />
          <span className="fab-specular-rim" aria-hidden="true" />
          <Settings size={18} className="floating-settings-gear" />
        </button>
      </Magnetic>
    </div>
  );
};
