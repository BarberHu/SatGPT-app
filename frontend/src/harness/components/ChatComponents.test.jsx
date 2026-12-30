import React, { act } from 'react';
import userEvent from '@testing-library/user-event';
import { createRoot } from 'react-dom/client';
import Composer from './Composer';
import Markdown from './Markdown';
import MessageList from './MessageList';
import { chatViewModel } from '../chatViewModel';

let root, node;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  node = document.createElement('div'); document.body.appendChild(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount()); node.remove(); delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

test('composer supports Enter, Shift+Enter, IME composition and running state without upload controls', async () => {
  const send = vi.fn();
  await act(async () => root.render(<Composer value={'hello\nworld'} onChange={() => {}} onSend={send} mapReady />));
  const input = node.querySelector('textarea');
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })));
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
  expect(send).not.toHaveBeenCalled();
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(send).toHaveBeenCalledTimes(1);
  expect(node.querySelector('input[type=file]')).toBeNull();
  const stop = vi.fn();
  await act(async () => root.render(<Composer value="" onChange={() => {}} onSend={send} onStop={stop} busy disabled />));
  expect(node.querySelector('[aria-label="Stop response"]').disabled).toBe(false);
  expect(node.querySelector('[aria-label="Stop response"]').getAttribute('aria-label')).toBe('Stop response');
  await act(async () => node.querySelector('[aria-label="Stop response"]').click());
  expect(stop).toHaveBeenCalledTimes(1);
});

test('composer explains when a model offers only its default and still allows sending', async () => {
  const send = vi.fn(), retry = vi.fn();
  await act(async () => root.render(<Composer value="Use the default" onSend={send} mapReady
    reasoning={{ model: 'Plain model', levels: [], status: 'ready' }} reasoningEffort="" onReasoningRetry={retry} />));
  await act(async () => node.querySelector('.agent-reasoning-trigger').click());
  const panel = document.querySelector('.agent-reasoning-status');
  expect(panel.textContent).toBe('This model uses the server default.');
  expect(panel.getAttribute('aria-disabled')).toBe('true');
  await act(async () => node.querySelector('button[type=submit]').click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(retry).not.toHaveBeenCalled();
});

test('clicking outside the reasoning menu dismisses it without changing the level or sending', async () => {
  const onChange = vi.fn(), onSend = vi.fn();
  await act(async () => root.render(<Composer value="Test draft" onSend={onSend} mapReady
    reasoning={{ model: 'Test model', status: 'ready', levels: [{ id: 'low', name: 'Low' }] }}
    reasoningEffort="low" onReasoningChange={onChange} />));
  const trigger = node.querySelector('.agent-reasoning-trigger');
  await act(async () => trigger.click());
  expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
  await act(async () => userEvent.setup().click(document.body));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(onChange).not.toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalled();
});

test('the composer ignores legacy IME confirmation and rejects empty or pending submissions', async () => {
  const onSend = vi.fn();
  const render = (value, pending = false) => act(async () => root.render(
    <Composer value={value} onChange={() => {}} onSend={onSend} pending={pending} mapReady />
  ));
  const enter = (keyCode = 13) => act(async () => node.querySelector('textarea').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', keyCode, bubbles: true, cancelable: true })
  ));
  await render('Test IME');
  await enter(229);
  await render('  ');
  await enter();
  await render('Next draft', true);
  await enter();
  expect(onSend).not.toHaveBeenCalled();
  await render('Next draft');
  await enter();
  expect(onSend).toHaveBeenCalledTimes(1);
});

