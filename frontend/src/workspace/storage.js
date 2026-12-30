import { ensureBrowserSession } from '../harness/browserSession.js';
import { publicPath } from '../utils/publicPath.js';

export const BASEMAP_KEY = 'satgpt:basemap:v1';
export const REASONING_KEY = 'satgpt:harness:reasoning-effort';
const plain = key => key === BASEMAP_KEY || key === REASONING_KEY;
const serialise = (key, value) => value == null || plain(key) ? value : JSON.stringify(value);
export const decodeSetting = (key, text) => plain(key) || text == null ? text : JSON.parse(text);

let scope, storage, boot;
export const onServer = () => Boolean(scope);
export const workspaceStorage = () => storage || globalThis.localStorage;

export async function workspaceRequest(path, { method = 'GET', body, signal, keepalive = false } = {}) {
  const response = await fetch(publicPath('/api/' + path), {
    credentials: 'same-origin', cache: 'no-store', method, signal: signal || AbortSignal.timeout(15000),
    headers: { ...(scope && { 'X-Workspace-Scope': scope }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body), keepalive,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail;
    const error = new Error(typeof detail === 'string' ? detail : 'Unable to save workspace data. Reload and retry.');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// Synchronous reads for the existing map stores. Each key has an independent revision and write queue.
export class ServerSettings {
  constructor(settings, request = workspaceRequest) {
    this.request = request;
    this.entries = new Map(settings.map(({ key, value, revision }) => [key, {
      value: serialise(key, value), revision, dirty: false,
    }]));
    this.listeners = new Set();
  }
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  notify() { this.listeners.forEach(listener => listener()); }
  getItem(key) { return this.entries.get(key)?.value ?? null; }
  removeItem(key) {
    // A deleted conversation is already hidden by the server. Never write to a deleted chat.
    const entry = this.entries.get(key);
    if (entry) { clearTimeout(entry.timer); this.entries.delete(key); this.notify(); }
  }
  setItem(key, value) {
    const entry = this.entries.get(key) || { revision: 0 };
    if (entry.value === value) return;
    entry.value = value;
    entry.dirty = true;
    this.entries.set(key, entry);
    clearTimeout(entry.timer);
    if (!entry.error) entry.timer = setTimeout(() => this.save(key, entry), 160);
    this.notify();
  }
  async save(key, entry, leaving = false) {
    clearTimeout(entry.timer);
    if (!entry.dirty || entry.error || this.entries.get(key) !== entry) return;
    if (entry.pending) return entry.pending;
    entry.pending = (async () => {
      while (entry.dirty && this.entries.get(key) === entry) {
        const value = entry.value;
        const body = { key, value: decodeSetting(key, value), expected_revision: entry.revision };
        const result = await this.request('workspace', {
          method: 'PUT', body, keepalive: leaving && new Blob([JSON.stringify(body)]).size < 60000,
        });
        entry.revision = result.revision;
        entry.dirty = entry.value !== value;
      }
    })().catch(error => { entry.error = error; }).finally(() => { entry.pending = null; this.notify(); });
    return entry.pending;
  }
  status = () => {
    const items = [...this.entries.values()];
    if (items.some(e => [404,409].includes(e.error?.status))) return 'conflict';
    if (items.some(e => e.error)) return 'error';
    return items.some(e => e.dirty) ? 'saving' : 'ready';
  };
  async flush({ retry = false, leaving = false } = {}) {
    await Promise.all([...this.entries].map(([key, entry]) => {
      if (retry && ![404,409].includes(entry.error?.status)) entry.error = null;
      return this.save(key, entry, leaving);
    }));
    return this.status() === 'ready';
  }
}

export function initializeWorkspace() {
  if (!boot) boot = (async () => {
    await ensureBrowserSession();
    const result = await workspaceRequest('workspace');
    if (result.storage === 'local') return null;
    if (result.storage !== 'postgresql' || !result.scope || !Array.isArray(result.settings))
      throw new Error('Unknown workspace storage.');
    storage = new ServerSettings(result.settings);
    scope = result.scope;
    return storage;
  })().catch(error => { boot = null; throw error; });
  return boot;
}
