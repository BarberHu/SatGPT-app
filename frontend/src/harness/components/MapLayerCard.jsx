import React, { useId, useState } from 'react';
import {
  ActionButton, Content, Disclosure, DisclosureTitle, DisclosurePanel, InlineAlert, Link, ProgressCircle, Text, ToggleButton,
  StatusLight, Tooltip, TooltipTrigger,
} from '@react-spectrum/s2';
import Delete from '@react-spectrum/s2/icons/Delete';
import Location from '@react-spectrum/s2/icons/Location';
import MoreVertical from '@react-spectrum/s2/icons/MoreVertical';
import Refresh from '@react-spectrum/s2/icons/Refresh';
import Visibility from '@react-spectrum/s2/icons/Visibility';
import VisibilityOff from '@react-spectrum/s2/icons/VisibilityOff';
import { publicPath } from '../../utils/publicPath.js';
import Thumbnail from '../../map/LayerThumbnail';
import LayerLegend from '../../map/LayerLegend';
import CodeBlock from './CodeBlock';

export default function MapLayerCard({ layer, onToggle, onFocus, onRemove, onReload }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const metadata = layer.metadata || {};
  const osm = Boolean(layer.dataUrl);
  const storedRaster = layer.kind === 'image';
  const dataTime = metadata.observedAt || (osm ? 'OSM data time unavailable' : 'Observation date not provided');
  const bands = Array.isArray(layer.visualization?.bands) ? layer.visualization.bands.join(' / ') : '';
  const created = Date.parse(metadata.createdAt);
  const reload = layer.reload || {};
  const unavailable = reload.tiles === 'error';
  const reloadHint = layer.reloadable ? 'Run the original code with its saved analysis area'
    : layer.reloadUnavailableReason || 'Original generation parameters are unavailable';
  const reloadAction = <TooltipTrigger>
    <ActionButton size="S" onPress={() => onReload?.(layer)} isDisabled={!layer.reloadable || reload.reloading || !onReload}
      aria-label={`Reload ${layer.name}`} aria-describedby={!layer.reloadable ? `${detailsId}-reason` : undefined}>
      {reload.reloading ? <ProgressCircle size="S" isIndeterminate aria-label="Reloading" /> : <Refresh />}
      <Text>{reload.reloading ? 'Reloading' : 'Reload'}</Text>
    </ActionButton>
    <Tooltip>{reloadHint}</Tooltip>
  </TooltipTrigger>;
  const layerError = osm && unavailable ? 'Unable to load the OpenStreetMap layer.' : reload.error;
  const urgentReload = unavailable || reload.reloading || Boolean(reload.error);
  return <article className={`agent-map-layer${layer.visible ? '' : ' is-hidden'}`} aria-label={`Layer ${layer.name}`}>
    <div className="agent-layer-heading">
      {osm ? null : <Thumbnail layer={layer} />}
      <div className="agent-layer-info" style={osm ? { gridColumn: '1 / 3' } : undefined}><strong title={layer.name}>{layer.name}</strong>
        <div className="agent-layer-meta"><span title={metadata.observedAt}>{dataTime}</span>
          <span aria-hidden="true">·</span><span title={metadata.source}>{metadata.source || 'Google Earth Engine'}</span></div>
      </div>
      {osm ? null : <LayerLegend legend={layer.legend} unit={metadata.unit} />}
      <div className="agent-layer-controls">
        {layer.bounds && <ActionButton size="S" isQuiet aria-label={`Zoom to ${layer.name}`} onPress={() => onFocus(layer)}><Location /></ActionButton>}
        <ToggleButton isQuiet isEmphasized size="S" UNSAFE_className="agent-layer-eye"
          aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`} isSelected={layer.visible}
          onChange={visible => onToggle(layer.id, visible)}>
          {layer.visible ? <Visibility /> : <VisibilityOff />}
        </ToggleButton>
        <ActionButton size="S" isQuiet aria-label={`Layer details ${layer.name}`}
          aria-expanded={expanded} aria-controls={detailsId} onPress={() => setExpanded(value => !value)}><MoreVertical /></ActionButton>
      </div>
    </div>
    {!osm && urgentReload ? <div className="agent-layer-reload-bar">
      <StatusLight size="S" role="status" variant={reload.reloading ? 'informative' : 'notice'}>
        {reload.reloading ? 'Reloading from Earth Engine…' : unavailable ? 'Layer unavailable or expired' : 'Reload failed'}
      </StatusLight>
      {!storedRaster ? reloadAction : null}
    </div> : null}
    {urgentReload && !storedRaster && !osm && !layer.reloadable && <p id={`${detailsId}-reason`} className="agent-layer-reload-error">{reloadHint}</p>}
    {layerError && <InlineAlert variant="negative" fillStyle="subtleFill"><Content>{layerError}</Content></InlineAlert>}
    {expanded ? <div className="agent-layer-details" id={detailsId}>
      <dl><dt>Data source</dt><dd>{metadata.source || 'Google Earth Engine'}</dd>
        {metadata.datasetId ? <><dt>Dataset</dt><dd>{metadata.datasetId}</dd></> : null}
        <dt>{osm ? 'OSM data time' : 'Observation date'}</dt><dd>{metadata.observedAt || 'Not provided'}</dd>
        {Number.isFinite(created) ? <><dt>Created</dt><dd>{new Date(created).toLocaleString('en-US', { hour12: false })}</dd></> : null}
        {bands ? <><dt>Bands</dt><dd>{bands}</dd></> : null}
        {layer.bounds ? <><dt>Bounds</dt><dd>{layer.bounds.map(value => Number(value).toFixed(3)).join(', ')}</dd></> : null}
      </dl>
      {metadata.description ? <p>{metadata.description}</p> : null}
      {layer.reloadedAt ? <p>Last reloaded: {new Date(layer.reloadedAt).toLocaleString('en-US', { hour12: false })}</p> : null}
      {layer.code ? <Disclosure isQuiet density="compact">
        <DisclosureTitle>View generation code</DisclosureTitle><DisclosurePanel>
        <CodeBlock code={layer.code} language="python" label="GEE Python" />
      </DisclosurePanel></Disclosure> : osm || storedRaster ? null : <p>Generation code is unavailable for this legacy layer.</p>}
      {!osm && !storedRaster && !urgentReload && !layer.reloadable ? <p id={`${detailsId}-reason`}>{reloadHint}</p> : null}
      <div className="agent-layer-actions">
        {!osm && !storedRaster && !urgentReload ? reloadAction : null}
        {osm ? <Link href={publicPath(layer.dataUrl)} download>Download GeoJSON</Link> : null}
        {layer.depthUrl ? <Link href={publicPath(layer.depthUrl)} download>Download depth GeoTIFF</Link> : null}
        {layer.extentUrl ? <Link href={publicPath(layer.extentUrl)} download>Download extent GeoTIFF</Link> : null}
        <ActionButton size="S" isQuiet aria-label={`Remove ${layer.name}`} onPress={() => onRemove(layer.id)}><Delete /><Text>Remove layer</Text></ActionButton>
      </div>
    </div> : null}
  </article>;
}
