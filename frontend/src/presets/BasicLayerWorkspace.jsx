import React, { useEffect, useState } from 'react';
import {
  ActionButton, Content, Disclosure, DisclosurePanel, DisclosureTitle, Divider,
  InlineAlert, SegmentedControl, SegmentedControlItem, StatusLight, Switch, Tooltip, TooltipTrigger,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import Buildings from '@react-spectrum/s2/icons/Buildings';
import ChevronLeft from '@react-spectrum/s2/icons/ChevronLeft';
import Layers from '@react-spectrum/s2/icons/Layers';
import Path from '@react-spectrum/s2/icons/Path';
import People from '@react-spectrum/s2/icons/People';
import GlobeGrid from '@react-spectrum/s2/icons/GlobeGrid';
import History from '@react-spectrum/s2/icons/History';
import ImageIcon from '@react-spectrum/s2/icons/Image';
import Data from '@react-spectrum/s2/icons/Data';
import Temperature from '@react-spectrum/s2/icons/Temperature';
import ViewGrid from '@react-spectrum/s2/icons/ViewGrid';
import Settings from '@react-spectrum/s2/icons/Settings';
import { useAppContext } from '../context/AppContext';
import { useSharedMap } from '../map/SharedMapContext';
import { presetLayerCatalog, presetById, presetThemes } from '../config/presetLayerCatalog';
import { aoiKey } from './PresetLayerStore';
import usePresetLayers from '../hooks/usePresetLayers';
import useGridTileLayers, { BUILDING_FOOTPRINTS, ROAD_NETWORK } from '../hooks/useGridTileLayers';
import { BUILDING_FOOTPRINT_MIN_ZOOM } from '../map/layerSpec';
import { publicPath } from '../utils/publicPath.js';
import PresetMapController from './PresetMapController';
import PresetParameterForm from './PresetParameterForm';
import PresetLayerCard, { GridTileCard } from './PresetLayerCard';
import './presets.css';
import FloatingPanel, { COMPACT_MAP } from '../workspace/FloatingPanel';
import LayerPanel from '../map/LayerPanel';

const labels = { flood: 'Flood', wildfire: 'Wildfire', landslide: 'Landslide' };
const presetIcons = {
  singleInundationEvent: Layers, inundationHotspot: ViewGrid,
  wildfireRisk: Temperature, burnHistory: History,
  populationDensity: People, soilTexture: Data, lclu: GlobeGrid, slopeSteepness: ImageIcon,
};

function TileSource({ icon: Icon, title, tiles, type, onLoad }) {
  return <div className="preset-road-entry">
    <Icon /><span><strong>{title}</strong><small>Mapbox Streets v8</small></span>
    <ActionButton size="S" isDisabled={tiles.disabled} onPress={onLoad}>
      {tiles.current?.status === 'error' ? 'Retry' : 'Load'} {type}
    </ActionButton>
  </div>;
}

export default function BasicLayerWorkspace() {
  const { selectedAOI, setCountries, aoiStorageError, is3DEnabled, setIs3DEnabled,
    isBuildingsEnabled, setIsBuildingsEnabled } = useAppContext();
  const { service } = useSharedMap();
  const { rows, store } = usePresetLayers();
  const roads = useGridTileLayers(selectedAOI, service, ROAD_NETWORK);
  const buildings = useGridTileLayers(selectedAOI, service, BUILDING_FOOTPRINTS);
  const [buildingZoomRequired, setBuildingZoomRequired] = useState(true);
  useEffect(() => {
    if (!service) return undefined;
    const update = view => setBuildingZoomRequired(view.zoom < BUILDING_FOOTPRINT_MIN_ZOOM);
    update(service.getCurrentView());
    return service.subscribeView(update);
  }, [service]);
  const [theme, setTheme] = useState('flood');
  const [selected, setSelected] = useState('singleInundationEvent');
  const [editing, setEditing] = useState(null);
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.(COMPACT_MAP).matches || false);
  const [layersOpen, setLayersOpen] = useState(true);
  const [notice, setNotice] = useState('');
  const layerCount = rows.length + roads.rows.length + buildings.rows.length;
  useEffect(() => {
    fetch(publicPath('/assets/data/countries.json')).then(response => response.json()).then(setCountries).catch(() => {});
  }, [setCountries]);
  const selectPreset = id => { setSelected(id); setEditing(null); setNotice(''); };
  const revealLayers = () => {
    setLayersOpen(true);
    if (window.matchMedia?.(COMPACT_MAP).matches) setCollapsed(true);
  };
  const apply = params => {
    const id = store.add(selected, selectedAOI, params, editing?.id);
    const duplicate = rows.some(row => row.id === id && row.id !== editing?.id);
    setNotice(duplicate ? 'This selection is already in Current layers.'
      : editing ? 'Layer updated for the selected area.' : 'Layer added to Current layers.');
    setEditing(null);
    revealLayers();
  };
  const edit = row => {
    setSelected(row.presetId);
    setEditing(row);
    if (row.presetId && presetById(row.presetId).theme !== 'context') setTheme(presetById(row.presetId).theme);
    setCollapsed(false);
    setNotice('Select a different grid on the map if needed, then apply your changes.');
  };
  function renderList(entries, title, extra) {
    return <section className="preset-list">
      {title && <h3>{title}</h3>}
      {entries.map(preset => {
        const isSelected = preset.key === selected;
        const Icon = presetIcons[preset.key] || Layers;
        return <Disclosure key={preset.key} isQuiet density="compact" isExpanded={isSelected}
          onExpandedChange={open => selectPreset(open ? preset.key : null)}
          UNSAFE_className={`preset-catalog-item${isSelected ? ' is-selected' : ''}`}>
          <DisclosureTitle level={4}>
            <span className="preset-select">
              <Icon /><span><strong>{preset.title}</strong>
                <small>{preset.model ? preset.subtitle : preset.detailText || 'JRC · 1984–2021'}</small>
              </span>
            </span>
          </DisclosureTitle>
          <DisclosurePanel>
            {isSelected && <PresetParameterForm key={`${preset.key}-${editing?.id || 'new'}`}
              preset={preset} initialParams={editing?.params} editing={Boolean(editing)} disabled={!selectedAOI}
              onApply={apply} onCancel={editing ? () => setEditing(null) : undefined} />}
          </DisclosurePanel>
        </Disclosure>;
      })}
      {extra}
    </section>;
  }

  const loadTiles = tiles => { tiles.load(); revealLayers(); };
  return <div className="basic-preset-workspace">
    <PresetMapController rows={rows} store={store} />
    <FloatingPanel className="preset-library" label="Layer library" icon={Layers} openText="Layer library"
      minWidth={320} defaultWidth={356} maxWidth={520} open={!collapsed} onOpenChange={open => setCollapsed(!open)}>
      <header>
        <h2>Layer library</h2>
        <TooltipTrigger>
          <ActionButton isQuiet aria-label="Collapse Layer library" onPress={() => setCollapsed(true)}><ChevronLeft /></ActionButton>
          <Tooltip>Collapse layer library</Tooltip>
        </TooltipTrigger>
      </header>
      <div className="preset-themes">
        <SegmentedControl aria-label="Hazard theme" isJustified selectedKey={theme}
          styles={style({ width: 'full' })} onSelectionChange={id => {
            setTheme(id);
            selectPreset(presetLayerCatalog.find(preset => preset.theme === id).key);
          }}>
          {presetThemes.map(id => <SegmentedControlItem id={id} key={id}>{labels[id]}</SegmentedControlItem>)}
        </SegmentedControl>
      </div>
      <div className="preset-library-scroll">
        {aoiStorageError && <InlineAlert variant="negative" fillStyle="subtleFill"><Content>{aoiStorageError}</Content></InlineAlert>}
        {notice && <div className="preset-notice" role="status"><StatusLight variant="informative" size="S">{notice}</StatusLight></div>}
        {renderList(presetLayerCatalog.filter(preset => preset.theme === theme))}
        <Divider size="S" />
        {renderList(presetLayerCatalog.filter(preset => preset.theme === 'context'), 'Context', <>
          <TileSource icon={Path} title="Road network" tiles={roads} type="roads" onLoad={() => loadTiles(roads)} />
          <TileSource icon={Buildings} title="Building footprints" tiles={buildings} type="buildings" onLoad={() => loadTiles(buildings)} />
        </>)}
        <Divider size="S" />
        <Disclosure isQuiet density="compact" UNSAFE_className="preset-map-options">
          <DisclosureTitle><span className="preset-select"><Settings />Map display</span></DisclosureTitle>
          <DisclosurePanel>
            <div className="preset-switches">
              <Switch size="S" isEmphasized isSelected={is3DEnabled} onChange={setIs3DEnabled}>3D terrain</Switch>
              <Switch size="S" isEmphasized isSelected={isBuildingsEnabled} onChange={setIsBuildingsEnabled}>3D Buildings</Switch>
            </div>
          </DisclosurePanel>
        </Disclosure>
      </div>
    </FloatingPanel>
    <LayerPanel count={layerCount} open={layersOpen} onOpenChange={setLayersOpen} className="preset-current-layers" scrollClassName="preset-current-scroll">
      {roads.rows.map(row => <GridTileCard key={`road-${row.selection}`} row={row} tiles={roads} icon={Path} />)}
      {buildings.rows.map(row => <GridTileCard key={`building-${row.selection}`} row={row} tiles={buildings} icon={Buildings} zoomRequired={buildingZoomRequired} />)}
      {rows.map((row, index) => <PresetLayerCard key={row.id} row={row} store={store} first={index === 0} last={index === rows.length - 1}
        stale={aoiKey(row.aoi) !== aoiKey(selectedAOI)} onEdit={edit} onFocus={row => service?.scope('basic:presets').setView({ bounds: [row.aoi.bounds.west, row.aoi.bounds.south, row.aoi.bounds.east, row.aoi.bounds.north] })} />)}
      {!layerCount ? <p className="preset-empty">Select a grid cell on the map, then load a preset, roads or buildings.</p> : null}
    </LayerPanel>
  </div>;
}
