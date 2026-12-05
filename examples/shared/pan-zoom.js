// Pan and zoom a press's view by touch, mouse and trackpad, for the examples (not part of the
// library: an app wires its own gestures to press.view).
//
//   one finger or mouse drag   pan
//   two fingers                pinch to zoom, and pan
//   trackpad two-finger scroll pan; trackpad pinch (and ctrl + wheel) zooms
//   mouse wheel                zoom
//
// `inside(x, y)` (canvas pixels) limits where gestures start. Returns { dragging() }.

// biome-ignore lint/correctness/noUnusedVariables: a global for the example pages
function panZoom(p, press, { inside = () => true, minZoom = 0.1, maxZoom = 8 } = {}) {
  const el = p.canvas;
  el.style.touchAction = "none";
  const pts = new Map();
  let last = null;

  const local = (e) => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  // Zoom by k about the canvas point (x, y), keeping the sheet under it in place.
  const zoomAbout = (k, x, y) => {
    const v = press.view;
    const z = Math.min(maxZoom, Math.max(minZoom, v.zoom * k));
    v.x += x / v.zoom - x / z;
    v.y += y / v.zoom - y / z;
    v.zoom = z;
  };
  // Centroid and spread of the pointers down.
  const shape = () => {
    const a = [...pts.values()];
    const cx = a.reduce((s, q) => s + q[0], 0) / a.length;
    const cy = a.reduce((s, q) => s + q[1], 0) / a.length;
    const d = a.length > 1 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0;
    return { cx, cy, d };
  };

  el.addEventListener("pointerdown", (e) => {
    const q = local(e);
    if (!pts.size && !inside(q[0], q[1])) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks; the gesture still works without capture.
    }
    pts.set(e.pointerId, q);
    last = shape();
  });
  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, local(e));
    const now = shape();
    const v = press.view;
    v.x -= (now.cx - last.cx) / v.zoom;
    v.y -= (now.cy - last.cy) / v.zoom;
    if (last.d > 0 && now.d > 0) zoomAbout(now.d / last.d, now.cx, now.cy);
    last = now;
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    last = pts.size ? shape() : null;
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);

  el.addEventListener(
    "wheel",
    (e) => {
      const [x, y] = local(e);
      if (!inside(x, y)) return;
      e.preventDefault();
      // Lines or pages to pixels.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      // A trackpad pinch arrives as ctrl + wheel. A mouse wheel moves in whole notches (large
      // steps, no sideways part); a trackpad scrolls in small steps, often sideways too.
      const mouseWheel = e.deltaMode !== 0 || (dx === 0 && Math.abs(dy) >= 50 && Number.isInteger(dy));
      if (e.ctrlKey) zoomAbout(Math.exp(-dy * 0.01), x, y);
      else if (mouseWheel) zoomAbout(Math.exp(-dy * 0.0015), x, y);
      else {
        press.view.x += dx / press.view.zoom;
        press.view.y += dy / press.view.zoom;
      }
    },
    { passive: false },
  );
  // Safari's trackpad pinch on Mac.
  let g0 = 1;
  el.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    g0 = 1;
  });
  el.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    zoomAbout(e.scale / g0, x, y);
    g0 = e.scale;
  });

  return { dragging: () => pts.size > 0 };
}