test('the selected result opens in a named preview dialog and Escape closes it', async () => {
  const { items } = chatViewModel([{ id: 'reply', role: 'assistant', content: 'Test result', previews: [
    { name: 'First', url: '/first.png' }, { name: 'Second', url: '/second.png' },
  ] }]);
  await act(async () => root.render(<MessageList items={items} />));
  await act(async () => node.querySelector('[aria-label="View Second"]').click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain('Second');
  expect(dialog.querySelector('img[alt="Second"]').getAttribute('src')).toContain('/second.png');
  expect(dialog.querySelector('img[alt="First"]')).toBeNull();
  await act(async () => dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test('composer shows the current analysis area and prevents sending during edits', async () => {
  const send = vi.fn(), edit = vi.fn(), clear = vi.fn(), cancel = vi.fn();
  const triangle = { type: 'Polygon', coordinates: [[[0, 0], [.01, 0], [0, .01], [0, 0]]] };
  const render = region => act(async () => root.render(<Composer value="Analyze this area" onChange={() => {}} onSend={send} mapReady
    region={{ ready: true, clear, cancel, ...region }} onEditRegion={edit} />));
  const area = () => node.querySelector('[aria-label="Analysis area"]');
  await render({});
  expect(area().textContent).toContain('Current map view');
  await render({ confirmed: triangle });
  expect(node.querySelectorAll('[aria-label="Analysis area"]')).toHaveLength(1);
  expect(node.querySelector('textarea').compareDocumentPosition(area()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(area().querySelector('[role="status"]').textContent).toMatch(/^Area 1 ·/);
  await act(async () => area().querySelector('[aria-label="Edit analysis area"]').click());
  await act(async () => area().querySelector('[aria-label="Clear analysis area"]').click());
  expect(edit).toHaveBeenCalledTimes(1);
  expect(clear).toHaveBeenCalledTimes(1);
  await render({ editing: true });
  expect(area().textContent).toContain('Drawing polygon…');
  expect(area().querySelector('[aria-label="Edit analysis area"]')).toBeNull();
  expect(node.querySelector('button[type="submit"]').disabled).toBe(true);
  await act(async () => node.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(send).not.toHaveBeenCalled();
  await render({ editing: true, canConfirm: true });
  expect(area().textContent).toContain('Confirm area on map');
  await act(async () => area().querySelector('[aria-label="Cancel area editing"]').click());
  expect(cancel).toHaveBeenCalledTimes(1);
});

test('Streamdown renders partial code fences, lists and GFM tables while streaming', async () => {
  await act(async () => root.render(<Markdown streaming text={'1. first\n2. second\n\n| Data | Value |\n| --- | --- |\n| Rain | 3 |\n\n```python\nresult = ee.Number(1)'} />));
  expect(node.querySelectorAll('ol li')).toHaveLength(2);
  expect(node.querySelector('table').textContent).toContain('Rain');
  expect(node.querySelector('pre code').textContent).toContain('result = ee.Number(1)');
  await act(async () => root.render(<Markdown text={'```python\nresult = ee.Number(2)\n```'} />));
  expect(node.querySelectorAll('pre')).toHaveLength(1);
  expect(node.textContent).not.toContain('ee.Number(1)');
  expect(node.querySelector('pre code').textContent).toBe('result = ee.Number(2)');
});

test('message scrolling follows only near the bottom and offers an explicit jump', async () => {
  const item = text => ({ id: 'message', role: 'assistant', text, steps: [], layers: [], attachments: [], code: '', streaming: true });
  await act(async () => root.render(<MessageList items={[item('first')]} onFocusLayer={() => {}} />));
  const scroll = node.querySelector('[role=log]');
  Object.defineProperty(scroll, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(scroll, 'clientHeight', { value: 500, configurable: true });
  scroll.scrollTop = 200;
  await act(async () => scroll.dispatchEvent(new Event('scroll', { bubbles: true })));
  await act(async () => root.render(<MessageList items={[item('second delta')]} onFocusLayer={() => {}} />));
  expect(scroll.scrollTop).toBe(200);
  expect(node.textContent).toContain('Jump to latest');
  await act(async () => node.querySelector('.agent-jump button').click());
  expect(scroll.scrollTop).toBe(2000);
  await act(async () => root.render(<MessageList items={[item('third delta')]} onFocusLayer={() => {}} />));
  expect(scroll.scrollTop).toBe(2000);
  // An upward gesture disables following even within the 96px bottom zone.
  scroll.scrollTop = 1490;
  await act(async () => scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true })));
  await act(async () => scroll.dispatchEvent(new Event('scroll', { bubbles: true })));
  await act(async () => root.render(<MessageList items={[item('fourth delta')]} onFocusLayer={() => {}} />));
  expect(scroll.scrollTop).toBe(1490);
  expect(node.textContent).toContain('Jump to latest');
});

test('view model keeps committed reasoning separate from final answer', () => {
  const model = chatViewModel([{ id: 'm', role: 'assistant', content: 'body', job_id: 'job',
    timeline: [{ id: 'reason', seq: 1, kind: 'reasoning', text: 'model thought', committed: true },
      { id: 'tool', seq: 2, kind: 'tool', name: 'gee_eval', arguments: 'params', result: 'result', status: 'done', committed: true }],
    code: 'result = 1', previews: [{ url: '/api/previews/p.png' }], layers: [{ name: 'layer' }],
  }], { id: 'job', status: 'completed', output: { message: 'body' } }, null);
  expect(model.items).toHaveLength(1);
  expect(model.items[0].text).toBe('body');
  expect(model.items[0].timeline.map(row => row.kind)).toEqual(['reasoning', 'tool']);
  expect(model.items[0].timeline[1].arguments).toBe('params');
  expect(model.items[0].timeline[0].text).toBe('model thought');
  expect(model.items[0].text).not.toContain('model thought');
  expect(model.items[0].attachments[0].type).toBe('image');
  expect(model.items[0].layers[0].id).toBe('job-0');
});

test('development usage and estimated cost render once below the answer and survive switching to history', async () => {
  const usage = { status: 'complete', input_tokens: 9_825, output_tokens: 74, total_tokens: 9_899,
    estimated_cost: { currency: 'USD', amount: '0.001568755', reference_route: 'DeepSeek' } };
  const task = { id: 'job', status: 'completed', output: { message: 'Test answer' }, dev_turn_usage: usage };
  const history = { id: 'reply', role: 'assistant', job_id: 'job', content: 'Test answer', dev_turn_usage: usage };
  const render = messages => act(async () => root.render(<MessageList items={chatViewModel(messages, task, null).items} />));
  for (const messages of [[], [history]]) {
    await render(messages);
    const rows = node.querySelectorAll('[aria-label="Turn usage"]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('9,899 tokens (9,825 input, 74 output)');
    expect(rows[0].textContent).toContain('Estimated cost $0.001569 (DeepSeek list rates)');
    expect(node.querySelector('.agent-markdown').compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  await render([{ ...history, dev_turn_usage: { ...usage, status: 'partial', estimated_cost: undefined } }]);
  expect(node.querySelector('[aria-label="Turn usage"]').textContent).toContain('Partial usage');
  expect(node.querySelector('[aria-label="Turn usage"]').textContent).toContain('Estimated cost unavailable');
  await render([{ ...history, dev_turn_usage: { ...usage, estimated_cost: undefined } }]);
  expect(node.querySelector('[aria-label="Turn usage"]').textContent).toContain('Estimated cost unavailable');
  await render([{ ...history, dev_turn_usage: { status: 'unavailable' } }]);
  expect(node.querySelector('[aria-label="Turn usage"]').textContent).toContain('Token usage unavailable');
  await render([{ ...history, dev_turn_usage: undefined }]);
  expect(node.querySelector('[aria-label="Turn usage"]')).toBeNull();
});

test('live reasoning is available on demand without covering the answer', async () => {
  const { default: ChatMessage } = await import('./ChatMessage');
  await act(async () => root.render(<ChatMessage message={{ id: 'task', role: 'assistant', text: 'answer',
    pending: true, timeline: [{ id: 'r', kind: 'reasoning', text: 'thinking live', streaming: true }],
    steps: [], attachments: [], layers: [], streaming: true }} />));
  const panel = node.querySelector('[aria-label="Run timeline"]');
  expect((panel.querySelector('button[aria-expanded]').getAttribute('aria-expanded') === 'true')).toBe(false);
  expect(panel.contains(node.querySelector('.agent-markdown'))).toBe(false);
  await act(async () => panel.querySelector('button[aria-expanded]').click());
  expect((panel.querySelector('button[aria-expanded]').getAttribute('aria-expanded') === 'true')).toBe(true);
  expect(panel.textContent).toContain('thinking live');
  expect((node.querySelector('[data-kind="reasoning"]').querySelector('button[aria-expanded]').getAttribute('aria-expanded') === 'true')).toBe(false);
  expect(node.querySelector('.agent-markdown').textContent).toBe('answer');
});
