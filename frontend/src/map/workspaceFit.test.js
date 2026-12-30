import { expect, test, vi } from 'vitest';
import { fitWorkspaceBounds } from './workspaceFit';

const bounds = [[101, 12], [102, 13]];
function fixture(width, height) {
  const root = document.createElement('div');
  root.className = 'satgpt-root';
  function element(name, box) {
    const node = document.createElement('div');
    node.className = name;
    node.getBoundingClientRect = () => box;
    root.append(node);
    return node;
  }
  const canvas = element('map', { left: 0, top: 60, bottom: height + 60, width, height });
  const map = { getContainer: () => canvas, fitBounds: vi.fn() };
  return { map, element };
}

test('a requested fit leaves the target clear of the open library and current layers', () => {
  const { map, element } = fixture(1440, 840);
  element('workspace-float', { width: 356, right: 372, height: 784 });
  element('workspace-float', { width: 0, height: 0 });
  element('workspace-layer-panel', { bottom: 175, width: 360, height: 99 });
  const options = { duration: 600, padding: 50 };
  fitWorkspaceBounds(map, bounds, options);
  expect(map.fitBounds).toHaveBeenCalledWith(bounds, {
    duration: 600, padding: { left: 388, top: 127, right: 50, bottom: 50 },
  }, undefined);
  expect(options.padding).toBe(50);
});

test('an open bottom sheet leaves the upper map visible, hidden layers reserve no space', () => {
  const { map, element } = fixture(390, 743);
  element('workspace-float', { width: 370, height: 521, top: 214 });
  element('workspace-layer-panel', { width: 330, height: 80, bottom: 171 }).style.visibility = 'hidden';
  fitWorkspaceBounds(map, bounds);
  expect(map.fitBounds.mock.calls[0][1].padding).toEqual({ left: 24, right: 24, top: 24, bottom: 601 });
});
