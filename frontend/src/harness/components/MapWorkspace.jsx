import React from 'react';
import { Button, ButtonGroup, Content, InlineAlert, StatusLight } from '@react-spectrum/s2';
import MapLayerCard from './MapLayerCard';
import { SharedMapViewport } from '../../map/SharedMapContext';
import LayerPanel from '../../map/LayerPanel';

export default function MapWorkspace({ map, region, onConfirmRegion, active = true }) {
  return <section className="agent-map-workspace" aria-label="Map workspace">
    <div className="agent-map-canvas-area"><SharedMapViewport active={active} />
      <div className="agent-map-context" title={region?.label || undefined}><StatusLight size="S" variant="informative">{region?.confirmed ? region.label || 'Confirmed analysis polygon' : 'Analysis uses the current map extent'}</StatusLight></div>
      {region?.editing ? <div className="agent-region-tools" role="group" aria-label="Draw analysis area">
        <p role="status">{region.canConfirm ? 'Drag vertices to edit. Confirm when ready.' : 'Click to add vertices. Double-click the last vertex to finish.'}</p>
        {region.error && <InlineAlert variant="negative" fillStyle="subtleFill"><Content>{region.error}</Content></InlineAlert>}
        <ButtonGroup size="S"><Button variant="accent" isDisabled={!region.canConfirm} onPress={onConfirmRegion}>Use this area</Button>
          <Button variant="secondary" onPress={region.cancel}>Cancel</Button></ButtonGroup>
      </div> : null}
      <LayerPanel count={map.layers.length} editing={region?.editing} className="agent-map-layers" scrollClassName="agent-map-layer-list">
        {!map.layers.length ? <p>Generated layers will appear here</p> : map.layers.map(layer =>
          <MapLayerCard key={layer.id} layer={layer} onToggle={map.toggleLayer} onFocus={map.focusLayer} onRemove={map.removeLayer} onReload={map.reloadLayer} />)}
      </LayerPanel>
      {map.error ? <div className="agent-map-error"><InlineAlert variant="negative" fillStyle="subtleFill"><Content>{map.error}</Content></InlineAlert></div> : null}
    </div>
  </section>;
}
