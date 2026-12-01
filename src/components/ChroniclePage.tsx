import React, { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Github,
  HeartHandshake,
  Mail,
  MapPin,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import {
  CHRONICLE_PROFILE,
  CHRONICLE_TIMELINE,
  SOCIAL_CONTACTS,
} from '../data/portals';
import { KaladeshSpireMark } from './KaladeshIcons';
import { Magnetic, SpecularButton } from './MotionPrimitives';
import './ChroniclePage.css';

interface ChroniclePageProps {
  isLeaving: boolean;
  returnLabel: string;
  isUiBlocked: boolean;
  onReturn: () => void;
  onOpenQr: (title: string, imgSrc: string) => void;
}

/**
 * 独立全屏「鹏洛客编年史」终末页面：
 * - 当世界线延伸至最终段（EX-04 之后）顺滑进入，或通过设置/快捷键直接抵达
 * - 以 2K 超分万智牌鹏洛客原画《心灵塑师杰斯》为核心视觉，搭配个人档案与建站编年史
 * - 在页面顶部继续上滑、点击左上角返回按钮或按 Esc，均可丝滑退回世界线末端
 */
export const ChroniclePage: React.FC<ChroniclePageProps> = ({
  isLeaving,
  returnLabel,
  isUiBlocked,
  onReturn,
  onOpenQr,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const portraitRef = useRef<HTMLDivElement | null>(null);
  const enteredAtRef = useRef(performance.now());

  useEffect(() => {
    enteredAtRef.current = performance.now();
  }, []);

  // Keyboard Escape or ArrowUp at scroll top returns smoothly to Worldline terminus
  useEffect(() => {
    let upPressure = 0;

    const onWheel = (event: WheelEvent) => {
      if (isLeaving || isUiBlocked) return;
      const scroller = scrollRef.current;
      if (!scroller) return;

      if (event.deltaY < -8 && scroller.scrollTop <= 2) {
        if (performance.now() - enteredAtRef.current > 520) {
          upPressure += Math.abs(event.deltaY);
          if (upPressure >= 72) {
            upPressure = 0;
            onReturn();
          }
        }
      } else {
        upPressure = 0;
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isLeaving || isUiBlocked) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onReturn();
      }
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isLeaving, isUiBlocked, onReturn]);

  // Subtle 2.5D pointer parallax on the Planeswalker artwork frame
  const handleMouseMove = (event: React.MouseEvent<HTMLElement>) => {
    if (!portraitRef.current) return;
    const nx = (event.clientX / window.innerWidth - 0.5) * 2;
    const ny = (event.clientY / window.innerHeight - 0.5) * 2;
    portraitRef.current.style.setProperty('--pw-px', `${(-nx * 10).toFixed(2)}px`);
    portraitRef.current.style.setProperty('--pw-py', `${(-ny * 8).toFixed(2)}px`);
  };

  return (
    <main
      className={`chronicle-page ${isLeaving ? 'chronicle-page--leaving' : ''}`}
      onMouseMove={handleMouseMove}
      aria-label="鹏洛客编年史与个人档案"
    >
      {/* Atmospheric full-bleed Planeswalker backdrop veil */}
      <div
        className="chronicle-bg-art"
        style={{ backgroundImage: `url(${CHRONICLE_PROFILE.planeswalkerImage})` }}
        aria-hidden="true"
      />
      <div className="chronicle-bg-veil" aria-hidden="true" />

      {/* Minimalist Top Bar */}
      <header className="chronicle-topbar">
        <Magnetic strength={0.22} maxOffset={5}>
          <SpecularButton
            type="button"
            className="chronicle-back-btn"
            onClick={onReturn}
            aria-label={returnLabel}
          >
            <ArrowLeft size={14} />
            <span>{returnLabel}</span>
          </SpecularButton>
        </Magnetic>

        <div className="chronicle-terminus-badge" aria-hidden="true">
          <KaladeshSpireMark size={14} />
          <span>TERMINUS · PLANESWALKER ARCHIVE</span>
        </div>
      </header>

      {/* Scrollable Editorial Sanctuary Content */}
      <div ref={scrollRef} className="chronicle-page-scroll">
        <div className="chronicle-layout">
          {/* Left Column: 2K Planeswalker Portrait + Personal Dossier */}
          <section className="chronicle-left-col" aria-label="鹏洛客形象与个人信息">
            <figure ref={portraitRef} className="planeswalker-frame">
              <div className="planeswalker-image-wrap">
                <img
                  src={CHRONICLE_PROFILE.planeswalkerImage}
                  alt={CHRONICLE_PROFILE.planeswalkerName}
                  className="planeswalker-image"
                />
                <span className="planeswalker-sheen" aria-hidden="true" />
              </div>
              <span className="planeswalker-corner planeswalker-corner--tl" aria-hidden="true" />
              <span className="planeswalker-corner planeswalker-corner--tr" aria-hidden="true" />
              <span className="planeswalker-corner planeswalker-corner--bl" aria-hidden="true" />
              <span className="planeswalker-corner planeswalker-corner--br" aria-hidden="true" />
              <figcaption className="planeswalker-caption">
                <span className="planeswalker-spark-label">
                  <Sparkles size={11} />
                  PLANESWALKER
                </span>
                <span className="planeswalker-art-name">{CHRONICLE_PROFILE.planeswalkerName}</span>
              </figcaption>
            </figure>

            {/* Concise Personal Profile Card */}
            <div className="chronicle-dossier">
              <div className="dossier-head">
                <div className="dossier-avatar-ring">
                  <img
                    src={CHRONICLE_PROFILE.avatar}
                    alt={CHRONICLE_PROFILE.name}
                    className="dossier-avatar"
                  />
                </div>
                <div className="dossier-id">
                  <h1>{CHRONICLE_PROFILE.name}</h1>
                  <p className="dossier-alias">{CHRONICLE_PROFILE.alias}</p>
                  <div className="dossier-meta">
                    <span>
                      <MapPin size={12.5} />
                      {CHRONICLE_PROFILE.location}
                    </span>
                    <span>
                      <Briefcase size={12.5} />
                      {CHRONICLE_PROFILE.affiliation}
                    </span>
                  </div>
                </div>
              </div>

              <p className="dossier-motto">{CHRONICLE_PROFILE.motto}</p>

              <div className="dossier-tags" aria-label="个人标签">
                {CHRONICLE_PROFILE.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`dossier-tag ${
                      tag === '博一' || tag === '牌佬' ? 'dossier-tag--featured' : ''
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>

              <div className="dossier-contacts" aria-label="联络方式">
                <a
                  href={SOCIAL_CONTACTS.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dossier-contact-link"
                >
                  <Github size={14} />
                  <span>GitHub</span>
                </a>
                <a href={SOCIAL_CONTACTS.email} className="dossier-contact-link">
                  <Mail size={14} />
                  <span>邮箱</span>
                </a>
                <button
                  type="button"
                  className="dossier-contact-link"
                  onClick={() => onOpenQr('微信赞赏支持', SOCIAL_CONTACTS.wechatQr)}
                >
                  <HeartHandshake size={14} />
                  <span>赞助</span>
                </button>
                <button
                  type="button"
                  className="dossier-contact-link"
                  onClick={() => onOpenQr('QQ 联络名片', SOCIAL_CONTACTS.qqQr)}
                >
                  <MessageCircle size={14} />
                  <span>QQ</span>
                </button>
              </div>
            </div>
          </section>

          {/* Right Column: Planar Build Chronicle Timeline */}
          <section className="chronicle-right-col" aria-label="位面建站编年史">
            <div className="chronicle-section-head">
              <span className="chronicle-kicker">CHRONICLE OF THE MULTIVERSE</span>
              <h2 className="chronicle-heading">位面编年史</h2>
              <p className="chronicle-lead">
                自 2023 年秋点亮第一座节点至今，每一次跨越世界线的折腾与重塑，皆刻录于此。
              </p>
            </div>

            <ol className="chronicle-ledger">
              {CHRONICLE_TIMELINE.map((item, idx) => (
                <li
                  key={`${item.date}-${idx}`}
                  className={`ledger-entry ${item.highlight ? 'ledger-entry--highlight' : ''} ${
                    idx === 0 ? 'ledger-entry--latest' : ''
                  }`}
                  style={{ '--entry-idx': idx } as React.CSSProperties}
                >
                  <span className="ledger-node" aria-hidden="true" />
                  <div className="ledger-body">
                    <div className="ledger-meta-row">
                      <span className="ledger-date">{item.date}</span>
                      {idx === 0 && <span className="ledger-latest-pill">LATEST</span>}
                    </div>
                    <p className="ledger-event">{item.event}</p>
                  </div>
                </li>
              ))}
            </ol>

            <footer className="chronicle-footer">
              <span className="chronicle-scroll-tip">在顶部继续上滑，可返回世界线末端</span>
              <a
                href={SOCIAL_CONTACTS.icpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="chronicle-icp"
              >
                {SOCIAL_CONTACTS.icpText}
              </a>
            </footer>
          </section>
        </div>
      </div>
    </main>
  );
};
