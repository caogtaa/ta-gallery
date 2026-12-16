// Split a rectangle at the physical texture seams, including negative world coordinates.
export function wrappedRects(x: number, y: number, w: number, h: number, n: number) {
  const split = (a: number, l: number) => {
    const s = ((a % n) + n) % n;
    return l >= n
      ? [[0, n]]
      : l <= 0
        ? []
        : s + l <= n
          ? [[s, l]]
          : [
              [s, n - s],
              [0, s + l - n],
            ];
  };
  return split(x, w).flatMap(([a, b]) => split(y, h).map(([c, d]) => [a, c, b, d] as const));
}
// The horizontal strip excludes the corner already covered by the vertical strip.
export function exposed(x: number, y: number, dx: number, dy: number, n: number) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) >= n) return wrappedRects(x, y, n, n, n);
  return [
    ...wrappedRects(x + (dx > 0 ? n - dx : 0), y, Math.abs(dx), n, n),
    ...wrappedRects(x + Math.max(0, -dx), y + (dy > 0 ? n - dy : 0), n - Math.abs(dx), Math.abs(dy), n),
  ];
}
