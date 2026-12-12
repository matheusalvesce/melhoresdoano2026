import { useCallback, useEffect, useRef, useState } from 'react';
import { STAGE_LABEL } from './lib/util.js';

export function Spinner({ label = 'Carregando…' }) {
  return (
    <div className="spinner-wrap" role="status">
      <div className="spinner" />
      <span>{label}</span>
    </div>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <div className="empty-mark" aria-hidden="true">✦</div>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function StageBadge({ stage }) {
  return <span className={`badge stage-${stage}`}>{STAGE_LABEL[stage] || stage}</span>;
}

export function Lightbox({ item, onClose }) {
  useEffect(() => {
    if (!item) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);
  if (!item) return null;
  return (
    <div className="lightbox" onClick={onClose} role="dialog" aria-modal="true">
      <img src={item.image_url} alt={item.label || 'Foto'} />
      <div className="lightbox-cap">
        {item.label && <strong>{item.label}</strong>}
        {item.author_name && <span>Enviada por {item.author_name}</span>}
      </div>
      <button className="lightbox-close" onClick={onClose} aria-label="Fechar">✕</button>
    </div>
  );
}

export function useToasts() {
  const [items, setItems] = useState([]);
  const id = useRef(0);
  const push = useCallback((text, kind = 'ok') => {
    const key = ++id.current;
    setItems((s) => [...s, { key, text, kind }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.key !== key)), kind === 'error' ? 6000 : 3200);
  }, []);
  const node = (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.key} className={`toast ${t.kind}`}>{t.text}</div>
      ))}
    </div>
  );
  return [node, push];
}

export function Modal({ title, onClose, children }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3 className="display">{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
