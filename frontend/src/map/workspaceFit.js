// Apply transient padding only on an explicit fit. Folding or resizing a panel
// never sets map padding, changes the camera, or narrows the analysis bounds.
export function fitWorkspaceBounds(map, bounds, options = {}, eventData) {
  const container = map.getContainer();
  const root = container.closest('.satgpt-root');
  const area = container.getBoundingClientRect();
  if (!root || !area.width || !area.height || typeof options.padding === 'object') {
    return map.fitBounds(bounds, options, eventData);
  }
  const margin = options.padding ?? 24;
  const padding = { left: margin, right: margin, top: margin, bottom: margin };
  for (const panel of root.querySelectorAll('.workspace-float, .workspace-layer-panel, .agent-map-context')) {
    const box = panel.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(panel).visibility === 'hidden') continue;
    if (panel.classList.contains('workspace-float')) {
      if (box.width > area.width * 0.75) padding.bottom = Math.max(padding.bottom, area.bottom - box.top + 12);
      else padding.left = Math.max(padding.left, box.right - area.left + 16);
    } else if (panel.classList.contains('workspace-layer-panel')) {
      padding.top = Math.max(padding.top, box.bottom - area.top + 12);
    } else {
      padding.bottom = Math.max(padding.bottom, area.bottom - box.top + 12);
    }
  }
  if (area.height - padding.top - padding.bottom < 96) padding.bottom = margin;
  if (area.width - padding.left - padding.right < 96) padding.left = margin;
  return map.fitBounds(bounds, { ...options, padding }, eventData);
}
