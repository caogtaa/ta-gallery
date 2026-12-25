import * as THREE from 'three';

export type CharacterKind = 'fox' | 'monster';

export interface PaletteSpec {
  id: string;
  label: string;
  mainRoot: [number, number, number];
  mainMid: [number, number, number];
  mainTip: [number, number, number];
  accentRoot: [number, number, number];
  accentMid: [number, number, number];
  accentTip: [number, number, number];
  detailRoot: [number, number, number];
  detailMid: [number, number, number];
  detailTip: [number, number, number];
  pedestalTint: [number, number, number];
}

export const FOX_PALETTES: PaletteSpec[] = [
  {
    id: 'lavender',
    label: '幻紫绒狐 / Lavender',
    mainRoot: [0.11, 0.03, 0.30],
    mainMid: [0.42, 0.19, 0.82],
    mainTip: [0.78, 0.60, 0.99],
    accentRoot: [0.46, 0.44, 0.56],
    accentMid: [0.84, 0.83, 0.91],
    accentTip: [0.98, 0.97, 1.0],
    detailRoot: [0.58, 0.14, 0.30],
    detailMid: [0.98, 0.46, 0.68],
    detailTip: [1.0, 0.78, 0.88],
    pedestalTint: [0.28, 0.16, 0.58],
  },
  {
    id: 'amber',
    label: '暖橘小狐 / Tangerine',
    mainRoot: [0.38, 0.11, 0.04],
    mainMid: [0.91, 0.41, 0.14],
    mainTip: [1.0, 0.76, 0.46],
    accentRoot: [0.64, 0.58, 0.50],
    accentMid: [0.96, 0.92, 0.86],
    accentTip: [1.0, 0.99, 0.96],
    detailRoot: [0.46, 0.16, 0.22],
    detailMid: [0.94, 0.54, 0.60],
    detailTip: [1.0, 0.82, 0.84],
    pedestalTint: [0.62, 0.30, 0.16],
  },
  {
    id: 'sakura',
    label: '玫粉樱狐 / Sakura',
    mainRoot: [0.36, 0.06, 0.18],
    mainMid: [0.86, 0.28, 0.52],
    mainTip: [1.0, 0.68, 0.82],
    accentRoot: [0.64, 0.56, 0.60],
    accentMid: [0.96, 0.92, 0.94],
    accentTip: [1.0, 0.99, 1.0],
    detailRoot: [0.50, 0.12, 0.32],
    detailMid: [0.95, 0.46, 0.72],
    detailTip: [1.0, 0.80, 0.90],
    pedestalTint: [0.58, 0.20, 0.38],
  },
  {
    id: 'glacier',
    label: '冰蓝星狐 / Glacier',
    mainRoot: [0.06, 0.18, 0.40],
    mainMid: [0.22, 0.56, 0.92],
    mainTip: [0.68, 0.89, 1.0],
    accentRoot: [0.56, 0.62, 0.70],
    accentMid: [0.90, 0.94, 0.98],
    accentTip: [1.0, 1.0, 1.0],
    detailRoot: [0.36, 0.18, 0.42],
    detailMid: [0.76, 0.48, 0.86],
    detailTip: [0.95, 0.80, 0.98],
    pedestalTint: [0.18, 0.40, 0.68],
  },
];

export const MONSTER_PALETTES: PaletteSpec[] = [
  {
    id: 'sulley',
    label: '苏利文蓝 / Sulley Cyan',
    mainRoot: [0.03, 0.24, 0.36],
    mainMid: [0.11, 0.68, 0.86],
    mainTip: [0.56, 0.93, 1.0],
    accentRoot: [0.26, 0.09, 0.42],
    accentMid: [0.64, 0.32, 0.88],
    accentTip: [0.89, 0.68, 1.0],
    detailRoot: [0.08, 0.36, 0.48],
    detailMid: [0.36, 0.80, 0.92],
    detailTip: [0.80, 0.97, 1.0],
    pedestalTint: [0.14, 0.46, 0.66],
  },
  {
    id: 'berry',
    label: '甜莓怪兽 / Berry Plush',
    mainRoot: [0.34, 0.06, 0.22],
    mainMid: [0.86, 0.26, 0.58],
    mainTip: [1.0, 0.68, 0.84],
    accentRoot: [0.16, 0.10, 0.40],
    accentMid: [0.46, 0.38, 0.94],
    accentTip: [0.78, 0.74, 1.0],
    detailRoot: [0.44, 0.18, 0.32],
    detailMid: [0.96, 0.56, 0.74],
    detailTip: [1.0, 0.86, 0.92],
    pedestalTint: [0.56, 0.20, 0.44],
  },
  {
    id: 'mint',
    label: '薄荷丛林 / Mint Monster',
    mainRoot: [0.04, 0.28, 0.20],
    mainMid: [0.18, 0.76, 0.54],
    mainTip: [0.64, 0.98, 0.82],
    accentRoot: [0.32, 0.22, 0.04],
    accentMid: [0.92, 0.70, 0.20],
    accentTip: [1.0, 0.92, 0.62],
    detailRoot: [0.08, 0.36, 0.28],
    detailMid: [0.44, 0.88, 0.70],
    detailTip: [0.84, 1.0, 0.92],
    pedestalTint: [0.14, 0.52, 0.38],
  },
  {
    id: 'violet',
    label: '幻紫毛怪 / Violet',
    mainRoot: [0.18, 0.07, 0.38],
    mainMid: [0.52, 0.26, 0.88],
    mainTip: [0.84, 0.68, 1.0],
    accentRoot: [0.04, 0.28, 0.34],
    accentMid: [0.16, 0.78, 0.82],
    accentTip: [0.64, 0.98, 0.98],
    detailRoot: [0.32, 0.14, 0.46],
    detailMid: [0.72, 0.46, 0.94],
    detailTip: [0.94, 0.84, 1.0],
    pedestalTint: [0.38, 0.22, 0.66],
  },
];

