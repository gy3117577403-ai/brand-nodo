type NavigationOptions = {
  sheet: () => HTMLElement | null;
  zoomBy: (factor: number) => void;
  allowPan?: boolean;
  controls?: { wheel: (event: WheelEvent, delta: number) => void; startPan: () => boolean };
};

export function resetDrawingPosition(frame: HTMLElement) {
  frame.removeAttribute("data-pan-room");
  frame.scrollTo(0, 0);
}

// Give a fitted sheet room on every side without moving the point being viewed.
export function makePanRoom(frame: HTMLElement, sheet: HTMLElement) {
  if (frame.hasAttribute("data-pan-room")) return;
  const before = sheet.getBoundingClientRect();
  frame.style.setProperty("--pan-x", Math.ceil(frame.clientWidth / 2) + "px");
  frame.style.setProperty("--pan-y", Math.ceil(frame.clientHeight / 2) + "px");
  frame.setAttribute("data-pan-room", "");
  const after = sheet.getBoundingClientRect();
  frame.scrollBy(after.left - before.left, after.top - before.top);
}

export function attachDrawingNavigation(frame: HTMLElement, { sheet, zoomBy, controls, allowPan = true }: NavigationOptions) {
  const abort = new AbortController();
  const options = { signal: abort.signal };
  let pointer: number | null = null;
  let x = 0, y = 0;
  let dragging = false;

  function release() {
    const id = pointer;
    pointer = null;
    dragging = false;
    frame.removeAttribute("data-panning");
    if (id !== null && frame.hasPointerCapture(id)) frame.releasePointerCapture(id);
  }

  frame.addEventListener("wheel", event => {
    const page = sheet();
    if (!page || !event.deltaY || pointer !== null) return;
    event.preventDefault();
    const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1;
    const delta = Math.max(-240, Math.min(240, event.deltaY * step));
    if (controls) return controls.wheel(event, delta);
    makePanRoom(frame, page);
    const before = page.getBoundingClientRect();
    const u = (event.clientX - before.left) / before.width;
    const v = (event.clientY - before.top) / before.height;
    zoomBy(Math.exp(-delta * 0.002));
    const after = page.getBoundingClientRect();
    frame.scrollBy(after.left + u * after.width - event.clientX, after.top + v * after.height - event.clientY);
  }, { ...options, passive: false });

  frame.addEventListener("pointerdown", event => {
    if (!allowPan || pointer !== null || event.pointerType !== "mouse" || event.button !== 0 || !sheet()) return;
    if ((event.target as Element).closest("a, button, input, select, textarea, [contenteditable=true], .annotationEditor")) return;
    if (controls && !controls.startPan()) return;
    pointer = event.pointerId;
    x = event.clientX;
    y = event.clientY;
    event.preventDefault();
    frame.focus({ preventScroll: true });
  }, options);
  frame.addEventListener("pointermove", event => {
    if (event.pointerId !== pointer) return;
    const dx = event.clientX - x, dy = event.clientY - y;
    if (!dragging) {
      if (Math.hypot(dx, dy) < 3) return;
      const page = sheet();
      if (!page || !(event.buttons & 1)) return release();
      makePanRoom(frame, page);
      frame.setPointerCapture(event.pointerId);
      frame.setAttribute("data-panning", "");
      dragging = true;
    }
    event.preventDefault();
    frame.scrollBy(-dx, -dy);
    x = event.clientX;
    y = event.clientY;
  }, options);
  frame.addEventListener("pointerleave", () => { if (!dragging) release(); }, options);
  const endPointer = (event: PointerEvent) => { if (event.pointerId === pointer) release(); };
  window.addEventListener("pointerup", endPointer, { ...options, capture: true });
  window.addEventListener("pointercancel", endPointer, options);
  frame.addEventListener("lostpointercapture", endPointer, options);
  window.addEventListener("blur", release, options);
  return () => { release(); abort.abort(); };
}

// Drafts without a product use an image element instead of the selection canvas.
export function attachDraftImageNavigation(image: HTMLImageElement) {
  const frame = document.createElement("div");
  frame.className = "draft-image-frame";
  const stage = document.createElement("div");
  stage.className = "draft-image-stage";
  image.before(frame);
  frame.append(stage);
  stage.append(image);
  image.draggable = false;
  let zoom = 1;
  function sizeImage() {
    const fit = Math.min(frame.clientWidth / image.naturalWidth, frame.clientHeight / image.naturalHeight);
    image.style.width = Math.max(1, image.naturalWidth * fit * zoom) + "px";
    image.style.height = Math.max(1, image.naturalHeight * fit * zoom) + "px";
  }
  sizeImage();
  const resize = new ResizeObserver(sizeImage);
  resize.observe(frame);
  const detach = attachDrawingNavigation(frame, {
    sheet: () => image,
    zoomBy: factor => {
      zoom = Math.max(0.5, Math.min(4, zoom * factor));
      sizeImage();
    },
  });
  return () => {
    detach();
    resize.disconnect();
    frame.replaceWith(image);
    image.style.removeProperty("width");
    image.style.removeProperty("height");
  };
}
