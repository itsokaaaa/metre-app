// Carousel order
const SHAPES = ['square', 'rectangle', 'L0', 'L90', 'L180', 'L270'];

// Default bounding-box dimensions for each shape (px)
export const SHAPE_DEFAULTS = {
  square:    { w: 120, h: 120 },
  rectangle: { w: 180, h: 100 },
  L0:        { w: 160, h: 160 },
  L90:       { w: 160, h: 160 },
  L180:      { w: 160, h: 160 },
  L270:      { w: 160, h: 160 },
};

// Area-centroid of each shape as fraction of (w, h), used to position the label
// L shapes fill 3 of the 4 quadrants; centroid lands at (5/12, 5/12) of the bounding box
// in the quadrant opposite the missing corner.
const TEXT_ANCHOR = {
  square:    [0.500, 0.500],
  rectangle: [0.500, 0.500],
  L0:        [0.417, 0.417], // missing: bottom-right
  L90:       [0.583, 0.417], // missing: bottom-left
  L180:      [0.583, 0.583], // missing: top-left
  L270:      [0.417, 0.583], // missing: top-right
};

export function nextShape(current) {
  const i = SHAPES.indexOf(current);
  return SHAPES[(i + 1) % SHAPES.length];
}

// Returns pixel [x, y] for the label inside the shape
export function labelAnchor(shape, x, y, w, h, polygon = null) {
  if (shape === 'custom' && polygon && polygon.length) {
    const cx = polygon.reduce((s, p) => s + p[0], 0) / polygon.length;
    const cy = polygon.reduce((s, p) => s + p[1], 0) / polygon.length;
    return [cx, cy];
  }
  const [fx, fy] = TEXT_ANCHOR[shape] ?? [0.5, 0.5];
  return [x + w * fx, y + h * fy];
}

// Maps unit-grid points → absolute SVG pixels
function unitToPixels(pts, x, y, uw, uh) {
  return pts.map(([ux, uy]) => [x + ux * uw, y + uy * uh]);
}

// Returns the polygon vertex array [[x,y], ...] for a shape at (x,y) with size (w,h).
// L-shapes use a 2×2 unit grid; each unit = (w/2, h/2).
// Winding: clockwise (SVG fill convention).
//
//   L0 (missing bottom-right):   L90 (missing bottom-left):
//     ██                            ██
//     █                              █
//
//   L180 (missing top-left):     L270 (missing top-right):
//      █                           █
//     ██                           ██
export function getPolygonPoints(shape, x, y, w, h, polygon = null) {
  if (shape === 'custom' && polygon) return polygon;
  const hw = w / 2, hh = h / 2;
  switch (shape) {
    case 'square':
    case 'rectangle':
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    case 'L0':
      return unitToPixels([[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]], x, y, hw, hh);
    case 'L90':
      return unitToPixels([[2,0],[2,2],[1,2],[1,1],[0,1],[0,0]], x, y, hw, hh);
    case 'L180':
      return unitToPixels([[2,2],[0,2],[0,1],[1,1],[1,0],[2,0]], x, y, hw, hh);
    case 'L270':
      return unitToPixels([[0,2],[0,0],[1,0],[1,1],[2,1],[2,2]], x, y, hw, hh);
    default:
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
}
