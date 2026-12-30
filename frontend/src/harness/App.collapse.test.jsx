vi.mock('./browserSession.js', () => ({ ensureBrowserSession: async () => {} }));
beforeEach(() => sessionStorage.clear());
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ModeRoot from '../ModeRoot';
import { FakeMap } from '../map/tests/fakeMap';

vi.mock('mapbox-gl', async () => {
  const { FakeMap } = await import('../map/tests/fakeMap');
  return { default: { Map: FakeMap, NavigationControl: class { onAdd() { return document.createElement('div'); } onRemove() {} } } };
});
vi.mock('../map/config', () => ({ mapOptions: { token: 'pk.test', style: 'mapbox://styles/test' } }));
vi.mock('../App', async () => {
  const { SharedMapViewport } = await import('../map/SharedMapContext');
  return { default: ({ active }) => <SharedMapViewport active={active} /> };
});
vi.mock('../repositories/businessLayerRepository', async original => ({
  ...await original(), default: { load: async () => [], save: async () => {} },
}));

let node, root, media, listeners, sources, messages, activeTask, fetcher, rect;
const button = label => node.querySelector(`button[aria-label="${label}"]`);
const click = async element => act(async () => element.click());
const changeNarrow = async narrow => act(async () => {
  media.matches = narrow;
  for (const listener of listeners) listener(media);
});
const setDraft = async text => act(async () => {
  const input = node.querySelector('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
async function mount() {
  await act(async () => root.render(<ModeRoot />));
  // Wait for the lazy Agent bundle itself, including its shared Spectrum imports.
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(button('Collapse conversation panel')).not.toBeNull();
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); localStorage.clear(); sessionStorage.setItem('satgpt:mode', 'agent');
  FakeMap.instances = []; sources = []; listeners = new Set(); activeTask = null;
  messages = [{ id: 'question', role: 'user', content: 'Existing question', job_id: 'job' }];
  media = {
    matches: false,
    addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
    addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('EventSource', class { constructor() { this.close = vi.fn(); sources.push(this); } });
  fetcher = vi.fn(async url => ({ ok: true, json: async () => url.endsWith('/conversations')
    ? { conversations: [{ id: 'webgis-fold', title: 'Existing question', task_status: activeTask ? 'running' : null }] }
    : { conversation_id: 'webgis-fold', messages, active_task: activeTask } }));
  vi.stubGlobal('fetch', fetcher);
  rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 58, width: 1200, height: 742, right: 1200, bottom: 800,
  });
  node = document.createElement('div'); document.body.appendChild(node); root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount()); node.remove(); rect.mockRestore();
  vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

test('panel title control hides the whole conversation and restores the same width, draft and map', async () => {
  await mount();
  const panel = node.querySelector('.agent-chat-panel'), handle = panel.querySelector('.workspace-width-handle');
  const input = node.querySelector('textarea'), canvas = node.querySelector('canvas'), raw = FakeMap.instances[0];
  await setDraft('Retained draft');
  expect(handle.getAttribute('aria-valuenow')).toBe('480');
  expect(panel.contains(node.querySelector('.agent-map-workspace'))).toBe(false);
  expect(node.querySelector('.satgpt-topbar [aria-label="Collapse conversation panel"]')).toBeNull();
  expect(node.querySelector('.agent-conversation-header h2').textContent).toBe('Existing question');
  await click(button('Collapse conversation panel'));
  expect(panel.hidden).toBe(true); expect(handle.closest('[hidden]')).toBe(panel);
  expect(node.querySelector('.agent-history')).toBeNull();
  expect(node.querySelector('.harness-shell').dataset.chatCollapsed).toBe('true');
  const reopen = button('Open conversation panel');
  expect(reopen.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(reopen);
  await click(reopen);
  expect(panel.hidden).toBe(false); expect(handle.closest('[hidden]')).toBeNull();
  expect(handle.getAttribute('aria-valuenow')).toBe('480');
  expect(node.querySelector('textarea')).toBe(input); expect(input.value).toBe('Retained draft');
  expect(node.querySelector('.agent-history')).toBeNull();
  expect(button('Collapse conversation panel').getAttribute('aria-expanded')).toBe('true');
  expect(node.querySelector('canvas')).toBe(canvas); expect(FakeMap.instances).toHaveLength(1);
  expect(raw.remove).not.toHaveBeenCalled(); expect(raw.fitBounds).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
});

test('history opens inside the same panel and folding survives mode switches', async () => {
  await mount();
  await click(button('Open conversation history'));
  expect(node.querySelector('.agent-chat-panel .agent-history')).not.toBeNull();
  expect(node.querySelector('.agent-chat').hidden).toBe(true);
  const history = button('Close conversation history');
  await click(history);
  expect(node.querySelector('.agent-history')).toBeNull();
  expect(document.activeElement).toBe(node.querySelector('.agent-conversation-header [aria-label="Open conversation history"]'));
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(false);
  await click(button('Collapse conversation panel'));
  await click(node.querySelector('[data-mode="basic"][role="tab"]'));
  expect(button('Open conversation panel').closest('[inert]')).not.toBeNull();
  await click(node.querySelector('[data-mode="agent"][role="tab"]'));
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(true);
  await click(button('Open conversation panel'));
  expect(node.querySelector('.agent-history')).toBeNull();
  expect(node.querySelector('.agent-conversation-header [aria-label="Open conversation history"]').getAttribute('aria-expanded')).toBe('false');
  await click(node.querySelector('.agent-conversation-header [aria-label="Open conversation history"]'));
  expect(node.querySelector('.agent-history')).not.toBeNull();
  expect(document.activeElement).toBe(button('Close conversation history'));
});

test('folded conversations keep SSE and layers, and mark completion read only after reopening', async () => {
  activeTask = 'job'; await mount();
  expect(sources).toHaveLength(1);
  const emit = (id, status) => act(async () => sources[0].onmessage({ data: JSON.stringify({
    id, type: 'snapshot', task_id: 'job', task: { id: 'job', conversation_id: 'webgis-fold', status }, answer: null,
  }) }));
  await emit(1, 'running');
  await click(button('Collapse conversation panel'));
  expect(sources[0].close).not.toHaveBeenCalled();
  messages = [...messages, { id: 'answer', role: 'assistant', job_id: 'job', content: 'Completed while folded',
    layers: [{ name: 'Retained result', url: 'https://earthengine.googleapis.com/v1/projects/test/maps/result/tiles/{z}/{x}/{y}' }] }];
  activeTask = null;
  await emit(2, 'completed');
  const activity = () => JSON.parse(localStorage.getItem('satgpt:harness:conversation-activity'))['webgis-fold'];
  expect(activity().seen).toBe(false);
  expect(node.querySelector('.agent-map-layer').textContent).toContain('Retained result');
  expect(sources[0].close).toHaveBeenCalledTimes(1);
  await click(button('Open conversation panel'));
  expect(node.querySelector('.agent-markdown').textContent).toContain('Completed while folded');
  expect(activity().seen).toBe(true); expect(sources).toHaveLength(1);
  expect(FakeMap.instances).toHaveLength(1);
});

test('narrow Chat, Map and history stay reachable and returning to desktop restores folded state', async () => {
  await mount(); await setDraft('Draft across breakpoints');
  await click(button('Collapse conversation panel'));
  await changeNarrow(true);
  expect(button('Open conversation panel')).toBeNull();
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(false);
  const map = node.querySelector('.agent-map-workspace');
  await click(button('Collapse conversation panel'));
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(true);
  expect(map.closest('[hidden]')).toBeNull();
  await click(button('Open conversation panel'));
  await click(button('Open conversation history'));
  expect(node.querySelector('.agent-chat-panel .agent-conversation').textContent).toBe('Existing question');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await click(button('Close conversation history'));
  await changeNarrow(false);
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(true);
  await click(button('Open conversation panel'));
  expect(node.querySelector('textarea').value).toBe('Draft across breakpoints');
  expect(node.querySelector('.agent-map-workspace')).toBe(map);
  expect(FakeMap.instances).toHaveLength(1);
});

test('keyboard resizing respects limits and restores a preferred width without moving the map', async () => {
  await mount();
  const handle = node.querySelector('.agent-chat-panel [role="separator"][aria-valuenow]');
  const key = key => act(async () => handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  const width = () => Number(handle.getAttribute('aria-valuenow'));
  const raw = FakeMap.instances[0];
  const surface = node.querySelector('.satgpt-map-surface');
  const box = surface.style.cssText;
  await key('Home'); await key('ArrowLeft');
  expect(width()).toBe(360);
  await key('End'); await key('ArrowRight');
  expect(width()).toBe(Number(handle.getAttribute('aria-valuemax')));
  await key('Enter'); await key('ArrowRight');
  expect(width()).toBe(490);
  await click(button('Collapse conversation panel'));
  await click(button('Open conversation panel'));
  expect(width()).toBe(490);
  expect(surface.style.cssText).toBe(box);
  expect(raw.fitBounds).not.toHaveBeenCalled();
  expect(raw.easeTo).not.toHaveBeenCalled();
  expect(FakeMap.instances).toHaveLength(1);
});

test('Escape steps back from history before folding the panel and retaining its draft', async () => {
  await mount();
  await setDraft('Test keep draft');
  const escape = target => act(async () => target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await click(button('Open conversation history'));
  await escape(button('Close conversation history'));
  expect(node.querySelector('.agent-history')).toBeNull();
  await escape(node.querySelector('textarea'));
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(false);
  await escape(button('Collapse conversation panel'));
  expect(node.querySelector('.agent-chat-panel').hidden).toBe(true);
  await click(button('Open conversation panel'));
  expect(node.querySelector('textarea').value).toBe('Test keep draft');
});
