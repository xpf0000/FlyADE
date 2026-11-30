import { useLayoutEffect, useRef, useState } from 'react';

export default function ScrollArea({ children, className = '', label }) {
  const viewport = useRef(null);
  const content = useRef(null);
  const drag = useRef(null);
  const [thumb, setThumb] = useState(null);

  function measure() {
    const { clientHeight, scrollHeight, scrollTop } = viewport.current;
    const range = scrollHeight - clientHeight;
    const height = Math.max(20, clientHeight ** 2 / scrollHeight);
    setThumb(range > 0 && height < clientHeight ? { height, top: scrollTop / range * (clientHeight - height) } : null);
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  return <div className={`scroll-area ${className}`}>
    <div className="scroll-area-viewport" ref={viewport} onScroll={measure} tabIndex={label ? 0 : undefined}
      role={label ? 'region' : undefined} aria-label={label}>
      <div className="scroll-area-content" ref={content}>{children}</div>
    </div>
    {thumb && <div className="scroll-area-thumb" aria-hidden="true" style={thumb} onPointerDown={event => {
      if (event.button !== 0) return;
      const { scrollTop, scrollHeight, clientHeight } = viewport.current;
      drag.current = { y: event.clientY, scrollTop, rate: (scrollHeight - clientHeight) / (clientHeight - thumb.height) };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      if (drag.current) viewport.current.scrollTop = drag.current.scrollTop + (event.clientY - drag.current.y) * drag.current.rate;
    }} onLostPointerCapture={() => { drag.current = null; }} />}
  </div>;
}
