import * as THREE from 'three';
import { attachSmoothNormalsAttribute } from './smooth-normals';

export interface NprCourtyardProp {
  name: string;
  mesh: THREE.Mesh;
  baseColor: THREE.Color;
  isGround: boolean;
  isFoliage: boolean;
  materialId: number; // 0=ground, 1=stone, 2=foliage, 3=wood/prop, 4=ceramic/hero
}

export interface NprCourtyardInstance {
  root: THREE.Group;
  props: NprCourtyardProp[];
  dispose: () => void;
}

export const NPR_COLORS = {
  plazaFloor: new THREE.Color('#d2cec4'),
  stoneLight: new THREE.Color('#c8c2b4'),
  stoneWarm: new THREE.Color('#b89f82'),
  terracotta: new THREE.Color('#cf6f54'),
  woodCrate: new THREE.Color('#a47551'),
  foliageLight: new THREE.Color('#6ba368'),
  foliageDeep: new THREE.Color('#477a58'),
  ceramicTeal: new THREE.Color('#4f95a6'),
  accentGold: new THREE.Color('#e0b35a'),
  sunColor: new THREE.Color('#fff4dc'),
  skyTop: new THREE.Color('#5a8ec9'),
  skyHorizon: new THREE.Color('#d7e6f2'),
  shadowCoolTint: new THREE.Color('#4c5c88'),
};

/**
 * Builds the canonical procedural stylized courtyard stage (`npr-stage`):
 * - Open flat walking plaza at y = 0 (x in [-4.5, 4.5], z in [-2.4, 3.4]) with subtle meter grid
 *   for unambiguous zero-foot-sliding visual inspection.
 * - Rear stepped shrine archway + hard-edged pillars (exposes Inverted Hull smooth-normal seams & Screen-Space creases).
 * - Sculpted multi-tiered stylized trees (showcases Cel-Toon, Cross-Hatching, and Anisotropic Kuwahara strokes).
 * - Foreground curved ceramic amphora/orb vs hard-edged wooden crate (contrasts MatCap & Fresnel vs Depth Rim).
 */
