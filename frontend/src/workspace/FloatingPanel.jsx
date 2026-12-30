import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ActionButton, Text } from '@react-spectrum/s2';
import './floatingPanel.css';

export const COMPACT_MAP = '(max-width: 760px)';

export function useCompactMap() {
  const [compact, setCompact] = useState(() => window.matchMedia?.(COMPACT_MAP).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_MAP);
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return compact;
}

// Reserve space for Current layers and the navigation controls. This limit
// constrains the overlay only. It never changes the map's viewport or camera.
function widthLimit(min, max) {
  return Math.max(min, Math.min(max, window.innerWidth - 456));
}

export default function FloatingPanel({ className, label, icon: Icon, openText, open, onOpenChange,
  minWidth, defaultWidth, maxWidth, children }) {
  const panelId = useId();
  const key = 'satgpt:display-width:' + className;
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      if (Number.isInteger(saved) && saved >= minWidth && saved <= maxWidth) return saved;
    } catch { /* Device preferences are optional. */ }
    return defaultWidth;
  });
  const [limit, setLimit] = useState(() => widthLimit(minWidth, maxWidth));
  const width = Math.min(preferred, limit);
  const panel = useRef(null);
  const opener = useRef(null);
  const previous = useRef(open);
  const drag = useRef(null);
  useEffect(() => {
    const resize = () => setLimit(widthLimit(minWidth, maxWidth));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [minWidth, maxWidth]);
  useLayoutEffect(() => {
    if (open === previous.current) return;
    previous.current = open;
    if (open) panel.current.focus({ preventScroll: true });
    else opener.current?.focus({ preventScroll: true });
  }, [open]);

  function resizeTo(value, save) {
    const next = Math.max(minWidth, Math.min(limit, Math.round(value)));
    setPreferred(next);
    if (save) {
      try { localStorage.setItem(key, String(next)); } catch { /* Keep the in-memory width. */ }
    }
  }
  function move(event, save) {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    resizeTo(start.width + event.clientX - start.x, save);
    if (save) drag.current = null;
  }
  function resizeKey(event) {
    const step = event.shiftKey ? 40 : 10;
    const next = { ArrowLeft: width - step, ArrowRight: width + step,
      Home: minWidth, End: limit, Enter: defaultWidth }[event.key];
    if (typeof next === 'number') {
      event.preventDefault();
      event.stopPropagation();
      resizeTo(next, true);
    }
  }
  return <>
    {!open && <div className="workspace-float-opener">
      <ActionButton ref={opener} aria-label={'Open ' + label} aria-expanded={false} aria-controls={panelId}
        onPress={() => onOpenChange(true)}><Icon /><Text>{openText}</Text></ActionButton>
    </div>}
    <aside onKeyDown={event => {
      // Escape inside a Spectrum menu, picker or dialog belongs to that overlay.
      if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target)
        && !event.target.closest('input, textarea, [contenteditable]')) {
        event.stopPropagation();
        onOpenChange(false);
      }
    }} className={'workspace-float ' + className} id={panelId} aria-label={label} ref={panel}
      style={{ '--panel-width': width + 'px' }} hidden={!open} tabIndex={-1}>
      <div className="workspace-float-body">{children}</div>
      <div className="workspace-width-handle" hidden={limit === minWidth} role="separator" aria-orientation="vertical"
        aria-label={'Resize ' + label} aria-controls={panelId} aria-valuemin={minWidth}
        aria-valuemax={limit} aria-valuenow={width} aria-valuetext={width + ' pixels'} tabIndex={0}
        title="Drag to resize · Double-click to reset"
        onKeyDown={resizeKey} onDoubleClick={() => resizeTo(defaultWidth, true)}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, width };
        }}
        onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
        onLostPointerCapture={() => { drag.current = null; }} />
    </aside>
  </>;
}
