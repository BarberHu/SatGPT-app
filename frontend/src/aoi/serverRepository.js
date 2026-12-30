import { workspaceRequest } from '../workspace/storage.js';
import { AOI_NOTICE_KEY } from './repository.js';
import { newAoiId } from './snapshot.js';

const url = id => 'study-areas/' + encodeURIComponent(id);
export function areaChanged() {
  try { globalThis.localStorage?.setItem(AOI_NOTICE_KEY, newAoiId()); } catch { /* A refresh will also read the server. */ }
}

async function change(path, method, body) {
  const saved = await workspaceRequest(path, { method, body });
  areaChanged();
  return saved;
}

export const serverRepository = {
  list: () => workspaceRequest('study-areas'),
  save(input, { id = input.id || newAoiId(), label = input.label, expectedRevision } = {}) {
    const data = { label: label.trim(), source: input.source, geojson: input.geojson };
    return expectedRevision == null
      ? change('study-areas', 'POST', { id, ...data })
      : change(url(id), 'PATCH', { expected_revision: expectedRevision, ...data });
  },
  remove: row => change(url(row.id), 'DELETE', { expected_revision: row.revision }),
  restore: row => change(url(row.id) + '/restore', 'POST', { expected_revision: row.revision }),
};
