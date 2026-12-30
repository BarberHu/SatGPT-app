import React, { useId, useState } from 'react';
import {
  ActionButton, Badge, Button, Checkbox, CheckboxGroup, Content, Disclosure, DisclosurePanel, DisclosureTitle,
  InlineAlert, Link, ProgressCircle, Slider, StatusLight, ToggleButton, Tooltip, TooltipTrigger,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronUp from '@react-spectrum/s2/icons/ChevronUp';
import Delete from '@react-spectrum/s2/icons/Delete';
import Location from '@react-spectrum/s2/icons/Location';
import MoreVertical from '@react-spectrum/s2/icons/MoreVertical';
import Visibility from '@react-spectrum/s2/icons/Visibility';
import VisibilityOff from '@react-spectrum/s2/icons/VisibilityOff';
import LayerLegend from '../map/LayerLegend';
import Thumbnail from '../map/LayerThumbnail';
import { presetById } from '../config/presetLayerCatalog';
import { ROAD_LEVELS, ROAD_OUTLINE_COLOR } from '../map/roadLevels';

function LayerAction({ label, children, ...props }) {
  return <TooltipTrigger delay={400}>
    <ActionButton isQuiet size="S" aria-label={label} {...props}>{children}</ActionButton>
    <Tooltip>{label}</Tooltip>
  </TooltipTrigger>;
}

function VisibilityControl({ visible, name, onChange }) {
  const label = `${visible ? 'Hide' : 'Show'} ${name}`;
  return <TooltipTrigger delay={400}>
    <ToggleButton size="S" isQuiet isEmphasized aria-label={label} isSelected={visible} onChange={onChange}>
      {visible ? <Visibility /> : <VisibilityOff />}
    </ToggleButton>
    <Tooltip>{label}</Tooltip>
  </TooltipTrigger>;
}

function LoadFailure({ children, onRetry }) {
  return <InlineAlert variant="negative" fillStyle="subtleFill" UNSAFE_className="preset-layer-warning">
    <Content><div className="preset-failure">{children}<ActionButton size="S" onPress={onRetry}>Retry</ActionButton></div></Content>
  </InlineAlert>;
}

export function GridTileCard({ row, tiles, icon: Icon, zoomRequired = false }) {
  const { id, bounds, name } = row.layer;
  const [west, south, east, north] = bounds;
  const lat = (south + north) / 2;
  const lng = (west + east) / 2;
  const grid = `Grid ${Math.abs(lat).toFixed(3)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lng).toFixed(3)}° ${lng < 0 ? 'W' : 'E'}`;
  const isRoad = row.levels !== null;
  const visible = row.visible && (!isRoad || row.levels.length > 0);
  const tileName = isRoad ? 'road' : 'building';
  const label = `${name}, ${grid}`;
  return <article className={`preset-layer-card${row.visible ? '' : ' is-hidden'}`} aria-label={`Layer ${label}`}
    data-grid-tiles-visible={visible ? '' : undefined}>
    <div className="preset-layer-row">
      <span className="preset-tile-icon"><Icon /></span>
      <div className="preset-layer-name">
        <strong>{name}</strong><small>{grid}</small>
        <small><Link isQuiet href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox Streets v8</Link></small>
      </div>
      <div className="preset-layer-controls">
        <VisibilityControl visible={row.visible} name={label} onChange={() => tiles.toggle(id)} />
        <LayerAction label={`Remove ${label}`} onPress={() => tiles.remove(id)}><Delete /></LayerAction>
      </div>
    </div>
    {isRoad && <CheckboxGroup size="S" isEmphasized orientation="horizontal" aria-label="Road levels"
      UNSAFE_className="preset-road-levels" value={row.levels} onChange={levels => tiles.setLevels(id, levels)}>
      {ROAD_LEVELS.map(level => <Checkbox key={level.id} value={level.id}>
        <span className="road-level"><span className="preset-road-swatch" aria-hidden="true" style={{
          '--road-swatch-color': level.color, '--road-swatch-width': `${level.width}px`,
          '--road-swatch-outline-color': ROAD_OUTLINE_COLOR, '--road-swatch-outline-width': `${level.outlineWidth}px`,
        }} />{level.label}</span>
      </Checkbox>)}
    </CheckboxGroup>}
    {visible && zoomRequired && <small>Zoom in to see building footprints.</small>}
    {visible && !zoomRequired && row.status === 'loading' && <small role="status">Loading {tileName} tiles…</small>}
    {row.status === 'error' && <LoadFailure onRetry={() => tiles.retry(id)}>Mapbox {tileName} tiles failed to load.</LoadFailure>}
  </article>;
}

export default function PresetLayerCard({ row, store, stale, onEdit, onFocus, first, last }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const preset = presetById(row.presetId), layer = row.layer;
  const metadata = layer?.metadata || {};
  const failure = row.tileStatus === 'error' ? 'Tile request failed' : row.status === 'empty' ? 'No rendered data'
    : row.status === 'error' ? 'Generation failed' : '';
  const date = metadata.observedAt || (row.params.year_start ? `${row.params.year_start}–${row.params.year_end}`
    : row.params.time_start ? `${row.params.time_start} to ${row.params.time_end}` : 'Fixed dataset');
  const source = `${metadata.source || preset.dataset} · ${row.aoi.label}`;
  return <article className={`preset-layer-card${row.visible ? '' : ' is-hidden'}`} aria-label={`Layer ${preset.title}`}>
    <div className="preset-layer-row">
      <Thumbnail layer={layer || { name: preset.title }} />
      <div className="preset-layer-name">
        <strong>{preset.title}</strong>
        {preset.model && <Badge size="S" variant="informative" fillStyle="subtle">Model-based index</Badge>}
        <small>{date}</small><small>{source}</small>
        {stale && <small className="preset-stale">Different study area · retained original result</small>}
      </div>
      <div className="preset-layer-controls">
        <LayerAction label="Locate layer" onPress={() => onFocus(row)}><Location /></LayerAction>
        <VisibilityControl name={preset.title} visible={row.visible} onChange={visible => store.patch(row.id, { visible })} />
        <LayerAction label={`Details for ${preset.title}`} aria-expanded={expanded} aria-controls={detailsId}
          onPress={() => setExpanded(value => !value)}><MoreVertical /></LayerAction>
      </div>
      {layer ? <LayerLegend legend={layer.legend} unit={metadata.unit} /> : !failure &&
        <span className="preset-status" role="status"><ProgressCircle size="S" isIndeterminate aria-label="Loading layer" />
          {row.status === 'loading' ? 'Generating layer…' : 'Queued…'}</span>}
    </div>
    {failure && <LoadFailure onRetry={() => store.retry(row.id)}>{failure}</LoadFailure>}
    <div id={detailsId} className="preset-layer-details" hidden={!expanded}>
      <Slider size="S" isEmphasized label="Opacity" aria-label={`Opacity for ${preset.title}`} minValue={0} maxValue={1} step={0.05}
        styles={style({ width: 'full' })} formatOptions={{ style: 'percent' }} value={row.opacity}
        onChange={opacity => store.patch(row.id, { opacity })} />
      <div className="preset-menu-content">
        <LayerAction label="Move up" onPress={() => store.move(row.id, -1)} isDisabled={first}><ChevronUp /></LayerAction>
        <LayerAction label="Move down" onPress={() => store.move(row.id, 1)} isDisabled={last}><ChevronDown /></LayerAction>
        <LayerAction label="Remove layer" onPress={() => store.remove(row.id)}><Delete /></LayerAction>
        <ActionButton size="S" onPress={() => onEdit(row)}>Edit layer</ActionButton>
        <Button variant="secondary" size="S" onPress={() => store.retry(row.id)}>Regenerate / retry</Button>
      </div>
      {row.status === 'ready' && <div role="status">
        <StatusLight size="S" variant={row.tileStatus === 'ready' ? 'positive' : row.tileStatus === 'error' ? 'negative' : 'informative'}>
          {row.tileStatus === 'ready' ? 'Viewport tiles ready' : row.tileStatus === 'error' ? 'Tile request failed · regenerate if expired' : 'Layer generated · waiting for tiles'}
        </StatusLight>
      </div>}
      <Disclosure size="S" density="compact" isQuiet>
        <DisclosureTitle>Source &amp; method</DisclosureTitle>
        <DisclosurePanel><div className="preset-method">
          {row.error || row.note ? <p>{row.error || row.note}</p> : null}
          <p>{metadata.description || preset.infoText}</p><p>{metadata.datasetId || preset.dataset}</p>
          <p>Effective parameters: {JSON.stringify(row.effectiveParams || row.params)}</p>
          <p>Study area bounds: {Object.values(row.aoi.bounds).map(value => value.toFixed(4)).join(', ')}</p>
        </div></DisclosurePanel>
      </Disclosure>
    </div>
  </article>;
}
