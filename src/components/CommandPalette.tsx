import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, MoonStar, Search, Shuffle, Sparkles, X } from 'lucide-react';
import { formatPortalHost, PORTALS, type PortalItem } from '../data/portals';
import { ManaCostPip, TapSymbolIcon } from './KaladeshIcons';
import './CommandPalette.css';

interface CommandPaletteProps {
  isOpen: boolean;
  isCharged: boolean;
  onClose: () => void;
  onActivateBridge: () => void;
  onToggleCharged: () => void;
  onOpenChronicle: () => void;
  onFocusStation: (stationNum: number) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  isCharged,
  onClose,
  onActivateBridge,
  onToggleCharged,
  onOpenChronicle,
  onFocusStation,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PORTALS;
    return PORTALS.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.divergence.includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleSelect = (portal: PortalItem) => {
    const idx = PORTALS.findIndex((p) => p.id === portal.id);
    if (idx >= 0) {
      onFocusStation(idx + 1);
    }
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((prev) => (matches.length ? (prev + 1) % matches.length : 0));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((prev) =>
          matches.length ? (prev - 1 + matches.length) % matches.length : 0
        );
      } else if (event.key === 'Enter' && matches[selectedIndex]) {
        event.preventDefault();
        const target = matches[selectedIndex];
        const idx = PORTALS.findIndex((p) => p.id === target.id);
        if (idx >= 0) onFocusStation(idx + 1);
        window.open(target.url, '_blank', 'noopener,noreferrer');
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, matches, selectedIndex, onClose, onFocusStation]);

  if (!isOpen) return null;

  return (
    <div
      className="palette-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="搜寻位面牌库"
    >
      <div className="palette-panel" onClick={(e) => e.stopPropagation()}>
        <div className="palette-lore-strip">
          <span className="palette-lore-cost">
            <ManaCostPip value="8" className="mana-pip--sm" />
            <span>,</span>
            <TapSymbolIcon size={15} />
          </span>
          <span className="palette-lore-text">搜寻牌库 · Search Your Planar Library</span>
          <button
            type="button"
            className="palette-close-btn"
            onClick={onClose}
            aria-label="关闭检索面板"
          >
            <X size={16} />
          </button>
        </div>

        <div className="palette-input-row">
          <Search size={17} className="palette-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入站点名、坐标编号（如 PL-02）、变动率或标签..."
          />
          <kbd className="palette-esc-kbd">ESC</kbd>
        </div>

        <div className="palette-quick-actions">
          <button
            type="button"
            className="palette-action-chip"
            onClick={() => {
              onClose();
              onActivateBridge();
            }}
          >
            <Shuffle size={13} />
            <span>⑧ ↷ 启动渡桥 · 随机跃迁</span>
          </button>
          <button
            type="button"
            className="palette-action-chip"
            onClick={onToggleCharged}
          >
            {isCharged ? <MoonStar size={13} /> : <Sparkles size={13} />}
            <span>切换至{isCharged ? '静默态' : '充能态'}</span>
          </button>
          <button
            type="button"
            className="palette-action-chip"
            onClick={() => {
              onClose();
              onOpenChronicle();
            }}
          >
            <BookOpen size={13} />
            <span>打开建站编年史</span>
          </button>
        </div>

        <div className="palette-results">
          {matches.length === 0 ? (
            <div className="palette-empty">未在位面牌库中检出匹配目标</div>
          ) : (
            matches.map((portal, idx) => (
              <button
                key={portal.id}
                type="button"
                className={`palette-item ${idx === selectedIndex ? 'palette-item--active' : ''}`}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => handleSelect(portal)}
              >
                <span
                  className="palette-item-dot"
                  style={{ background: portal.accent, boxShadow: `0 0 10px ${portal.accent}` }}
                />
                <span className="palette-item-code">{portal.code}</span>
                <span className="palette-item-main">
                  <span className="palette-item-title">{portal.title}</span>
                  <span className="palette-item-desc">{portal.description}</span>
                </span>
                <span className="palette-item-host">{formatPortalHost(portal.url)}</span>
                <ArrowUpRight size={14} className="palette-item-arrow" />
              </button>
            ))
          )}
        </div>

        <div className="palette-footer-hints">
          <span>↑↓ 选择</span>
          <span>点击 飞往该世界线节点</span>
          <span>Enter 直达打开</span>
        </div>
      </div>
    </div>
  );
};
