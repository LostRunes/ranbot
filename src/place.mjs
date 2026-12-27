// Where the overlay window goes. The bar is smaller than its transparent window (which leaves room for the reply box), so it is pinned to the
// side of the window nearest the screen edge: it can sit in any corner and its boxes open inwards.
export const W = 380, H = 330;
const PAD_X = 10, PAD_Y = 14; // same as the padding in renderer/style.css

/** Top centre of the screen. */
export const defaultPlace = (area) => clamp({ x: area.x + (area.width - W) / 2, y: area.y, ax: 'center', ay: 'top' }, area);

/** Keeps the whole window inside the usable part of the screen. */
export function clamp(p, area) {
  const fit = (v, min, max) => Math.round(Math.max(min, Math.min(v, max)));
  return { ...p, x: fit(p.x, area.x, area.x + area.width - W), y: fit(p.y, area.y, area.y + area.height - H) };
}

/** The user let go of the bar at this screen rectangle: pin it there. */
export function drop(pill, area) {
  const cx = (pill.x + pill.width / 2 - area.x) / area.width;
  const cy = (pill.y + pill.height / 2 - area.y) / area.height;
  const ax = cx < 1 / 3 ? 'left' : cx > 2 / 3 ? 'right' : 'center';
  const ay = cy < 1 / 2 ? 'top' : 'bottom';
  const x = { left: pill.x - PAD_X, center: pill.x + pill.width / 2 - W / 2, right: pill.x + pill.width + PAD_X - W }[ax];
  const y = ay === 'top' ? pill.y - PAD_Y : pill.y + pill.height + PAD_Y - H;
  return clamp({ x, y, ax, ay }, area);
}

/** Is this screen point on one of the areas (given relative to the window)? */
export const onAreas = (pt, win, areas) => areas.some((a) => {
  const x = pt.x - win.x - a.x, y = pt.y - win.y - a.y;
  return x >= 0 && y >= 0 && x < a.width && y < a.height;
});

export const isPlace = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y) && ['left', 'center', 'right'].includes(p.ax) && ['top', 'bottom'].includes(p.ay);