// --- Analytical SDF Primitives ---

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const x0 = px / rx;
  const y0 = py / ry;
  const z0 = pz / rz;
  const k0 = Math.hypot(x0, y0, z0);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1.0)) / Math.max(k1, 1e-6);
}

function sdCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baDot = bax * bax + bay * bay + baz * baz;
  const h = Math.max(0.0, Math.min(1.0, (pax * bax + pay * bay + paz * baz) / Math.max(baDot, 1e-6)));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.hypot(dx, dy, dz) - (ra + (rb - ra) * h);
}

/** Smooth fox ear lobe SDF evaluated in mirrored +X half-space */
function foxEarLobeSDF(ax: number, y: number, z: number): number {
  // Base-to-tip tapered triangular plush ear leaning outward like a fluffy chibi fox
  const mainCone = sdCapsule(ax, y, z, 0.46, 0.42, -0.02, 0.78, 1.08, -0.05, 0.36, 0.14);
  const sideFill = sdCapsule(ax, y, z, 0.28, 0.46, -0.03, 0.68, 0.94, -0.05, 0.27, 0.15);
  const earRaw = smin(mainCone, sideFill, 0.18);
  // Carve soft concave inner-ear dish on +Z side
  const frontDish = sdEllipsoid(ax - 0.58, y - 0.74, z - 0.25, 0.23, 0.27, 0.16);
  return smax(earRaw, -frontDish, 0.08);
}

/** Analytical head surface SDF (used to sculpt base mesh & anchor hair roots) */
export function characterHeadSDF(kind: CharacterKind, x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  if (kind === 'fox') {
    // Wide chubby plush fox head with fuller lower cheeks and twin ears
    const cranium = sdEllipsoid(x, y - 0.02, z + 0.03, 0.90, 0.72, 0.76);
    const cheeks = sdEllipsoid(ax - 0.38, y + 0.15, z - 0.03, 0.65, 0.50, 0.65);
    const chin = sdEllipsoid(x, y + 0.26, z - 0.05, 0.72, 0.42, 0.62);
    const brow = sdEllipsoid(x, y - 0.24, z - 0.12, 0.66, 0.42, 0.60);
    let d = smin(cranium, cheeks, 0.28);
    d = smin(d, chin, 0.26);
    d = smin(d, brow, 0.22);
    // Bounding Y-prune: skip dual-capsule ear SDF on lower 70% of head nodes during physics
    if (y > 0.22) {
      const ear = foxEarLobeSDF(ax, y, z);
      d = smin(d, ear, 0.14);
    }
    return d;
  }

  // Pixar Sulley-inspired round plush monster head (slightly taller crown, wide jowls)
  const core = sdEllipsoid(x, y + 0.02, z + 0.02, 0.94, 0.86, 0.84);
  const jowls = sdEllipsoid(ax - 0.30, y + 0.20, z - 0.04, 0.68, 0.56, 0.70);
  const crown = sdEllipsoid(x, y - 0.36, z + 0.04, 0.70, 0.56, 0.68);
  const muzzle = sdEllipsoid(x, y + 0.06, z - 0.36, 0.54, 0.42, 0.48);
  let d = smin(core, jowls, 0.30);
  d = smin(d, crown, 0.24);
  d = smin(d, muzzle, 0.24);
  return d;
}

/** Spine point of a curved monster horn (side = -1 left, +1 right, t in [0, 1]) */
export function monsterHornPoint(side: number, t: number, out: THREE.Vector3): THREE.Vector3 {
  // Tall curved keratin horns arching gracefully outward then curling inward at tips
  const x = side * (0.56 + 0.34 * Math.sin(t * 2.25) - 0.15 * t * t);
  const y = 0.52 + 0.80 * t + 0.15 * Math.sin(t * Math.PI);
  const z = -0.02 + 0.10 * Math.sin(t * Math.PI) - 0.10 * t;
  return out.set(x, y, z);
}

