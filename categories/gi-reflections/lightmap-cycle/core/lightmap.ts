import * as T from 'three';
// Bake an analytic lighting study onto the shared floor at startup. RGB stores linear irradiance.
export function bake(day: boolean) {
  const s = 256,
    bytes = new Uint8Array(s * s * 4);
  for (let i = 0; i < s * s; i++) {
    const x = (((i % s) + 0.5) * 14) / s - 7,
      z = 7 - ((Math.floor(i / s) + 0.5) * 14) / s;
    const pool = (cx: number, cz: number, r: number) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / r);
    const occlusion = 1 - 0.86 * pool(0, -1.6, 2.6) - 0.68 * pool(-3, 1, 1) - 0.68 * pool(3, 1, 1);
    const red = pool(-3.6, -5.85, 7),
      blue = pool(3.6, -5.85, 7);
    const shaft =
      T.MathUtils.smoothstep(2.35 - Math.abs(x + z * 0.56), 0, 0.56) *
      (0.62 + 0.36 * Math.cos((x + z * 0.56) * 5));
    const sky = day ? 0.45 + 0.52 * shaft : 0.052;
    const rgb = [
      sky + red * 0.92,
      sky * 0.82 + red * 0.22 + blue * 0.61,
      sky * 0.71 + blue * 0.92 + (day ? 0 : 0.14),
    ];
    for (let k = 0; k < 3; k++) bytes[4 * i + k] = Math.min(255, Math.round(rgb[k] * occlusion * 255));
    bytes[4 * i + 3] = 255;
  }
  const tex = new T.DataTexture(bytes, s, s);
  tex.name = day ? 'Sunlit floor' : 'Moonlit floor';
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
