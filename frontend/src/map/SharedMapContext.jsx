import { workspaceStorage, BASEMAP_KEY } from '../workspace/storage.js';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Content, InlineAlert } from '@react-spectrum/s2';
import MapScale from './MapScale';
import { MapService } from './mapService';
import { mapOptions } from './config';
import { downloadMapSnapshot } from '../utils/mapSnapshot';

const MapContext = createContext(null);
const VIEW_KEY = 'satgpt:map-view:v1';
const basemaps = mapOptions.basemaps || [];
export function readWorkspaceView() {
  for (const key of [VIEW_KEY, 'satgpt:harness:map-view:v1']) {
    try {
      const value = JSON.parse(workspaceStorage().getItem(key));
      if (!Array.isArray(value?.center) || value.center.length !== 2 || !value.center.every(Number.isFinite)
        || Math.abs(value.center[0]) > 180 || Math.abs(value.center[1]) > 85
        || !Number.isFinite(value.zoom) || value.zoom < 0 || value.zoom > 24) continue;
      return { center: value.center, zoom: value.zoom,
        bearing: Number.isFinite(value.bearing) ? value.bearing : 0,
        pitch: Number.isFinite(value.pitch) ? Math.max(0, Math.min(85, value.pitch)) : 0 };
    } catch { /* Compatibility read only: do not clear existing storage. */ }
  }
  return undefined;
}
function camera(view) {
  if (!view?.center) return null;
  const [longitude, latitude] = view.center;
  return { center: [longitude < -180 || longitude > 180 ? ((longitude % 360 + 540) % 360) - 180 : longitude,
    Math.max(-85, Math.min(85, latitude))], zoom: view.zoom, bearing: view.bearing, pitch: view.pitch };
}
function saveView(view) {
  try { workspaceStorage().setItem(VIEW_KEY, JSON.stringify(camera(view))); }
  catch { /* The live view remains available without storage. */ }
}
export function useSharedMap() {
  const value = useContext(MapContext);
  if (!value) throw new Error('Map workspace must be inside SharedMapProvider');
  return value;
}
export function SharedMapProvider({ mode, children }) {
  const container = useRef(null);
  const surface = useRef(null);
  const instance = useRef(null);
  const currentMode = useRef(mode);
  const epoch = useRef(0);
  const viewport = useRef(null);
  const resize = useRef(() => {});
  const [service, setService] = useState(null);
  const [ready, setReady] = useState(false);
  const [styleRevision, setStyleRevision] = useState(0);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [initialBasemap] = useState(() => {
    try {
      const saved = workspaceStorage()?.getItem(BASEMAP_KEY);
      return basemaps.find(option => option.id === saved) || basemaps[0];
    } catch { return basemaps[0]; }
  });
  const [basemapId, setBasemapId] = useState(initialBasemap?.id);
  const [basemapSwitching, setBasemapSwitching] = useState(false);
  const [basemapError, setBasemapError] = useState('');
  if (currentMode.current !== mode) { currentMode.current = mode; epoch.current++; }
  useLayoutEffect(() => { instance.current?.setMode(mode); resize.current(); }, [mode]);
  useEffect(() => {
    if (!mapOptions.token || !mapOptions.style || !container.current) return undefined;
    let disposed = false, map, stopView, stopReady;
    import('./mapboxAdapter').then(({ MapboxAdapter }) => {
      if (disposed) return;
      const engine = new MapboxAdapter(container.current, { ...mapOptions, ...initialBasemap, initialView: readWorkspaceView() });
      map = new MapService(engine); map.setMode(currentMode.current);
      instance.current = map; setService(map);
      // Mapbox also fires moveend on resize. Never claim a new session's camera on initial layout.
      let previous = camera(map.getCurrentView?.());
      stopView = map.subscribeView(view => {
        const next = camera(view);
        if (!next) return;
        const values = v => [...v.center, v.zoom, v.bearing ?? 0, v.pitch ?? 0];
        if (previous && values(previous).every((n, i) => Math.abs(n - values(next)[i]) < 1e-7)) return;
        previous = next;
        saveView(view);
      });
      stopReady = map.subscribeReady(() => {
        setReady(true);
        setStyleRevision(revision => revision + 1);
        resize.current();
      });
    }).catch(() => { if (!disposed) setError('Unable to initialize the map. Check the root project configuration.'); });
    return () => {
      disposed = true; stopReady?.(); stopView?.();
      map?.dispose(); instance.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    let frame = null;
    const update = () => {
      frame = null;
      const slot = viewport.current;
      const node = surface.current;
      if (!node) return;
      const box = slot?.getBoundingClientRect();
      const parent = node.parentElement.getBoundingClientRect();
      const shown = Boolean(box?.width > 0 && box?.height > 0);
      node.style.visibility = shown ? 'visible' : 'hidden';
      setVisible(shown);
      if (!shown) return;
      Object.assign(node.style, { left: `${box.left - parent.left}px`, top: `${box.top - parent.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      instance.current?.resize();
    };
    const schedule = () => { if (frame === null) frame = requestAnimationFrame(update); };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize.current = () => {
      observer?.disconnect();
      if (viewport.current) observer?.observe(viewport.current);
      if (surface.current?.parentElement) observer?.observe(surface.current.parentElement);
      schedule();
    };
    window.addEventListener('resize', schedule);
    resize.current();
    return () => { observer?.disconnect(); window.removeEventListener('resize', schedule); if (frame !== null) cancelAnimationFrame(frame); resize.current = () => {}; };
  }, []);
  const attachViewport = useCallback(node => { viewport.current = node; resize.current(); }, []);
  const captureViewIntent = useCallback((owner, allowConversationChange = false) => {
    const revision = epoch.current;
    const conversation = instance.current?.conversation;
    const camera = () => { const view = instance.current?.getCurrentView(); return JSON.stringify([view?.center, view?.zoom, view?.bearing, view?.pitch]); };
    const initialCamera = camera();
    return { setView: view => {
      if (currentMode.current === owner && revision === epoch.current && camera() === initialCamera
        && (owner !== 'agent' || allowConversationChange || conversation === instance.current?.conversation)) instance.current?.setView(view);
    } };
  }, []);
  const snapshot = useCallback(() => downloadMapSnapshot(instance.current.captureSnapshot()), []);
  const changeBasemap = useCallback(async id => {
    const map = instance.current;
    const option = basemaps.find(item => item.id === id);
    if (!map || !ready || basemapSwitching || id === basemapId || !option?.style) return;
    setBasemapSwitching(true);
    setBasemapError('');
    try {
      await map.setBasemap(option.style, {
        hideAdministrativeBoundaries: option.hideAdministrativeBoundaries,
        hideRoads: option.hideRoads,
      });
      if (instance.current === map) {
        setBasemapId(id);
        try { workspaceStorage()?.setItem(BASEMAP_KEY, id); } catch { /* Live map is still usable. */ }
      }
    } catch {
      if (instance.current === map) setBasemapError('Unable to switch basemaps. Please try again.');
    } finally {
      if (instance.current === map) setBasemapSwitching(false);
    }
  }, [ready, basemapSwitching, basemapId]);
  const measureGroundDistance = useCallback((...args) => instance.current?.measureGroundDistance(...args), []);
  const subscribeViewport = useCallback(listener => instance.current?.subscribeViewport(listener) || (() => {}), []);
  const value = useMemo(() => ({ container, surface, service, ready, styleRevision, visible, error, mode,
    basemaps, basemapId, basemapSwitching, basemapError, changeBasemap,
    basicPort: service?.engine.getBasicPort(), agentDrawPort: service?.engine.getAgentDrawPort?.(), configured: Boolean(mapOptions.token && mapOptions.style),
    attachViewport, captureViewIntent, snapshot, measureGroundDistance, subscribeViewport }),
  [service, ready, styleRevision, visible, error, mode, basemapId, basemapSwitching, basemapError, changeBasemap,
    attachViewport, captureViewIntent, snapshot, measureGroundDistance, subscribeViewport]);
  return <MapContext.Provider value={value}>{children}</MapContext.Provider>;
}
export function SharedMapSurface() {
  const map = useSharedMap();
  return <div ref={map.surface} className="satgpt-map-surface" aria-label="Shared map workspace">
    <div ref={map.container} id="satgpt-map" className="satgpt-map-canvas" aria-label="Map" />
    <div className="satgpt-shared-scale"><MapScale map={map} /></div>
    {(!map.configured || map.error) && <div className="satgpt-map-status">
      <InlineAlert variant="notice" fillStyle="subtleFill">
        <Content>{map.error || 'Set the Mapbox public token and basemap style in the root .env file.'}</Content>
      </InlineAlert>
    </div>}
  </div>;
}
export function SharedMapViewport({ active = true, className = '', children }) {
  const ref = useRef(null);
  const { attachViewport } = useSharedMap();
  useLayoutEffect(() => {
    if (!active) return undefined;
    attachViewport(ref.current);
    return () => attachViewport(null);
  }, [active, attachViewport]);
  return <div ref={ref} className={`satgpt-map-viewport ${className}`}>{children}</div>;
}
