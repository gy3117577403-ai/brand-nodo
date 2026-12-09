type Cover = { image: HTMLImageElement; url: string; bounds: DOMRect };

export function visibleCoverBounds(image: HTMLElement) {
  const bounds = image.getBoundingClientRect();
  if (bounds.width && bounds.height && bounds.right > 0 && bounds.bottom > 0 &&
      bounds.left < window.innerWidth && bounds.top < window.innerHeight) return bounds;
}

export function readPriceCover(trigger: HTMLElement): Cover | undefined {
  const image = trigger.closest(".price-card")?.querySelector("img");
  const bounds = image && visibleCoverBounds(image);
  if (image?.complete && image.naturalWidth && bounds) return { image, url: image.currentSrc || image.src, bounds };
}

export function viewportAtRest(viewport: HTMLElement) {
  const bounds = viewport.getBoundingClientRect();
  const panel = viewport.closest<HTMLElement>(".price-modal");
  if (!panel) return bounds;
  const transform = getComputedStyle(panel).transform;
  if (transform === "none") return bounds;
  const { a: scaleX, d: scaleY, e: x, f: y } = new DOMMatrixReadOnly(transform);
  const current = panel.getBoundingClientRect();
  const width = current.width / scaleX;
  const height = current.height / scaleY;
  return new DOMRect(
    current.left - x + (current.width - width) / 2 + (bounds.left - current.left) / scaleX,
    current.top - y + (current.height - height) / 2 + (bounds.top - current.top) / scaleY,
    bounds.width / scaleX,
    bounds.height / scaleY,
  );
}

export function flyPriceCover(url: string, from: DOMRect, to: DOMRect, direction: "open" | "return", finish?: () => void) {
  const photo = document.createElement("img");
  photo.src = url;
  photo.alt = "";
  photo.setAttribute("aria-hidden", "true");
  photo.className = "price-cover-flight";
  photo.dataset.priceFlight = direction;
  Object.assign(photo.style, { width: to.width + "px", height: to.height + "px" });
  document.body.append(photo);
  const animation = photo.animate([
    { transform: `translate(${from.left}px, ${from.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 1 },
    { transform: `translate(${to.left}px, ${to.top}px)`, opacity: direction === "return" ? .96 : 1 },
  ], { duration: direction === "return" ? 240 : 320, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" });
  animation.finished.then(() => { photo.remove(); finish?.(); }, () => {});
  return {
    currentBounds: () => photo.isConnected ? photo.getBoundingClientRect() : undefined,
    cancel: () => { animation.cancel(); photo.remove(); },
  };
}