/** Analytical SDF for the pair of monster horns (used in physics collision avoidance) */
export function monsterHornsSDF(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = 1e6;
  const pts: [number, number, number, number][] = [
    [0.56, 0.52, -0.02, 0.175],
    [0.74, 0.78, 0.03, 0.142],
    [0.84, 1.04, 0.03, 0.102],
    [0.82, 1.24, -0.02, 0.060],
    [0.72, 1.36, -0.10, 0.024],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const seg = sdCapsule(ax, y, z, a[0], a[1], a[2], b[0], b[1], b[2], a[3], b[3]);
    d = Math.min(d, seg);
  }
  return d;
}

/** Full collision SDF for Verlet physics (head + monster horns) */
export function characterCollisionSDF(kind: CharacterKind, x: number, y: number, z: number): number {
  const head = characterHeadSDF(kind, x, y, z);
  if (kind === 'monster' && y > 0.34 && Math.abs(x) > 0.32) {
    const horns = monsterHornsSDF(x, y, z);
    return Math.min(head, horns);
  }
  return head;
}

export function characterSDFGradient(
  kind: CharacterKind,
  x: number,
  y: number,
  z: number,
  includeHorns: boolean,
  out: THREE.Vector3,
): THREE.Vector3 {
  const e = 0.004;
  const evalFn = includeHorns ? characterCollisionSDF : characterHeadSDF;
  const gx = evalFn(kind, x + e, y, z) - evalFn(kind, x - e, y, z);
  const gy = evalFn(kind, x, y + e, z) - evalFn(kind, x, y - e, z);
  const gz = evalFn(kind, x, y, z + e) - evalFn(kind, x, y, z - e);
  const len = Math.hypot(gx, gy, gz);
  if (len < 1e-6) return out.set(0, 1, 0);
  return out.set(gx / len, gy / len, gz / len);
}

/** Project an arbitrary direction/point cleanly onto the SDF=0 surface */
export function projectToSurface(kind: CharacterKind, dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  // Ray march outward/inward from an interior point near the head center
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z;
  let lo = 0.25;
  let hi = 1.85;
  // Bracket crossing along ray from (0, 0.08, 0)
  const ox = 0.0;
  const oy = 0.08;
  const oz = 0.0;
  // Walk inward from hi to find outermost crossing (important for fox ears!)
  let prevT = hi;
  let prevD = characterHeadSDF(kind, ox + dx * hi, oy + dy * hi, oz + dz * hi);
  let found = false;
  const steps = 28;
  for (let i = 1; i <= steps; i++) {
    const t = hi - ((hi - lo) * i) / steps;
    const d = characterHeadSDF(kind, ox + dx * t, oy + dy * t, oz + dz * t);
    if (d <= 0 && prevD > 0) {
      lo = t;
      hi = prevT;
      found = true;
      break;
    }
    prevT = t;
    prevD = d;
  }
  if (found) {
    for (let i = 0; i < 10; i++) {
      const mid = 0.5 * (lo + hi);
      const d = characterHeadSDF(kind, ox + dx * mid, oy + dy * mid, oz + dz * mid);
      if (d > 0) hi = mid;
      else lo = mid;
    }
    const r = 0.5 * (lo + hi);
    out.set(ox + dx * r, oy + dy * r, oz + dz * r);
  } else {
    out.set(ox + dx * 0.95, oy + dy * 0.95, oz + dz * 0.95);
  }
  // 3 Newton relaxation steps along exact SDF gradient for smooth ear tips & concavities
  const g = _tmpGrad;
  for (let i = 0; i < 3; i++) {
    const d = characterHeadSDF(kind, out.x, out.y, out.z);
    characterSDFGradient(kind, out.x, out.y, out.z, false, g);
    out.addScaledVector(g, -d);
  }
  return out;
}

const _tmpGrad = new THREE.Vector3();

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0.0, Math.min(1.0, (x - e0) / (e1 - e0)));
  return t * t * (3.0 - 2.0 * t);
}

