import React, { Profiler, useEffect, useMemo } from 'react';
import MapContainer from './components/MapContainer';
import BasicLayerWorkspace from './presets/BasicLayerWorkspace';
import { useAppContext } from './context/AppContext';
import { ActionButton, Content, InlineAlert } from '@react-spectrum/s2';
import Close from '@react-spectrum/s2/icons/Close';
import {
  createReactProfilerHandler,
  installLongTaskObserver,
  updateAgentDiagnosticsContext,
} from './utils/agentDiagnostics';

function App({ active = true }) {
  const mapProfiler = useMemo(
    () => createReactProfilerHandler('MapContainer', () => ({ mode: 'basic' })),
    []
  );

  useEffect(() => installLongTaskObserver(), []);

  useEffect(() => { updateAgentDiagnosticsContext({ mode: 'basic' }); }, []);
  
  return (
    <div className="water">
      <Profiler id="MapContainer" onRender={mapProfiler}>
        <MapContainer active={active} />
      </Profiler>
      <BasicLayerWorkspace />
      <Warnings />
    </div>
  );
}

function Warnings() {
  const { warning, setWarning } = useAppContext();

  if (!warning) return null;

  return (
    <div className="warnings">
      <InlineAlert variant="notice" fillStyle="subtleFill">
        <Content>{warning} <ActionButton isQuiet size="S" aria-label="Dismiss warning" onPress={() => setWarning('')}><Close /></ActionButton></Content>
      </InlineAlert>
    </div>
  );
}

export default App;
