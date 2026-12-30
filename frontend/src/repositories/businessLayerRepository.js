import {
  listBusinessLayerRecords,
  saveBusinessLayerRecords,
} from '../utils/businessLayerStore';
import { onServer, workspaceRequest } from '../workspace/storage.js';
import { syncBusinessLayers } from '../services/businessLayerApi';

const normalizeRevisionRecord = (record, index) => ({
  id: record?.id || '',
  index,
  label: record?.label || '',
  source: record?.source || '',
  is_active: Boolean(record?.is_active),
  is_visible: record?.is_visible !== false,
  bounds: record?.bounds || null,
  geojson: record?.geojson || null,
});

export const buildBusinessLayerRevision = (records = []) => JSON.stringify(
  (records || []).map(normalizeRevisionRecord)
);

export const createBusinessLayerRepository = ({
  listRecords = listBusinessLayerRecords,
  saveRecords = saveBusinessLayerRecords,
  syncRecords = syncBusinessLayers,
} = {}) => ({
  load(namespace) {
    return listRecords(namespace);
  },

  saveLocal(namespace, records) {
    return saveRecords(namespace, records);
  },

  async save(namespace, records, { signal } = {}) {
    await saveRecords(namespace, records);
    return syncRecords({
      store_key: namespace,
      store_namespace: 'business_layer_store',
      layers: records,
    }, { signal });
  },
});

const local = createBusinessLayerRepository();
const businessLayerRepository = {
  async load(namespace) {
    if (!onServer()) return local.load(namespace);
    return (await workspaceRequest('business-layers?' + new URLSearchParams({ store_key: namespace }))).data;
  },
  save(namespace, records, { signal } = {}) {
    if (!onServer()) return local.save(namespace, records, { signal });
    return workspaceRequest('business-layers/upsert', { method: 'POST', signal, body: {
      store_key: namespace, replace: true, layers: records.map((row, sort_index) => ({ ...row, sort_index })),
    } });
  },
};

export default businessLayerRepository;