/** 3-channel region color mask + eye/feature AO (out = [main, accent, detail, featureAO]) */
export function evaluateRegionMask(
  kind: CharacterKind,
  x: number,
  y: number,
  z: number,
  out: [number, number, number, number],
): void {
  const ax = Math.abs(x);
  if (kind === 'fox') {
    // Rosy pink inner ear dish (generous front-facing triangular cup inside each ear)
    const earCenterDist = Math.hypot((ax - 0.56) / 0.28, (y - 0.72) / 0.30);
    const pink = (1.0 - smoothstep(0.55, 1.02, earCenterDist)) * smoothstep(-0.08, 0.14, z);

    // Cream white lower cheeks/chin ruff (curves softly up along outer cheek flares)
    const cheekCurveY = -0.22 + 0.14 * smoothstep(0.32, 0.92, ax);
    const lowerWhite = 1.0 - smoothstep(cheekCurveY - 0.15, cheekCurveY + 0.13, y);

    // Fluffy white snow-rim strictly around the outer edge & tip of each ear (NOT across the forehead!)
    const onEar = smoothstep(0.28, 0.46, ax) * smoothstep(0.42, 0.66, y);
    const earRimRing = smoothstep(0.76, 1.08, earCenterDist) * onEar;
    const earTipSnow = smoothstep(0.88, 1.08, y) * smoothstep(0.32, 0.54, ax);
    const backEarWhite = onEar * (1.0 - smoothstep(-0.20, 0.02, z)) * 0.72;
    const cream = Math.min(1.0, Math.max(lowerWhite, earRimRing * 0.96, earTipSnow, backEarWhite) * (1.0 - pink));

    let main = Math.max(0.0, 1.0 - Math.max(cream, pink));
    const sum = main + cream + pink + 1e-5;
    main /= sum;
    const g = cream / sum;
    const b = pink / sum;

    // Soft eye socket AO around the two glowing eyes at (±0.31, -0.02, +0.76)
    const eyeD = Math.hypot((ax - 0.31) / 0.17, (y + 0.02) / 0.23);
    const eyeAo = (1.0 - smoothstep(0.45, 1.25, eyeD)) * smoothstep(0.35, 0.72, z);
    out[0] = main;
    out[1] = g;
    out[2] = b;
    out[3] = eyeAo;
    return;
  }

  // Monster: Sulley cyan main coat + 3D organic lilac/purple spots + subtle lighter brow/chin
  const spots: [number, number, number, number][] = [
    [-0.46, 0.42, 0.52, 0.26],
    [0.44, 0.46, 0.50, 0.25],
    [0.02, 0.68, 0.30, 0.24],
    [-0.78, -0.02, 0.34, 0.27],
    [0.80, -0.06, 0.32, 0.26],
    [-0.56, -0.44, 0.54, 0.25],
    [0.54, -0.42, 0.54, 0.24],
    [-0.44, 0.26, -0.58, 0.30],
    [0.48, 0.20, -0.58, 0.28],
    [0.0, -0.24, -0.74, 0.32],
  ];
  let spotVal = 0.0;
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const d = Math.hypot(x - s[0], y - s[1], z - s[2]) / s[3];
    spotVal = Math.max(spotVal, 1.0 - smoothstep(0.55, 1.12, d));
  }

  // Lighter mint/sky accent around muzzle and lower jaw
  const muzzleAccent =
    (1.0 - smoothstep(0.35, 0.85, Math.hypot(x / 0.55, (y + 0.22) / 0.48))) * smoothstep(0.35, 0.78, z) * 0.35;

  const main = Math.max(0.0, 1.0 - spotVal - muzzleAccent * 0.5);
  const sum = main + spotVal + muzzleAccent + 1e-5;

  // Eye, nose, and smile AO so hard-surface features sit snugly inside the fur
  const eyeD = Math.hypot((ax - 0.29) / 0.19, (y - 0.14) / 0.20);
  const noseD = Math.hypot(x / 0.25, (y + 0.06) / 0.16);
  const mouthD = Math.hypot(x / 0.28, (y + 0.32) / 0.14);
  const featAo =
    Math.max(
      1.0 - smoothstep(0.45, 1.25, eyeD),
      1.0 - smoothstep(0.45, 1.20, noseD),
      (1.0 - smoothstep(0.45, 1.15, mouthD)) * 0.75,
    ) * smoothstep(0.40, 0.78, z);

  out[0] = main / sum;
  out[1] = spotVal / sum;
  out[2] = muzzleAccent / sum;
  out[3] = featAo;
}

