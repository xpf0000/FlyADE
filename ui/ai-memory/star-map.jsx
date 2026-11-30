import { useEffect, useMemo, useRef, useState } from 'react';
import { Focus, Minus, Plus, Rotate3d } from 'lucide-react';
import { buildNeuralData, categoryNodeId } from './neural/data.ts';
import { NeuralScene } from './neural/scene.ts';
import { memoryColors, memoryNodeId, memoryTypes } from './model.mjs';

const homeRotation = scene => scene.root.rotation.set(-0.1, 0.16, 0);

export default function StarMap({ hits, category, selected, onCategory, onSelect, t }) {
  const data = useMemo(() => buildNeuralData(hits, t), [hits, t]);
  const stage = useRef(null);
  const scene = useRef(null);
  const drag = useRef(null);
  const [auto, setAuto] = useState(true);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState(null);
  const focusId = selected ? memoryNodeId(selected) : category ? categoryNodeId(category) : undefined;

  useEffect(() => {
    const element = stage.current;
    let frame;
    let live = true;
    let renderer;
    function unavailable() {
      if (!live) return;
      cancelAnimationFrame(frame);
      renderer?.renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      renderer?.dispose();
      scene.current = null;
      setFailed(true);
    }
    function contextLost(event) {
      event.preventDefault();
      unavailable();
    }
    function draw(time) {
      frame = undefined;
      if (!live || !scene.current || document.hidden) return;
      try {
        scene.current.render(time);
        schedule();
      } catch {
        unavailable();
      }
    }
    function schedule() {
      if (live && scene.current && !document.hidden && frame === undefined) frame = requestAnimationFrame(draw);
    }
    function wheel(event) {
      if (!scene.current) return;
      event.preventDefault();
      scene.current.zoom(Math.max(-240, Math.min(240, event.deltaY * (event.deltaMode === 1 ? 16 : 1))));
    }
    setHover(null);
    setFailed(false);
    drag.current = null;
    try {
      renderer = new NeuralScene(element, data.model, { onUnavailable: unavailable });
      scene.current = renderer;
      renderer.renderer.domElement.setAttribute('aria-hidden', 'true');
      renderer.renderer.domElement.addEventListener('webglcontextlost', contextLost);
      element.addEventListener('wheel', wheel, { passive: false });
      document.addEventListener('visibilitychange', schedule);
      schedule();
    } catch {
      unavailable();
    }
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      element.removeEventListener('wheel', wheel);
      document.removeEventListener('visibilitychange', schedule);
      renderer?.renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      renderer?.dispose();
      scene.current = null;
    };
  }, [data, attempt]);

  useEffect(() => {
    scene.current?.setAutoRotate(auto);
    scene.current?.setReducedMotion(reduced);
  }, [auto, reduced, data, attempt]);

  useEffect(() => {
    scene.current?.select(focusId);
    scene.current?.focus(focusId);
  }, [focusId, data, attempt]);

  function pick(event) {
    const node = scene.current?.pick(event.clientX, event.clientY);
    const position = node && scene.current?.getNodeScreenPosition(node.id);
    setHover(position ? { node, x: position.x, y: position.y } : null);
    return node;
  }

  function onPointerDown(event) {
    if (event.button !== 0 || !scene.current || drag.current) return;
    const { pointerId, clientX: x, clientY: y } = event;
    drag.current = { pointerId, x, y, startX: x, startY: y, moved: false };
    event.currentTarget.setPointerCapture(pointerId);
    setHover(null);
  }

  function onPointerMove(event) {
    const movement = drag.current;
    if (!movement) {
      pick(event);
      return;
    }
    if (movement.pointerId !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    movement.moved ||= Math.hypot(x - movement.startX, y - movement.startY) > 4;
    if (movement.moved) scene.current?.rotate(x - movement.x, y - movement.y);
    movement.x = x;
    movement.y = y;
  }

  function onPointerUp(event) {
    const movement = drag.current;
    if (!movement || movement.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (movement.moved) return;
    const node = pick(event);
    if (!node) return;
    const hit = data.hitsByNodeId.get(node.id);
    if (hit) onSelect(hit);
    else onCategory(memoryTypes[node.category]);
  }

  function reset() {
    onCategory('');
    if (!scene.current) return;
    homeRotation(scene.current);
    scene.current.select();
    scene.current.focus();
  }

  function onKeyDown(event) {
    if (!scene.current) return;
    const rotations = { ArrowLeft: [-30, 0], ArrowRight: [30, 0], ArrowUp: [0, -30], ArrowDown: [0, 30] };
    if (rotations[event.key]) scene.current.rotate(...rotations[event.key]);
    else if (event.key === '+' || event.key === '=') scene.current.zoom(-160);
    else if (event.key === '-') scene.current.zoom(160);
    else if (event.key === 'Home') reset();
    else return;
    event.preventDefault();
  }

  const hoverHit = hover && data.hitsByNodeId.get(hover.node.id);
  const width = stage.current?.clientWidth ?? 280;
  const height = stage.current?.clientHeight ?? 240;
  return <section className="memory-map" aria-label={t('map')}>
    <div className="memory-map-head">
      <p>{t('mapHelp')}</p>
      <div className="memory-map-actions">
        <button type="button" title={t('autoRotate')} aria-label={t('autoRotate')} aria-pressed={auto} disabled={failed || reduced} onClick={() => setAuto(!auto)}><Rotate3d size={16} /></button>
        <label className="memory-check"><input type="checkbox" checked={reduced} disabled={failed} onChange={event => setReduced(event.target.checked)} />{t('reducedMotion')}</label>
        <button type="button" title={t('zoomOut')} aria-label={t('zoomOut')} disabled={failed} onClick={() => scene.current?.zoom(160)}><Minus size={16} /></button>
        <button type="button" title={t('zoomIn')} aria-label={t('zoomIn')} disabled={failed} onClick={() => scene.current?.zoom(-160)}><Plus size={16} /></button>
        <button type="button" title={t('reset')} aria-label={t('reset')} disabled={failed} onClick={reset}><Focus size={16} /></button>
      </div>
    </div>
    <div className="memory-map-body">
      <div ref={stage} className="memory-map-stage" role="region" aria-label={t('mapLabel')} tabIndex={failed ? -1 : 0}
        style={{ cursor: hover ? 'pointer' : undefined }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; setHover(null); }}
        onLostPointerCapture={() => { drag.current = null; }} onPointerLeave={() => setHover(null)} onKeyDown={onKeyDown} />
      {hover && <div className="memory-map-tooltip" style={{ left: Math.max(8, Math.min(hover.x + 12, width - 244)), top: Math.max(8, Math.min(hover.y + 12, height - 140)) }}>
        <small style={{ color: hover.node.color }}>{t(memoryTypes[hover.node.category])}</small>
        <strong>{hover.node.label}</strong>
        {hoverHit?.summary && <p>{hoverHit.summary}</p>}
      </div>}
      {failed && <div className="memory-map-fallback" role="status"><p>{t('mapUnavailable')}</p><button type="button" onClick={() => setAttempt(attempt + 1)}>{t('retry')}</button></div>}
    </div>
    <footer className="memory-map-foot">
      <div className="memory-map-legend">
        <button type="button" aria-pressed={!category} onClick={reset}>{t('allTypes')}</button>
        {memoryTypes.map(type => <button type="button" key={type} aria-pressed={category === type} onClick={() => onCategory(type)}>
          <i style={{ background: memoryColors[type] }} />{t(type)}
        </button>)}
      </div>
      {data.semanticEdgeCount > 0 && <span>{t('relationsCount', { count: data.semanticEdgeCount })}</span>}
    </footer>
  </section>;
}
