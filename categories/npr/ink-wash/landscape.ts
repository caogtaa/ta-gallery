import * as THREE from 'three';

// Each peak is a stack of irregular contours, with a single shared pole.
// Reusing the angular frequencies along the slope carves long rock faces.
export function landscape() {
  const points: number[] = [],
    indices: number[] = [];
  function peak(
    x: number,
    z: number,
    h: number,
    rx: number,
    rz: number,
    lean: number,
    seed: number,
    steps = 56,
    rings = 30,
  ) {
    const first = points.length / 3;
    points.push(x + lean, h, z);
    const { sin, cos, pow, PI } = Math;
    for (let j = 1; j <= rings; j++) {
      const t = j / rings;
      const r = pow(t, 0.76 + 0.12 * sin(seed)) * (0.52 + 0.48 * t * t);
      for (let i = 0; i < steps; i++) {
        const a = (i * 2 * PI) / steps;
        const k = a + seed + t * 0.22 + 0.06 * sin(t * 8 + seed);
        const ridge =
          0.18 * sin(3 * k) + 0.12 * cos(7 * k + seed) + 0.082 * sin(12 * k + t) + 0.032 * cos(23 * k + 2 * t);
        const shelf = 0.045 * sin(t * 14 + seed) + 0.035 * sin(30 * t + 2 * a) + 0.02 * sin(t * 56 + 6 * k);
        const radius = r * (1 + ridge + shelf);
        const height =
          h *
          (1 - t) *
          (1 +
            Math.min(t * 3, 1) *
              (0.083 * sin(k * 4) + 0.047 * cos(k * 8 + t * 7) + 0.021 * sin(17 * a + j * 0.7)));
        points.push(
          x + rx * radius * cos(a) + lean * (1 - t) + rx * 0.063 * sin(t * 7) * sin(t * PI),
          height,
          z + rz * radius * sin(a),
        );
        const p = first + 1 + (j - 1) * steps + i,
          q = first + 1 + (j - 1) * steps + ((i + 1) % steps);
        if (j === 1) indices.push(first, q, p);
        else indices.push(p - steps, q - steps, p, p, q - steps, q);
      }
    }
  }

  // Distant ridges wrap around the lake so orbiting away from the title
  // still shows a complete landscape.
  for (let i = 0; i < 26; i++) {
    const a = (i * Math.PI) / 13;
    peak(
      30 * Math.sin(a),
      -5 - 29 * Math.cos(a),
      4 + 3 * (0.5 + 0.5 * Math.sin(i * 8.2)),
      10,
      8,
      1.6 * Math.cos(i),
      i,
      36,
      18,
    );
  }
  const ridges = [
    [1.4, -14, 8.12, 8.7, 6, 0.85],
    [5.1, -14, 7.02, 6.2, 5, -0.14],
    [-1.8, -12, 5.5, 5.25, 4.5, 1.55],
    [9.9, -10, 5.45, 5.4, 5.1, -0.95],
    [-10.7, -13, 4.32, 6.6, 4.2, -1.3],
    [-3.8, -5, 3.7, 4.45, 3.5, 0.65],
    [-2.23, -5.25, 3.21, 3.65, 3.48, 0.63],
    [-5.16, -4, 2.81, 3.3, 2.65, 1.05],
    [-1.1, -4.65, 1.36, 2.7, 2.42, 1.14],
    [2.52, -5.2, 1.52, 2.78, 2.34, -0.6],
    [5.43, -1.21, 4.05, 4.1, 3.95, -1.41],
    [6.82, -0.65, 3.43, 3.7, 3.12, -0.74],
    [3.5, 0.14, 1.39, 1.73, 1.86, -0.83],
    [-9, -1, 2.37, 4.2, 4.5, 1.38],
    [-4.7, 3.62, 1.15, 3.05, 2.1, 0.52],
    [-3.14, 3.7, 0.61, 1.07, 1, 0.04],
    [8.3, 7.3, 2.18, 3.9, 4.5, -0.33],
    [-9, 13, 3.72, 6.6, 4.34, 2],
    [4, 17, 4.5, 5.4, 5.8, -1],
    [-2, 18, 2.9, 5, 3, 0.7],
    [13, 4, 6.34, 5.3, 6.2, 0.6],
    [-15, 3, 5.42, 5.82, 8, -0.43],
    [1.55, -14.2, 7.73, 4.5, 3.9, 0.01],
    [3.33, -13.5, 7.45, 3.9, 5.1, -0.39],
    [6.65, -10.1, 5.66, 3.9, 5.1, -0.66],
    [-3.8, -6, 3.88, 2.2, 2.5, 0.1],
    [-10.4, -9, 3.02, 4.1, 4, 0.8],
    [4, -1.5, 3.4, 3.4, 3.4, -0.68],
  ];
  ridges.forEach(([x, z, h, w, d, lean], i) => peak(x, z, h, w, d, lean, i * 1.38));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// A repeatable multiscale texture. The two ink channels have different
// aspect ratios so the dry streaks and broad pools can move independently.
export function brushTexture() {
  const n = 512,
    bytes = new Uint8Array(n * n * 4);
  let seed = 123;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  function field(nx: number, ny: number) {
    const f = Float32Array.from({ length: nx * ny }, random);
    const at = (x: number, y: number) => f[(y % ny) * nx + (x % nx)];
    const smooth = (a: number) => a * a * (3 - 2 * a);
    return (u: number, v: number) => {
      const x = u * nx,
        y = v * ny,
        i = Math.floor(x),
        j = Math.floor(y),
        a = smooth(x - i),
        b = smooth(y - j);
      return (
        (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
      );
    };
  }
  const wash = field(8, 8),
    stain = field(23, 20),
    bristles = field(90, 11),
    split = field(270, 24),
    edge = field(56, 54);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = 4 * (y * n + x),
        u = x / n,
        v = y / n;
      bytes[i] = 255 * (0.7 * wash(u, v) + 0.3 * stain(u, v));
      bytes[i + 1] = 255 * (0.56 * bristles(u, v) + 0.3 * split(u, v) + 0.14 * random());
      bytes[i + 2] = 255 * (0.52 * stain(u, v) + 0.31 * edge(u, v) + 0.17 * random());
      bytes[i + 3] = 255 * random();
    }
  const texture = new THREE.DataTexture(bytes, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