/** Anatomical fur length multiplier & directional grooming tangent at surface point (p, n) */
export function evaluateGroomFlow(
  kind: CharacterKind,
  p: THREE.Vector3,
  n: THREE.Vector3,
  outDir: THREE.Vector3,
): number {
  const ax = Math.abs(p.x);
  // Smooth continuous left/right sign across x=0 (prevents harsh vertical center-part seam!)
  const sx = Math.tanh(p.x * 4.2);

  if (kind === 'fox') {
    // Nose-bridge whorl at (0, -0.04, 0.78) radiating smoothly outward across brow, cheeks & chin
    const rx = p.x;
    const ry = p.y + 0.04;
    const rLen = Math.hypot(rx, ry) + 0.035;
    let tx = (rx / rLen) * 0.78 + sx * 0.18;
    let ty = (ry / rLen) * 0.58 - 0.14;
    let tz = -0.32;

    // On the ears, sweep smoothly upward and outward toward ear tips
    const earW = smoothstep(0.32, 0.62, p.y) * smoothstep(0.16, 0.42, ax);
    tx = tx * (1 - earW) + sx * 0.44 * earW;
    ty = ty * (1 - earW) + 0.88 * earW;
    tz = tz * (1 - earW) - 0.20 * earW;

    // Project onto surface tangent plane, then blend with outward plush loft
    const dotN = tx * n.x + ty * n.y + tz * n.z;
    tx -= dotN * n.x;
    ty -= dotN * n.y;
    tz -= dotN * n.z;
    const tLen = Math.hypot(tx, ty, tz) + 1e-5;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    // Fluffy loft: stand outward 0.62 along normal + 0.64 along groomed sweep
    const loft = 0.62;
    const sweep = 0.64;
    outDir.set(n.x * loft + tx * sweep, n.y * loft + ty * sweep, n.z * loft + tz * sweep).normalize();

    // Length profile: shorter velvety fur at nose whorl, eyes & inner ears; lush cheeks & ear tips
    const noseShort = (1.0 - smoothstep(0.06, 0.42, Math.hypot(p.x, p.y + 0.04))) * smoothstep(0.45, 0.76, p.z);
    const eyeShort =
      (1.0 - smoothstep(0.08, 0.22, Math.hypot(ax - 0.31, p.y + 0.02))) * smoothstep(0.45, 0.75, p.z);
    const innerEarShort =
      (1.0 - smoothstep(0.08, 0.28, Math.hypot(ax - 0.58, p.y - 0.74))) * smoothstep(0.0, 0.22, p.z);
    const cheekFluff = smoothstep(0.38, 0.94, ax) * (1.0 - smoothstep(-0.04, 0.42, p.y));
    const earTipFluff = smoothstep(0.78, 1.08, p.y) * smoothstep(0.24, 0.50, ax);

    let len = 0.205 + cheekFluff * 0.068 + earTipFluff * 0.062;
    len *= 1.0 - noseShort * 0.46;
    len *= 1.0 - eyeShort * 0.60;
    len *= 1.0 - innerEarShort * 0.46;
    return len;
  }

  // Monster groom flow: plush downward-outward shaggy coat parting cleanly around eyes, nose & smile
  const rx = p.x;
  const ry = p.y - 0.04;
  const rLen = Math.hypot(rx, ry) + 0.04;
  let tx = (rx / rLen) * 0.62 + sx * 0.16;
  let ty = (ry / rLen) * 0.38 - 0.46;
  let tz = -0.26;

  // Sweep hair around curved horn sockets
  const hornBaseDist = Math.hypot(ax - 0.56, p.y - 0.54, p.z + 0.02);
  const hornPart = 1.0 - smoothstep(0.14, 0.36, hornBaseDist);
  if (hornPart > 0.01) {
    tx += sx * 0.28 * hornPart;
    ty -= 0.52 * hornPart;
  }

  const dotN = tx * n.x + ty * n.y + tz * n.z;
  tx -= dotN * n.x;
  ty -= dotN * n.y;
  tz -= dotN * n.z;
  const tLen = Math.hypot(tx, ty, tz) + 1e-5;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;

  const loft = 0.60;
  const sweep = 0.64;
  outDir.set(n.x * loft + tx * sweep, n.y * loft + ty * sweep, n.z * loft + tz * sweep).normalize();

  const eyeShort =
    (1.0 - smoothstep(0.08, 0.24, Math.hypot(ax - 0.29, p.y - 0.14))) * smoothstep(0.48, 0.80, p.z);
  const noseShort =
    (1.0 - smoothstep(0.12, 0.29, Math.hypot(p.x / 1.25, p.y + 0.06))) * smoothstep(0.45, 0.78, p.z);
  const mouthShort =
    (1.0 - smoothstep(0.10, 0.28, Math.hypot(p.x / 1.35, p.y + 0.34))) * smoothstep(0.42, 0.76, p.z);
  const hornShort = hornPart * 0.58;
  const jowlFluff = smoothstep(0.42, 0.96, ax) * (1.0 - smoothstep(0.05, 0.52, p.y));

  let len = 0.220 + jowlFluff * 0.055;
  len *= 1.0 - eyeShort * 0.72;
  len *= 1.0 - noseShort * 0.86;
  len *= 1.0 - mouthShort * 0.86;
  len *= 1.0 - hornShort;
  return len;
}

/** Build the inset inner plush base mesh projected cleanly onto the SDF surface */
export function buildBasePlushGeometry(kind: CharacterKind, inset = 0.022): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1.0, 4); // ~5,120 tris, zero pole pinching
  const posAttr = ico.attributes.position as THREE.BufferAttribute;
  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colorMasks = new Float32Array(count * 4);

  const dir = new THREE.Vector3();
  const surf = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const mask: [number, number, number, number] = [1, 0, 0, 0];

  for (let i = 0; i < count; i++) {
    dir.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).normalize();
    projectToSurface(kind, dir, surf);
    characterSDFGradient(kind, surf.x, surf.y, surf.z, false, norm);
    evaluateRegionMask(kind, surf.x, surf.y, surf.z, mask);

    // Inset slightly so fur roots anchor smoothly inside the plush silhouette
    positions[i * 3] = surf.x - norm.x * inset;
    positions[i * 3 + 1] = surf.y - norm.y * inset;
    positions[i * 3 + 2] = surf.z - norm.z * inset;

    normals[i * 3] = norm.x;
    normals[i * 3 + 1] = norm.y;
    normals[i * 3 + 2] = norm.z;

    colorMasks[i * 4] = mask[0];
    colorMasks[i * 4 + 1] = mask[1];
    colorMasks[i * 4 + 2] = mask[2];
    colorMasks[i * 4 + 3] = mask[3];
  }

  ico.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  ico.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  ico.setAttribute('aColorMask', new THREE.BufferAttribute(colorMasks, 4));
  ico.computeBoundingSphere();
  return ico;
}

