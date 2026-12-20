/**
 * Digital zoom of a video tile (no DOM: also used by the Node tests). The view is `transform: scale(z) translate(x%, y%)`:
 * `x` / `y` are the pan in percent of the tile, kept so the picture always covers the tile.
 */

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;

export interface ZoomView {
  z: number;
  x: number;
  y: number;
}

export const ZOOM_RESET: ZoomView = { z: 1, x: 0, y: 0 };

const clampPan = (v: number, z: number) => {
  const max = 50 * (1 - 1 / z);
  return Math.max(-max, Math.min(max, v));
};

function settle(z: number, x: number, y: number): ZoomView {
  const zz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  if (zz === 1) return ZOOM_RESET;
  return { z: zz, x: clampPan(x, zz), y: clampPan(y, zz) };
}

/**
 * Zoom to `z`, keeping the picture point under (fx, fy) in place. fx / fy: the pointer position in the tile from its
 * centre, as a fraction of its size (-0.5…0.5); 0, 0 zooms on the centre.
 */
export function zoomAt(v: ZoomView, z: number, fx = 0, fy = 0): ZoomView {
  const zz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  const x = (fx / zz - fx / v.z) * 100 + v.x;
  const y = (fy / zz - fy / v.z) * 100 + v.y;
  return settle(zz, x, y);
}

/** Move the zoomed picture by a drag of (dx, dy) in fractions of the tile size. */
export function panBy(v: ZoomView, dx: number, dy: number): ZoomView {
  return settle(v.z, v.x + (dx / v.z) * 100, v.y + (dy / v.z) * 100);
}

export function zoomTransform(v: ZoomView): string | undefined {
  return v.z === 1 ? undefined : `scale(${v.z}) translate(${v.x}%, ${v.y}%)`;
}
