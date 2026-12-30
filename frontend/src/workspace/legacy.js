import { openBusinessLayerDb } from '../utils/businessLayerStore.js';
import { AOI_NAMESPACE } from '../aoi/repository.js';
import { aoiSnapshot, basicSelectionKey } from '../aoi/snapshot.js';
import { presetById, validPresetParams } from '../config/presetLayerCatalog.js';
import { BASEMAP_KEY, REASONING_KEY, decodeSetting, workspaceRequest } from './storage.js';

const view = 'satgpt:map-view:v1', presets = 'satgpt:basic-presets:v1';
const titles = {
  [basicSelectionKey]: 'Static study area', [presets]: 'Static layers and display settings',
  [view]: 'Map view', [BASEMAP_KEY]: 'Basemap', [REASONING_KEY]: 'Reasoning preference',
};
const chatKey = /^satgpt:(agent:analysis-region:v[12]|harness:layers):(webgis-[a-f0-9]{32})$/;

async function browserRows() {
  const db = await openBusinessLayerDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('layers', 'readonly');
      const request = tx.objectStore('layers').getAll();
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

function settingData(key, original, raw) {
  const value = decodeSetting(key, raw);
  if (key === presets) return value.map(row => {
    const { id, presetId, visible, opacity } = row;
    const aoi = aoiSnapshot(row.aoi);
    const params = validPresetParams(presetById(presetId), row.params);
    if (!aoi) throw new Error('Missing layer geometry.');
    return { id, presetId, visible: visible !== false, opacity: opacity ?? 0.8, aoi, params };
  });
  if (key === basicSelectionKey || key.includes(':analysis-region:')) {
    if (key === original && (value?.schema_version !== 2 || !Object.hasOwn(value, 'aoi'))) throw new Error('Invalid area selection.');
    const input = key === original ? value.aoi : value;
    return { schema_version: 2, aoi: aoiSnapshot(input), outline_visible: value?.outline_visible !== false };
  }
  if (key === view) return { center: value.center, zoom: value.zoom, pitch: value.pitch, bearing: value.bearing };
  if (key.startsWith('satgpt:harness:layers:')) return { visibility: value.visibility || {}, removed: value.removed || [] };
  return value;
}

// This read is only performed when the user opens the preview. Never auto-claim an unowned browser database.
export async function previewBrowserData(readRows = browserRows, readLocal = () => globalThis.localStorage) {
  const items = [], warnings = [];
  let rows = [];
  try { rows = await readRows(); } catch { warnings.push('Browser area storage could not be read.'); }
  for (const row of rows) {
    if (row?.record_type === 'migration') continue;
    try {
      if (!row.id || !row.namespace) throw new Error('Invalid layer.');
      if (row.namespace === AOI_NAMESPACE) {
        if (row.record_type !== 'aoi') continue;
        const { id, label, source, revision, created_at, updated_at, deleted_at } = row;
        const { geojson } = aoiSnapshot(row);
        items.push({ kind: 'area', label: 'Area · ' + label + (deleted_at ? ' (deleted)' : ''),
          item: { id, label, source, revision, created_at, updated_at, deleted_at, geojson } });
      } else {
        const fields = ['id', 'label', 'source', 'kind', 'geojson', 'created_at', 'updated_at', 'bounds',
          'center', 'is_active', 'is_visible', 'layer_role', 'origin', 'geometry_type', 'sort_index'];
        const data = Object.fromEntries(fields.filter(k => row[k] != null).map(k => [k, row[k]]));
        items.push({ kind: 'layer', label: 'Layer · ' + (row.label || row.id) + ' · ' + row.namespace,
          item: { store_key: row.namespace, layers: [data] } });
      }
    } catch { warnings.push('Unreadable area or layer · ' + (row?.label || 'Unknown')); }
  }
  try {
    const local = readLocal();
    for (let i = 0; i < local.length; i++) {
      const original = local.key(i);
      const chat = chatKey.exec(original);
      let key = original;
      if (original === 'satgpt:basic-study-area:v1') key = basicSelectionKey;
      if (original === 'satgpt:harness:map-view:v1') key = view;
      if (chat) key = original.replace('analysis-region:v1:', 'analysis-region:v2:');
      if ((!chat && !Object.hasOwn(titles, key)) || (key !== original && local.getItem(key) != null)) continue;
      const label = titles[key] || ((key.includes('analysis-region') ? 'Chat region' : 'Chat layers') + ' · ' + key.slice(-8));
      try {
        const value = settingData(key, original, local.getItem(original));
        if (value != null) items.push({ kind: 'setting', label, item: { key, value, expected_revision: 0 } });
      } catch { warnings.push('Unreadable setting · ' + label); }
    }
  } catch { warnings.push('Browser preferences could not be read.'); }
  return { items, warnings };
}

export async function importSelected(items, progress, send = workspaceRequest) {
  const result = { imported: 0, kept: 0, failed: [] };
  for (const { kind, item, label } of items) {
    try {
      const data = await send('workspace/import', { method: 'POST', body: { kind, item, confirmed: true } });
      if (data.status === 'imported') result.imported++;
      else result.kept++;
    } catch (error) {
      result.failed.push(label + (error.status === 404 ? ' · Chat unavailable in this session' : ' · ' + error.message));
    }
    progress(result.imported + result.kept + result.failed.length);
  }
  return result;
}
