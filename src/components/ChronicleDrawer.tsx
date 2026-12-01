import React, { useEffect } from 'react';
import {
  Briefcase,
  Github,
  HeartHandshake,
  Mail,
  MapPin,
  MessageCircle,
  X,
} from 'lucide-react';
import {
  CHRONICLE_PROFILE,
  CHRONICLE_TIMELINE,
  SOCIAL_CONTACTS,
} from '../data/portals';
import { KaladeshSpireMark } from './KaladeshIcons';
import './ChronicleDrawer.css';

interface ChronicleDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenQr: (title: string, imgSrc: string) => void;
}

export const ChronicleDrawer: React.FC<ChronicleDrawerProps> = ({
  isOpen,
  onClose,
  onOpenQr,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="chronicle-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Rony 档案与建站编年史"
    >
      <aside className="chronicle-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="chronicle-header">
          <div className="chronicle-header-title">
            <KaladeshSpireMark size={18} />
            <span>位面编年史 · ARCHIVE</span>
          </div>
          <button
            type="button"
            className="chronicle-close-btn"
            onClick={onClose}
            aria-label="关闭编年史抽屉"
          >
            <X size={18} />
          </button>
        </div>

        <div className="chronicle-scroll">
          {/* Profile Plaque */}
          <div className="chronicle-profile-card">
            <div className="chronicle-avatar-frame">
              <img
                src={CHRONICLE_PROFILE.avatar}
                alt={CHRONICLE_PROFILE.name}
                className="chronicle-avatar"
              />
            </div>

            <div className="chronicle-identity">
              <h2>{CHRONICLE_PROFILE.name}</h2>
              <p className="chronicle-alias">{CHRONICLE_PROFILE.alias}</p>
              <div className="chronicle-meta-row">
                <span>
                  <MapPin size={13} />
                  {CHRONICLE_PROFILE.location}
                </span>
                <span>
                  <Briefcase size={13} />
                  {CHRONICLE_PROFILE.affiliation}
                </span>
              </div>
            </div>
          </div>

          <p className="chronicle-motto">{CHRONICLE_PROFILE.motto}</p>

          {/* Interest Tags */}
          <section className="chronicle-block">
            <h3 className="chronicle-block-title">位面印记 · TAGS</h3>
            <div className="chronicle-tags">
              {CHRONICLE_PROFILE.tags.map((tag) => (
                <span
                  key={tag}
                  className={`chronicle-tag ${tag === '牌佬' ? 'chronicle-tag--featured' : ''}`}
                >
                  {tag}
                </span>
              ))}
            </div>
          </section>

          {/* Quick Contact Strip */}
          <section className="chronicle-block">
            <h3 className="chronicle-block-title">联络信标 · SIGNALS</h3>
            <div className="chronicle-contacts">
              <a
                href={SOCIAL_CONTACTS.github}
                target="_blank"
                rel="noopener noreferrer"
                className="chronicle-contact-btn"
              >
                <Github size={15} />
                <span>GitHub</span>
              </a>
              <a href={SOCIAL_CONTACTS.email} className="chronicle-contact-btn">
                <Mail size={15} />
                <span>邮箱</span>
              </a>
              <button
                type="button"
                className="chronicle-contact-btn"
                onClick={() => onOpenQr('微信赞赏支持', SOCIAL_CONTACTS.wechatQr)}
              >
                <HeartHandshake size={15} />
                <span>赞助</span>
              </button>
              <button
                type="button"
                className="chronicle-contact-btn"
                onClick={() => onOpenQr('QQ 联络名片', SOCIAL_CONTACTS.qqQr)}
              >
                <MessageCircle size={15} />
                <span>QQ</span>
              </button>
            </div>
          </section>

          {/* Build Timeline */}
          <section className="chronicle-block">
            <h3 className="chronicle-block-title">建站编年史 · TIMELINE</h3>
            <ol className="chronicle-timeline">
              {CHRONICLE_TIMELINE.map((item, idx) => (
                <li
                  key={`${item.date}-${idx}`}
                  className={`timeline-item ${item.highlight ? 'timeline-item--highlight' : ''}`}
                >
                  <span className="timeline-node" />
                  <div className="timeline-content">
                    <span className="timeline-date">{item.date}</span>
                    <p className="timeline-event">{item.event}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </aside>
    </div>
  );
};
