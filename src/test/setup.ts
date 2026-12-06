// Radix uses real pointer capture in browsers; JSDOM omits these browser APIs.
if (typeof HTMLElement !== "undefined") {
  HTMLElement.prototype.hasPointerCapture ||= () => false;
  HTMLElement.prototype.setPointerCapture ||= () => {};
  HTMLElement.prototype.releasePointerCapture ||= () => {};
  HTMLElement.prototype.scrollIntoView ||= () => {};
  if (!window.PointerEvent) window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}