export function createNprCourtyard(
  createMaterial: (info: {
    color: THREE.Color;
    isGround: boolean;
    isFoliage: boolean;
    materialId: number;
    name: string;
  }) => THREE.Material
): NprCourtyardInstance {
  const root = new THREE.Group();
  root.name = 'npr-courtyard';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const props: NprCourtyardProp[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    attachSmoothNormalsAttribute(g);
    geometries.push(g);
    return g;
  };

  const addProp = (
    name: string,
    geometry: THREE.BufferGeometry,
    color: THREE.Color,
    opts: {
      position?: [number, number, number];
      rotation?: [number, number, number];
      scale?: [number, number, number];
      isGround?: boolean;
      isFoliage?: boolean;
      materialId?: number;
    } = {}
  ): THREE.Mesh => {
    const isGround = opts.isGround ?? false;
    const isFoliage = opts.isFoliage ?? false;
    const materialId = opts.materialId ?? (isGround ? 0 : isFoliage ? 2 : 1);
    const mat = createMaterial({ color, isGround, isFoliage, materialId, name });
    materials.push(mat);

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    if (opts.position) mesh.position.set(...opts.position);
    if (opts.rotation) mesh.rotation.set(...opts.rotation);
    if (opts.scale) mesh.scale.set(...opts.scale);
    root.add(mesh);

    props.push({ name, mesh, baseColor: color, isGround, isFoliage, materialId });
    return mesh;
  };

  // 1. Flat walking plaza (y = 0)
  const groundGeo = regGeo(new THREE.PlaneGeometry(26, 26, 1, 1));
  groundGeo.rotateX(-Math.PI / 2);
  addProp('courtyard-floor', groundGeo, NPR_COLORS.plazaFloor, { isGround: true, materialId: 0 });

  // 2. Rear Stylized Stepped Shrine / Torii-inspired Archway (z = -4.2, clear of walking path)
  const stepBaseGeo = regGeo(new THREE.BoxGeometry(6.4, 0.32, 2.2));
  addProp('shrine-step-0', stepBaseGeo, NPR_COLORS.stoneLight, { position: [0, 0.16, -4.4], materialId: 1 });
  const stepTopGeo = regGeo(new THREE.BoxGeometry(5.2, 0.32, 1.6));
  addProp('shrine-step-1', stepTopGeo, NPR_COLORS.stoneWarm, { position: [0, 0.48, -4.4], materialId: 1 });

  const archColGeo = regGeo(new THREE.BoxGeometry(0.62, 3.6, 0.62));
  addProp('arch-pillar-left', archColGeo, NPR_COLORS.terracotta, { position: [-1.8, 2.44, -4.4], materialId: 3 });
  addProp('arch-pillar-right', archColGeo, NPR_COLORS.terracotta, { position: [1.8, 2.44, -4.4], materialId: 3 });

  const lowerBeamGeo = regGeo(new THREE.BoxGeometry(4.8, 0.36, 0.52));
  addProp('arch-beam-lower', lowerBeamGeo, NPR_COLORS.terracotta, { position: [0, 3.55, -4.4], materialId: 3 });
  const upperBeamGeo = regGeo(new THREE.BoxGeometry(5.8, 0.48, 0.85));
  addProp('arch-beam-upper', upperBeamGeo, NPR_COLORS.stoneWarm, { position: [0, 4.35, -4.4], materialId: 1 });

  // Central shrine plaque (sharp hard edges to test crease lines & smooth normals)
  const plaqueGeo = regGeo(new THREE.BoxGeometry(0.85, 0.65, 0.25));
  addProp('arch-plaque', plaqueGeo, NPR_COLORS.accentGold, { position: [0, 3.92, -4.18], materialId: 4 });

  // 3. Perimeter Stylized Low Wall Blocks
  const wallGeo = regGeo(new THREE.BoxGeometry(3.2, 0.95, 0.55));
  addProp('wall-left', wallGeo, NPR_COLORS.stoneLight, { position: [-5.2, 0.475, -3.6], rotation: [0, 0.35, 0], materialId: 1 });
  addProp('wall-right', wallGeo, NPR_COLORS.stoneLight, { position: [5.2, 0.475, -3.6], rotation: [0, -0.35, 0], materialId: 1 });

  // 4. Two Stylized Faceted Trees (great for Kuwahara oil strokes, Hatching, and Cel shading)
  const trunkGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.34, 2.4, 8));
  const crownBigGeo = regGeo(new THREE.IcosahedronGeometry(1.35, 1));
  const crownMidGeo = regGeo(new THREE.IcosahedronGeometry(0.95, 1));
  const crownSmallGeo = regGeo(new THREE.IcosahedronGeometry(0.72, 1));

  // Left tree
  addProp('tree-left-trunk', trunkGeo, NPR_COLORS.woodCrate, { position: [-4.6, 1.2, -1.8], materialId: 3 });
  addProp('tree-left-crown-0', crownBigGeo, NPR_COLORS.foliageLight, { position: [-4.6, 3.05, -1.8], scale: [1.15, 0.9, 1.05], isFoliage: true, materialId: 2 });
  addProp('tree-left-crown-1', crownMidGeo, NPR_COLORS.foliageDeep, { position: [-3.7, 2.55, -1.3], isFoliage: true, materialId: 2 });
  addProp('tree-left-crown-2', crownSmallGeo, NPR_COLORS.foliageLight, { position: [-5.4, 2.5, -2.3], isFoliage: true, materialId: 2 });

  // Right tree
  addProp('tree-right-trunk', trunkGeo, NPR_COLORS.woodCrate, { position: [4.8, 1.2, -2.1], materialId: 3 });
  addProp('tree-right-crown-0', crownBigGeo, NPR_COLORS.foliageDeep, { position: [4.8, 3.1, -2.1], scale: [1.1, 0.95, 1.1], isFoliage: true, materialId: 2 });
  addProp('tree-right-crown-1', crownMidGeo, NPR_COLORS.foliageLight, { position: [4.0, 2.65, -1.5], isFoliage: true, materialId: 2 });
  addProp('tree-right-crown-2', crownSmallGeo, NPR_COLORS.foliageLight, { position: [5.5, 2.4, -2.6], isFoliage: true, materialId: 2 });

  // 5. Contrast Showcase Props (Hard-edge Wooden Crates vs Smooth Ceramic Sculptures)
  const crateBigGeo = regGeo(new THREE.BoxGeometry(0.95, 0.95, 0.95));
  const crateSmallGeo = regGeo(new THREE.BoxGeometry(0.62, 0.62, 0.62));
  addProp('prop-crate-big', crateBigGeo, NPR_COLORS.woodCrate, {
    position: [-3.9, 0.475, 1.5],
    rotation: [0, 0.42, 0],
    materialId: 3,
  });
  addProp('prop-crate-small', crateSmallGeo, NPR_COLORS.stoneWarm, {
    position: [-3.75, 1.26, 1.55],
    rotation: [0, -0.25, 0],
    materialId: 3,
  });

  // Smooth pedestal + ceramic sphere & torus on right (exposes MatCap, Fresnel vs Depth Rim)
  const plinthGeo = regGeo(new THREE.CylinderGeometry(0.55, 0.65, 0.85, 20));
  addProp('prop-pedestal', plinthGeo, NPR_COLORS.stoneLight, { position: [3.95, 0.425, 1.35], materialId: 1 });
  const orbGeo = regGeo(new THREE.SphereGeometry(0.48, 28, 20));
  addProp('prop-ceramic-orb', orbGeo, NPR_COLORS.ceramicTeal, { position: [3.95, 1.33, 1.35], materialId: 4 });
  const torusGeo = regGeo(new THREE.TorusGeometry(0.38, 0.14, 16, 32));
  addProp('prop-gold-ring', torusGeo, NPR_COLORS.accentGold, {
    position: [3.05, 0.48, 2.25],
    rotation: [0.35, -0.5, 0.2],
    materialId: 4,
  });

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { root, props, dispose };
}
