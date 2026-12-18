import * as T from 'three';
export type V = T.Vector3;
export const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
export const tau = Math.PI * 2;
export const polar = (o: V, a: number, r: number, h = 0) =>
  v(o.x + r * Math.cos(a), o.y + h, o.z + r * Math.sin(a));

// Group opaque strokes by layer. Independent face normals keep the ink facets crisp.
export class Strokes {
  private points: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  kind = 3;
  // Fit one plant to its bed before normals are calculated.
  fitDepth(center: number, scale: number, draw: () => void) {
    const start = this.points.length;
    draw();
    for (let i = start + 2; i < this.points.length; i += 3)
      this.points[i] = center + (this.points[i] - center) * scale;
  }
  // Optional per-vertex encoding for flexible plant strokes.
  kindAt?: (p: V) => number;
  face(c: number, ...points: V[]) {
    const i = this.points.length / 3;
    for (const p of points) {
      this.points.push(p.x, p.y, p.z);
      this.colors.push(c >> 16, (c >> 8) & 255, c & 255, this.kindAt?.(p) ?? this.kind);
    }
    for (let j = 2; j < points.length; j++) this.indices.push(i, i + j - 1, i + j);
  }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: number) {
    const corners = (a: number) => [
      v(x - w / 2, a, z - d / 2),
      v(x - w / 2, a, z + d / 2),
      v(x + w / 2, a, z + d / 2),
      v(x + w / 2, a, z - d / 2),
    ];
    const a = corners(y - h / 2),
      b = corners(y + h / 2);
    this.face(c, ...b);
    this.face(c, ...[...a].reverse());
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.face(c, a[i], a[j], b[j], b[i]);
    }
  }
  stroke(a: V, b: V, r: number, c: number, end = r, n = 5) {
    const axis = b.clone().sub(a).normalize();
    const u = axis
      .clone()
      .cross(Math.abs(axis.y) > 0.9 ? v(1, 0, 0) : v(0, 1, 0))
      .normalize();
    const w = axis.clone().cross(u);
    const ring = (p: V, size: number) =>
      Array.from({ length: n }, (_, i) =>
        p
          .clone()
          .addScaledVector(u, size * Math.cos((tau * i) / n))
          .addScaledVector(w, size * Math.sin((tau * i) / n)),
      );
    const lo = ring(a, r),
      hi = ring(b, end);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.face(c, lo[i], lo[j], hi[j], hi[i]);
    }
    this.face(c, ...hi);
  }
  finish() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.points, 3));
    g.setAttribute('pigment', new T.Uint8BufferAttribute(this.colors, 4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}