export interface GuideRootsData {
  count: number;
  clumpCount: number;
  rootPos: Float32Array;   // count * 3
  rootNorm: Float32Array;  // count * 3
  groomDir: Float32Array;  // count * 3
  length: Float32Array;    // count
}

/** Deterministic PRNG (Mulberry32) so groom distribution is 100% reproducible */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate uniformly distributed guide roots over the SDF character surface */
export function buildGuideRoots(kind: CharacterKind, guideCount = 2560): GuideRootsData {
  const rootPos = new Float32Array(guideCount * 3);
  const rootNorm = new Float32Array(guideCount * 3);
  const groomDir = new Float32Array(guideCount * 3);
  const length = new Float32Array(guideCount);

  const golden = Math.PI * (3.0 - Math.sqrt(5.0));
  const dir = new THREE.Vector3();
  const surf = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const flow = new THREE.Vector3();

  for (let i = 0; i < guideCount; i++) {
    const y = 1.0 - ((i + 0.5) / guideCount) * 2.0;
    const radius = Math.sqrt(Math.max(0.0, 1.0 - y * y));
    const theta = golden * i;
    dir.set(Math.cos(theta) * radius, y, Math.sin(theta) * radius).normalize();

    projectToSurface(kind, dir, surf);
    characterSDFGradient(kind, surf.x, surf.y, surf.z, false, norm);
    const len = evaluateGroomFlow(kind, surf, norm, flow);

    rootPos[i * 3] = surf.x;
    rootPos[i * 3 + 1] = surf.y;
    rootPos[i * 3 + 2] = surf.z;
    rootNorm[i * 3] = norm.x;
    rootNorm[i * 3 + 1] = norm.y;
    rootNorm[i * 3 + 2] = norm.z;
    groomDir[i * 3] = flow.x;
    groomDir[i * 3 + 1] = flow.y;
    groomDir[i * 3 + 2] = flow.z;
    length[i] = len;
  }

  return {
    count: guideCount,
    clumpCount: Math.min(360, Math.floor(guideCount / 7)),
    rootPos,
    rootNorm,
    groomDir,
    length,
  };
}

