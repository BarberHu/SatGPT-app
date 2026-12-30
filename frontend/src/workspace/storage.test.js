import { ServerSettings, BASEMAP_KEY } from './storage.js';
import { previewBrowserData, importSelected } from './legacy.js';
import { basicSelectionKey } from '../aoi/snapshot.js';
import { AOI_NAMESPACE } from '../aoi/repository.js';

const geometry = { type: 'Polygon', coordinates: [[[102, 15], [103, 15], [103, 16], [102, 15]]] };
const area = { id: 'area-test', namespace: AOI_NAMESPACE, record_type: 'aoi', revision: 6,
  label: 'Test lagoon', source: 'draw', geojson: { type: 'Feature', properties: { habitat: 'wetland' }, geometry } };

afterEach(() => localStorage.clear());

test('server values shadow browser data and two quick changes use successive revisions', async () => {
  localStorage.setItem(BASEMAP_KEY, 'outdoors');
  let done;
  const request = vi.fn().mockImplementationOnce(() => new Promise(resolve => { done = resolve; }))
    .mockResolvedValue({ revision: 7 });
  const store = new ServerSettings([{ key: BASEMAP_KEY, value: 'default', revision: 5 }], request);
  expect(store.getItem(BASEMAP_KEY)).toBe('default');
  store.setItem(BASEMAP_KEY, 'light');
  const saving = store.flush();
  store.setItem(BASEMAP_KEY, 'satellite-streets');
  done({ revision: 6 });
  expect(await saving).toBe(true);
  expect(request.mock.calls.map(([, { body }]) => [body.expected_revision, body.value]))
    .toEqual([[5, 'light'], [6, 'satellite-streets']]);
  expect(localStorage.getItem(BASEMAP_KEY)).toBe('outdoors');
});

test('a conflict cannot overwrite another tab, network failures remain retryable', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ revision: 1 }).mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409 }));
  const store = new ServerSettings([], request);
  store.setItem(BASEMAP_KEY, 'light');
  expect(await store.flush()).toBe(false);
  expect(store.status()).toBe('error');
  expect(await store.flush({ retry: true })).toBe(true);
  store.setItem(BASEMAP_KEY, 'outdoors');
  expect(await store.flush()).toBe(false);
  expect(store.status()).toBe('conflict');
  expect(await store.flush({ retry: true })).toBe(false);
  expect(request).toHaveBeenCalledTimes(3);
});

test('a deleted chat cannot be written back by a delayed preference save', async () => {
  const request = vi.fn();
  const store = new ServerSettings([], request);
  const key = 'satgpt:harness:layers:webgis-' + 'a'.repeat(32);
  store.setItem(key, JSON.stringify({ visibility: {}, removed: [] }));
  store.removeItem(key);
  expect(await store.flush()).toBe(true);
  expect(request).not.toHaveBeenCalled();
});

test('preview is read-only, drops migration markers, unapproved keys and transient layer handles', async () => {
  const rows = [area, { record_type: 'migration', namespace: AOI_NAMESPACE },
    { ...area, namespace: 'legacy', url: 'temporary-tile', is_visible: false }];
  localStorage.setItem('unrelated', 'private');
  localStorage.setItem('satgpt:basic-study-area:v1', JSON.stringify(geometry));
  localStorage.setItem(basicSelectionKey, JSON.stringify({ schema_version: 2, aoi: null, outline_visible: false }));
  localStorage.setItem('satgpt:basic-presets:v1', JSON.stringify([{ id: 'test', presetId: 'populationDensity',
    aoi: area, params: {}, opacity: 0.45, visible: false, layer: { url: 'temporary-tile' } }]));
  const before = JSON.stringify([rows, localStorage]);
  const { items, warnings } = await previewBrowserData(async () => rows);
  expect(warnings).toEqual([]);
  expect(items).toHaveLength(4);
  expect(items[0].item.revision).toBe(6);
  expect(items[0].item.geojson.properties.habitat).toBe('wetland');
  expect(items.find(e => e.item.key === basicSelectionKey).item.value.aoi).toBeNull();
  expect(JSON.stringify(items)).not.toMatch(/temporary-tile|private/);
  expect(JSON.stringify([rows, localStorage])).toEqual(before);
});

test('individual failures keep original data and do not prevent importing the remaining selection', async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error('invalid')).mockResolvedValueOnce({ status: 'imported' })
    .mockResolvedValueOnce({ status: 'already_imported' });
  const progress = vi.fn();
  const items = ['bad', 'good', 'duplicate'].map(label => ({ kind: 'area', label, item: { label } }));
  const result = await importSelected(items, progress, send);
  expect(result).toEqual({ imported: 1, kept: 1, failed: ['bad · invalid'] });
  expect(send.mock.calls[1][1].body).toEqual({ kind: 'area', confirmed: true, item: { label: 'good' } });
  expect(progress).toHaveBeenLastCalledWith(3);
});
