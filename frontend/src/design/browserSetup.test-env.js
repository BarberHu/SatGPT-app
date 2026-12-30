// Only the browser APIs missing from jsdom. Render the real Spectrum controls.
if (typeof window !== 'undefined') {
  window.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= query => ({
    media: query, matches: false, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  });
  window.CSS ??= {};
  window.CSS.escape ??= text => String(text).replace(/[^a-zA-Z0-9_-]/g, char => '\\' + char);
  window.CSS.supports ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.getAnimations ??= () => [];
}