/** Build instanced camera-facing ribbon geometry with 3-guide barycentric weights + clump guide */
export function buildChildStrandsGeometry(
  kind: CharacterKind,
  guides: GuideRootsData,
  strandCount: number,
  segments = 4,
): THREE.InstancedBufferGeometry {
  // Base ribbon strip: (segments + 1) rows × 2 sides
  const vertCount = (segments + 1) * 2;
  const dummyPos = new Float32Array(vertCount * 3);
  const ribbonUV = new Float32Array(vertCount * 2);
  for (let s = 0; s <= segments; s++) {
    const t = s / segments;
    ribbonUV[s * 4] = t;
    ribbonUV[s * 4 + 1] = -1.0;
    ribbonUV[s * 4 + 2] = t;
    ribbonUV[s * 4 + 3] = 1.0;
  }
  const indices: number[] = [];
  for (let s = 0; s < segments; s++) {
    const a = s * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
  geo.setAttribute('aRibbonUV', new THREE.BufferAttribute(ribbonUV, 2));
  geo.setIndex(indices);
  geo.instanceCount = strandCount;

  // Build spatial hash grid over guide roots for O(1) 3-nearest-guide & clump-guide lookup
  const cellSize = 0.28;
  const gridDim = 16; // spans [-2.24, +2.24]
  const gridHalf = gridDim * 0.5;
  const totalCells = gridDim * gridDim * gridDim;
  const cellHead = new Int32Array(totalCells).fill(-1);
  const nextGuide = new Int32Array(guides.count).fill(-1);

  const cellIndex = (x: number, y: number, z: number) => {
    const ix = Math.max(0, Math.min(gridDim - 1, Math.floor(x / cellSize + gridHalf)));
    const iy = Math.max(0, Math.min(gridDim - 1, Math.floor(y / cellSize + gridHalf)));
    const iz = Math.max(0, Math.min(gridDim - 1, Math.floor(z / cellSize + gridHalf)));
    return (iz * gridDim + iy) * gridDim + ix;
  };

  for (let i = 0; i < guides.count; i++) {
    const ci = cellIndex(guides.rootPos[i * 3], guides.rootPos[i * 3 + 1], guides.rootPos[i * 3 + 2]);
    nextGuide[i] = cellHead[ci];
    cellHead[ci] = i;
  }

  // Blue-noise Poisson-disc selection over shuffled guide indices (eliminates Fibonacci-stride latitude banding!)
  const clumpRand = mulberry32(kind === 'fox' ? 0x92a17f : 0x3c7e51);
  const perm = new Int32Array(guides.count);
  for (let i = 0; i < guides.count; i++) perm[i] = i;
  for (let i = guides.count - 1; i > 0; i--) {
    const j = Math.floor(clumpRand() * (i + 1));
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }

  const clumpHead = new Int32Array(totalCells).fill(-1);
  const nextClump = new Int32Array(guides.count).fill(-1);
  const minClumpSpacing2 = 0.145 * 0.145;
  const gPos = guides.rootPos;
  const gNorm = guides.rootNorm;
  const gLen = guides.length;

  for (let pi = 0; pi < guides.count; pi++) {
    const gi = perm[pi];
    const gx = gPos[gi * 3];
    const gy = gPos[gi * 3 + 1];
    const gz = gPos[gi * 3 + 2];
    const gnx = gNorm[gi * 3];
    const gny = gNorm[gi * 3 + 1];
    const gnz = gNorm[gi * 3 + 2];
    const cx = Math.max(0, Math.min(gridDim - 1, Math.floor(gx / cellSize + gridHalf)));
    const cy = Math.max(0, Math.min(gridDim - 1, Math.floor(gy / cellSize + gridHalf)));
    const cz = Math.max(0, Math.min(gridDim - 1, Math.floor(gz / cellSize + gridHalf)));

    let tooClose = false;
    for (let dz = -1; dz <= 1 && !tooClose; dz++) {
      const nz = cz + dz;
      if (nz < 0 || nz >= gridDim) continue;
      for (let dy = -1; dy <= 1 && !tooClose; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gridDim) continue;
        for (let dx = -1; dx <= 1 && !tooClose; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= gridDim) continue;
          let cg = clumpHead[(nz * gridDim + ny) * gridDim + nx];
          while (cg !== -1) {
            const ox = gx - gPos[cg * 3];
            const oy = gy - gPos[cg * 3 + 1];
            const oz = gz - gPos[cg * 3 + 2];
            const nDot = gnx * gNorm[cg * 3] + gny * gNorm[cg * 3 + 1] + gnz * gNorm[cg * 3 + 2];
            if (nDot > 0.35 && ox * ox + oy * oy + oz * oz < minClumpSpacing2) {
              tooClose = true;
              break;
            }
            cg = nextClump[cg];
          }
        }
      }
    }
    if (!tooClose) {
      const ci = (cz * gridDim + cy) * gridDim + cx;
      nextClump[gi] = clumpHead[ci];
      clumpHead[ci] = gi;
    }
  }

  // Per-instance attributes
  const aRootPosLen = new Float32Array(strandCount * 4);
  const aRootNormSeed = new Float32Array(strandCount * 4);
  const aGuideIdx = new Float32Array(strandCount * 4);
  const aGuideW = new Float32Array(strandCount * 4); // w0, w1, clumpPull, aoVariation
  const aColorMask = new Uint8Array(strandCount * 4); // normalized RGBA8

  const rand = mulberry32(kind === 'fox' ? 0x51f0a7 : 0x89c4e1);
  const dir = new THREE.Vector3();
  const surf = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const dummyFlow = new THREE.Vector3();
  const mask: [number, number, number, number] = [1, 0, 0, 0];

  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();

  for (let i = 0; i < strandCount; i++) {
    // Pick base guide stratified across all guides + tangential disc jitter -> ultra-even coverage!
    const baseG = i % guides.count;
    const gx = gPos[baseG * 3];
    const gy = gPos[baseG * 3 + 1];
    const gz = gPos[baseG * 3 + 2];
    const gnx = gNorm[baseG * 3];
    const gny = gNorm[baseG * 3 + 1];
    const gnz = gNorm[baseG * 3 + 2];

    // Orthonormal tangent frame around guide normal
    if (Math.abs(gny) < 0.9) {
      t1.set(-gnz, 0, gnx).normalize();
    } else {
      t1.set(1, 0, 0);
    }
    t2.crossVectors(dir.set(gnx, gny, gnz), t1);

    const r = Math.sqrt(rand()) * 0.145;
    const ang = rand() * Math.PI * 2.0;
    const ca = Math.cos(ang) * r;
    const sa = Math.sin(ang) * r;

    surf.set(
      gx + t1.x * ca + t2.x * sa,
      gy + t1.y * ca + t2.y * sa,
      gz + t1.z * ca + t2.z * sa,
    );

    // 2 exact Newton SDF projection steps onto the analytical head surface
    for (let k = 0; k < 2; k++) {
      const d = characterHeadSDF(kind, surf.x, surf.y, surf.z);
      characterSDFGradient(kind, surf.x, surf.y, surf.z, false, norm);
      surf.addScaledVector(norm, -d);
    }
    characterSDFGradient(kind, surf.x, surf.y, surf.z, false, norm);

    // Find 3 nearest guides in 3×3×3 neighborhood
    const cx = Math.max(0, Math.min(gridDim - 1, Math.floor(surf.x / cellSize + gridHalf)));
    const cy = Math.max(0, Math.min(gridDim - 1, Math.floor(surf.y / cellSize + gridHalf)));
    const cz = Math.max(0, Math.min(gridDim - 1, Math.floor(surf.z / cellSize + gridHalf)));

    let i0 = baseG;
    let i1 = baseG;
    let i2 = baseG;
    let d0 = 1e9;
    let d1 = 1e9;
    let d2 = 1e9;

    let cBest = i0;
    let cDist = 1e9;

    for (let dz = -1; dz <= 1; dz++) {
      const nz = cz + dz;
      if (nz < 0 || nz >= gridDim) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gridDim) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= gridDim) continue;
          const cell = (nz * gridDim + ny) * gridDim + nx;

          let g = cellHead[cell];
          while (g !== -1) {
            const ox = surf.x - gPos[g * 3];
            const oy = surf.y - gPos[g * 3 + 1];
            const oz = surf.z - gPos[g * 3 + 2];
            // Also prefer guides with matching normal orientation (crucial across thin fox ears!)
            const nDot = norm.x * gNorm[g * 3] + norm.y * gNorm[g * 3 + 1] + norm.z * gNorm[g * 3 + 2];
            const dist2 = ox * ox + oy * oy + oz * oz + (nDot < 0.35 ? 0.25 : 0.0);
            if (dist2 < d0) {
              d2 = d1; i2 = i1;
              d1 = d0; i1 = i0;
              d0 = dist2; i0 = g;
            } else if (dist2 < d1) {
              d2 = d1; i2 = i1;
              d1 = dist2; i1 = g;
            } else if (dist2 < d2) {
              d2 = dist2; i2 = g;
            }
            g = nextGuide[g];
          }

          let cg = clumpHead[cell];
          while (cg !== -1) {
            const ox = surf.x - gPos[cg * 3];
            const oy = surf.y - gPos[cg * 3 + 1];
            const oz = surf.z - gPos[cg * 3 + 2];
            const nDot = norm.x * gNorm[cg * 3] + norm.y * gNorm[cg * 3 + 1] + norm.z * gNorm[cg * 3 + 2];
            const dist2 = ox * ox + oy * oy + oz * oz + (nDot < 0.35 ? 0.3 : 0.0);
            if (dist2 < cDist) {
              cDist = dist2;
              cBest = cg;
            }
            cg = nextClump[cg];
          }
        }
      }
    }

    const inv0 = 1.0 / (Math.sqrt(d0) + 0.025);
    const inv1 = 1.0 / (Math.sqrt(d1) + 0.025);
    const inv2 = 1.0 / (Math.sqrt(d2) + 0.025);
    const invSum = inv0 + inv1 + inv2;
    const w0 = inv0 / invSum;
    const w1 = inv1 / invSum;

    // Strand length: anatomical profile + layered undercoat/guard-hair variation
    const seed = rand();
    const baseLen = evaluateGroomFlow(kind, surf, norm, dummyFlow);
    const guideAvgLen = Math.max(0.05, gLen[i0] * w0 + gLen[i1] * w1 + gLen[i2] * (1 - w0 - w1));
    const lenRatio = (baseLen / guideAvgLen) * (0.74 + 0.44 * rand());

    // Organic plush clumping (soft conical tufts + 12% airy flyaway guard hairs)
    const isStray = rand() < 0.12;
    const cRad = Math.sqrt(cDist);
    const clumpPull = isStray ? 0.06 : 0.34 + 0.50 * (1.0 - Math.min(1.0, cRad / 0.24));
    // Richer crevice AO toward tuft boundaries & deep undercoat
    const tuftAo = 0.40 + 0.60 * smoothstep(0.015, 0.145, cRad);

    evaluateRegionMask(kind, surf.x, surf.y, surf.z, mask);

    const o4 = i * 4;
    aRootPosLen[o4] = surf.x;
    aRootPosLen[o4 + 1] = surf.y;
    aRootPosLen[o4 + 2] = surf.z;
    aRootPosLen[o4 + 3] = lenRatio;

    aRootNormSeed[o4] = norm.x;
    aRootNormSeed[o4 + 1] = norm.y;
    aRootNormSeed[o4 + 2] = norm.z;
    aRootNormSeed[o4 + 3] = seed;

    aGuideIdx[o4] = i0;
    aGuideIdx[o4 + 1] = i1;
    aGuideIdx[o4 + 2] = i2;
    aGuideIdx[o4 + 3] = cBest;

    aGuideW[o4] = w0;
    aGuideW[o4 + 1] = w1;
    aGuideW[o4 + 2] = clumpPull;
    aGuideW[o4 + 3] = tuftAo;

    aColorMask[o4] = Math.round(Math.max(0, Math.min(1, mask[0])) * 255);
    aColorMask[o4 + 1] = Math.round(Math.max(0, Math.min(1, mask[1])) * 255);
    aColorMask[o4 + 2] = Math.round(Math.max(0, Math.min(1, mask[2])) * 255);
    aColorMask[o4 + 3] = Math.round(Math.max(0, Math.min(1, mask[3])) * 255);
  }

  geo.setAttribute('aRootPosLen', new THREE.InstancedBufferAttribute(aRootPosLen, 4));
  geo.setAttribute('aRootNormSeed', new THREE.InstancedBufferAttribute(aRootNormSeed, 4));
  geo.setAttribute('aGuideIdx', new THREE.InstancedBufferAttribute(aGuideIdx, 4));
  geo.setAttribute('aGuideW', new THREE.InstancedBufferAttribute(aGuideW, 4));
  geo.setAttribute('aColorMask', new THREE.InstancedBufferAttribute(aColorMask, 4, true));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2.2);
  return geo;
}
