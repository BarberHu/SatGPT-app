import { ServerSettings, BASEMAP_KEY } from './storage.js';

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
