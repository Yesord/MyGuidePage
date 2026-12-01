import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { KaladeshSpireMark } from './KaladeshIcons';
import './QrModal.css';

interface QrModalProps {
  title: string;
  imgSrc: string;
  onClose: () => void;
}

export const QrModal: React.FC<QrModalProps> = ({ title, imgSrc, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="qr-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="qr-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="qr-modal-header">
          <span className="qr-modal-title">
            <KaladeshSpireMark size={16} />
            {title}
          </span>
          <button
            type="button"
            className="qr-modal-close"
            onClick={onClose}
            aria-label="关闭二维码弹窗"
          >
            <X size={16} />
          </button>
        </div>

        <div className="qr-modal-body">
          <img src={imgSrc} alt={title} className="qr-modal-img" />
        </div>
      </div>
    </div>
  );
};
