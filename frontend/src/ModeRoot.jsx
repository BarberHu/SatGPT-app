import React, { lazy, Suspense, useState } from 'react';
import { Content, InlineAlert, ProgressCircle, TabPanel, Tabs } from '@react-spectrum/s2';
import App from './App';
import { AoiLibraryProvider } from './aoi/AoiLibraryContext';
import { AppProvider } from './context/AppContext';
import WorkspaceHeader from './components/WorkspaceHeader';
import { SharedMapProvider, SharedMapSurface, useSharedMap } from './map/SharedMapContext';
import './styles/theme.css';
import './styles/workspace.css';

const HarnessApp = lazy(() => import('./harness/App'));
const MODE_STORAGE_KEY = 'satgpt:mode';
function initialMode() {
  try { return window.sessionStorage.getItem(MODE_STORAGE_KEY) === 'agent' ? 'agent' : 'basic'; }
  catch { return 'basic'; }
}
function Workspace({ mode, changeMode, agentVisited }) {
  const map = useSharedMap();
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const canCapture = map.ready && map.visible && !map.basemapSwitching;
  const capture = async () => {
    if (!canCapture || capturing) return;
    setCapturing(true); setCaptureError('');
    try { await map.snapshot(); }
    catch { setCaptureError('Map capture failed. Please try again.'); }
    finally { setCapturing(false); }
  };
  return <div className="satgpt-root" data-mode={mode}>
    {/* The shared map must stay outside the tab collection and follow the active viewport. */}
    <SharedMapSurface />
    <Tabs aria-label="Workspace mode" selectedKey={mode} onSelectionChange={changeMode}
      UNSAFE_className="satgpt-workspace">
      <WorkspaceHeader mode={mode} canCapture={canCapture} capturing={capturing} onCapture={capture}
        basemaps={map.basemaps} basemapId={map.basemapId} canChangeBasemap={map.ready && !map.basemapSwitching}
        basemapSwitching={map.basemapSwitching} onBasemapChange={map.changeBasemap}
        captureHint="Show the map workspace to capture an image" />
      <main className="satgpt-mode-content">
        <TabPanel id="basic" shouldForceMount UNSAFE_className="satgpt-business-panel satgpt-basic-panel">
          <App active={mode === 'basic'} />
        </TabPanel>
        <TabPanel id="agent" shouldForceMount UNSAFE_className="satgpt-business-panel satgpt-agent-panel">
          {agentVisited && <Suspense fallback={<div className="satgpt-mode-loading">
            <ProgressCircle size="S" isIndeterminate aria-label="Loading intelligent analysis" />
            Loading intelligent analysis…
          </div>}>
            <HarnessApp active={mode === 'agent'} />
          </Suspense>}
        </TabPanel>
      </main>
    </Tabs>
    {(map.basemapError || captureError) && <div className="satgpt-capture-error">
      <InlineAlert variant="negative" fillStyle="subtleFill">
        <Content>{map.basemapError || captureError}</Content>
      </InlineAlert>
    </div>}
  </div>;
}
export default function ModeRoot() {
  const [mode, setMode] = useState(initialMode);
  const [agentVisited, setAgentVisited] = useState(mode === 'agent');
  const changeMode = next => {
    if (next === mode) return;
    if (next === 'agent') setAgentVisited(true);
    setMode(next);
    try { sessionStorage.setItem(MODE_STORAGE_KEY, next); } catch { /* Optional storage. */ }
  };
  return <AoiLibraryProvider><AppProvider><SharedMapProvider mode={mode}>
    <Workspace mode={mode} changeMode={changeMode} agentVisited={agentVisited} />
  </SharedMapProvider></AppProvider></AoiLibraryProvider>;
}
