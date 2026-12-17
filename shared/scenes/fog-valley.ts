import { grovePath, groveGeometry } from './fog-grove';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyBoxProjectionUv } from '@shared/harness/shader-utils';
import valleyPropsGlbUrl from '../assets/valley/props.glb?url';
import valleyStoneTexUrl from '../assets/valley/stone.jpg?url';

export type ValleyLayout = 'grove' | 'basin';

export interface FogValleyMesh {
  name: string;
  mesh: THREE.Mesh;
  baseColor: THREE.Color;
  castsShadow: boolean;
  isTerrain: boolean;
}

export interface FogValleyInstance {
  root: THREE.Group;
  meshes: FogValleyMesh[];
  casters: FogValleyMesh[];
  updateAnimation: (elapsedSeconds: number, animate: boolean) => void;
  /** Resolves once the Forma-authored props have been added to `meshes` / `casters`. */
  propsReady: Promise<void>;
  dispose: () => void;
}

let sharedWhiteTex: THREE.DataTexture | null = null;
/** 1x1 white texture so materials can keep a `uMap` sampler bound even without a map. */
export function getValleyWhiteTexture(): THREE.DataTexture {
  if (!sharedWhiteTex) {
    sharedWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    sharedWhiteTex.needsUpdate = true;
  }
  return sharedWhiteTex;
}

export const VALLEY_COLORS = {
  valleyFloor: new THREE.Color('#394452'),
  canyonWall: new THREE.Color('#5b6778'),
  highRidge: new THREE.Color('#808d9e'),
  viaductStone: new THREE.Color('#788394'),
  pillarWarm: new THREE.Color('#968b7c'),
  beaconAccent: new THREE.Color('#d98c5f'),
  fogColor: new THREE.Color('#65aac0'),
  sunScatterColor: new THREE.Color('#ffb75f'),
  sunLightColor: new THREE.Color('#ffe0ad'),
  skyZenith: new THREE.Color('#3e6187'),
  skyHorizon: new THREE.Color('#bcdfea'),
};

/**
 * Deterministic canyon heightfield:
 * - Deep mist basin along x ≈ 0 (y ≈ -2.0 .. -1.4)
 * - Rising canyon walls on both flanks (|x| > 7, climbing to y ≈ +8..+12)
 * - Far jagged mountain peaks (z < -28, rising to y ≈ +14..+22) that poke ABOVE height fog!
 */
export function evaluateValleyHeight(x: number, z: number): number {
  const absX = Math.abs(x);
  // Canyon trough widens slightly near camera and narrows in distance
  const wallT = THREE.MathUtils.smoothstep(absX, 5.5, 22.0);
  const sideWall = wallT * wallT * 10.5;

  // Undulating layered hills along canyon walls
  const hillNoise =
    Math.sin(x * 0.19 + z * 0.14) * 1.45 +
    Math.cos(x * 0.37 - z * 0.22) * 0.72 +
    Math.sin(x * 0.08 + z * 0.09) * 1.1;

  // Distant mountain range behind viaduct (z < -26)
  const farPeakMask = THREE.MathUtils.smoothstep(-z, 24.0, 56.0);
  const ridgeWave = Math.abs(Math.sin(x * 0.14 + 0.6)) * 12.0 + Math.abs(Math.cos(x * 0.27 - z * 0.08)) * 5.5;
  const farPeaks = farPeakMask * (4.5 + ridgeWave);

  // Subtle floor elevation gently sloping downward into the canyon basin
  const floorBase = -2.1 + Math.sin(z * 0.12) * 0.35;
  const wallBlend = THREE.MathUtils.smoothstep(absX, 3.8, 12.0);

  return floorBase + sideWall + hillNoise * (0.2 + 0.8 * wallBlend) + farPeaks;
}

function createValleyTerrainGeometry(grove: boolean): THREE.BufferGeometry {
  const width = 76;
  const depth = 92;
  const segX = 76;
  const segZ = 92;

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  // Center along z = -22 so it spans z in [-68, +24]
  geo.translate(0, 0, -22);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();
  const grass = new THREE.Color(0x50643d);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = evaluateValleyHeight(x, z);
    pos.setY(i, y);

    // Subtle elevation-based albedo tinting (dark cool basin -> lighter dry ridge)
    const hLow = THREE.MathUtils.clamp((y + 2.2) / 5.5, 0, 1);
    const hHigh = THREE.MathUtils.clamp((y - 3.5) / 11.0, 0, 1);
    tmpColor.copy(VALLEY_COLORS.valleyFloor).lerp(VALLEY_COLORS.canyonWall, hLow);
    tmpColor.lerp(VALLEY_COLORS.highRidge, hHigh * 0.75);
    if (grove) {
      const edge = THREE.MathUtils.smoothstep(Math.abs(x - grovePath(z)), 0.55, 2.2);
      tmpColor.setHex(0x967955).lerp(grass, edge).lerp(VALLEY_COLORS.highRidge, hHigh);
      tmpColor.multiplyScalar(0.84 + 0.16 * Math.sin(x * 1.6 + z) * Math.cos(z * 0.8));
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * The comparison scene shares a pine grove and arch. The interactive basin retains its original layout:
 * - Low sunken basin (y ≈ -2m) + tall flanking ridges & distant peaks (y ≈ +18m, z ≈ -58m)
 *   -> Immediately exposes Distance Fog vs Analytical Height Fog vertical stratification
 * - Elevated 4-bay Stone Viaduct & Slotted Sun-Blocker Colonnade at z = -12
 *   -> Casts razor-clear crepuscular God Rays into the mist for Raymarched & Froxel Volumetric Fog!
 * - Foreground ruined obelisks, midground watchtower, and bobbing canyon monolith
 *   -> Exposes near/mid/far depth layering, voxel light-leaking, and dynamic volumetric occlusion.
 */
export function createFogValley(
  createMaterial: (info: {
    color: THREE.Color;
    isTerrain: boolean;
    name: string;
    map?: THREE.Texture | null;
  }) => THREE.Material,
  layout: ValleyLayout = 'grove',
): FogValleyInstance {
  const grove = layout === 'grove';
  const root = new THREE.Group();
  root.name = 'fog-valley';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const meshes: FogValleyMesh[] = [];
  const casters: FogValleyMesh[] = [];

  const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const addMesh = (
    name: string,
    geometry: THREE.BufferGeometry,
    color: THREE.Color,
    opts: {
      position?: [number, number, number];
      rotation?: [number, number, number];
      castsShadow?: boolean;
      isTerrain?: boolean;
      map?: THREE.Texture | null;
    } = {},
  ): THREE.Mesh => {
    const isTerrain = opts.isTerrain ?? false;
    const castsShadow = opts.castsShadow ?? true;
    const mat = createMaterial({ color, isTerrain, name, map: opts.map ?? null });
    materials.push(mat);

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    if (opts.position) mesh.position.set(...opts.position);
    if (opts.rotation) mesh.rotation.set(...opts.rotation);
    root.add(mesh);

    const entry: FogValleyMesh = { name, mesh, baseColor: color, castsShadow, isTerrain };
    meshes.push(entry);
    if (castsShadow) casters.push(entry);
    return mesh;
  };

  // 1. Valley Terrain Heightfield
  const terrainGeo = registerGeo(createValleyTerrainGeometry(grove));
  addMesh('valley-terrain', terrainGeo, new THREE.Color('#ffffff'), {
    isTerrain: true,
    castsShadow: true,
  });

  if (grove) {
    groveGeometry(evaluateValleyHeight).forEach((g, i) =>
      addMesh(i ? 'understory' : 'pine-ruins', registerGeo(g), new THREE.Color(0xffffff), {
        isTerrain: true,
        castsShadow: i === 0,
      }),
    );
  } else {
    // 2. Main Sun-Slicing Stone Viaduct / Colonnade across the canyon at z = -12
    // Tall narrow columns with clean air gaps so low sun carves distinct God Rays!
    const pillarGeo = registerGeo(new THREE.BoxGeometry(1.55, 11.5, 1.8));
    const pillarXs = [-11.0, -5.5, 0.0, 5.5, 11.0];
    pillarXs.forEach((px, idx) => {
      addMesh(`viaduct-pillar-${idx}`, pillarGeo, VALLEY_COLORS.viaductStone, {
        position: [px, 3.2, -12.0],
        castsShadow: true,
      });
    });

    // Upper Viaduct Bridge Deck + Parapet Slats (casts crisp horizontal & vertical volumetric bars)
    const deckGeo = registerGeo(new THREE.BoxGeometry(27.0, 1.45, 2.3));
    addMesh('viaduct-deck', deckGeo, VALLEY_COLORS.viaductStone, {
      position: [0.0, 9.2, -12.0],
      castsShadow: true,
    });

    const merlonGeo = registerGeo(new THREE.BoxGeometry(1.6, 1.15, 0.7));
    for (let i = -5; i <= 5; i++) {
      addMesh(`viaduct-merlon-${i}`, merlonGeo, VALLEY_COLORS.pillarWarm, {
        position: [i * 2.35, 10.45, -11.3],
        castsShadow: true,
      });
    }

    // 3. Secondary Midground Light-Gate Columns (z = -24, offset X so layered shafts overlap!)
    const gatePillarGeo = registerGeo(new THREE.BoxGeometry(1.9, 13.5, 1.9));
    [-7.5, -2.2, 3.4, 8.8].forEach((px, idx) => {
      addMesh(`mid-gate-${idx}`, gatePillarGeo, VALLEY_COLORS.canyonWall, {
        position: [px, 4.4, -24.5],
        castsShadow: true,
      });
    });
    const gateBeamGeo = registerGeo(new THREE.BoxGeometry(20.0, 1.8, 2.2));
    addMesh('mid-gate-beam', gateBeamGeo, VALLEY_COLORS.canyonWall, {
      position: [0.6, 11.4, -24.5],
      castsShadow: true,
    });

    // 4. Midground Watchtower on left ridge (protrudes above low height fog!)
    const towerGeo = registerGeo(new THREE.CylinderGeometry(1.35, 1.75, 13.0, 8));
    addMesh('ridge-watchtower', towerGeo, VALLEY_COLORS.pillarWarm, {
      position: [-12.5, 6.2, -29.0],
      castsShadow: true,
    });
    const roofGeo = registerGeo(new THREE.ConeGeometry(2.1, 3.2, 8));
    addMesh('ridge-watchtower-roof', roofGeo, VALLEY_COLORS.beaconAccent, {
      position: [-12.5, 14.2, -29.0],
      castsShadow: true,
    });

    // 5. Foreground Framing Ruins (clear near-field depth contrast)
    const fgColLeftGeo = registerGeo(new THREE.BoxGeometry(1.15, 5.2, 1.15));
    addMesh('fg-pillar-left', fgColLeftGeo, VALLEY_COLORS.pillarWarm, {
      position: [-5.6, 0.6, 1.8],
      rotation: [0, 0.25, 0.04],
      castsShadow: true,
    });
    const fgColRightGeo = registerGeo(new THREE.BoxGeometry(1.3, 6.4, 1.3));
    addMesh('fg-pillar-right', fgColRightGeo, VALLEY_COLORS.pillarWarm, {
      position: [5.9, 1.3, -1.2],
      rotation: [0, -0.3, -0.03],
      castsShadow: true,
    });

    // Stepping stones / sunken obelisks inside the deep valley mist floor (y ≈ -1.5)
    const basinPillarGeo = registerGeo(new THREE.BoxGeometry(1.0, 3.2, 1.0));
    [-2.6, 2.8].forEach((px, idx) => {
      addMesh(`basin-marker-${idx}`, basinPillarGeo, VALLEY_COLORS.viaductStone, {
        position: [px, -0.6, -5.2 - idx * 2.2],
        rotation: [0, 0.4 * (idx + 1), 0],
        castsShadow: true,
      });
    });
  }
  // 6. Dynamic Floating Canyon Monolith (shifts volumetric shadow shafts dynamically!)
  const monolithGeo = registerGeo(new THREE.OctahedronGeometry(1.45, 0));
  const monolith = addMesh('floating-monolith', monolithGeo, VALLEY_COLORS.beaconAccent, {
    position: [0.0, 3.6, -5.5],
    castsShadow: true,
  });

  if (grove) monolith.scale.setScalar(0.14);
  const updateAnimation = (elapsedSeconds: number, animate: boolean) => {
    const t = animate ? elapsedSeconds : 1.2;
    if (grove) monolith.position.set(1.75, -0.6 + 0.1 * Math.sin(t), -12);
    else monolith.position.set(Math.sin(t * 0.55) * 3.4, 3.5 + Math.cos(t * 0.9) * 1.15, -5.5);
    monolith.rotation.y = t * 0.6;
    monolith.rotation.z = Math.sin(t * 0.4) * 0.2;
    root.updateMatrixWorld(true);
  };

  updateAnimation(1.2, false);

  // -------------------------------------------------------------------------
  // 7. Forma-authored hard-surface props (loaded async, appended to meshes/casters)
  // -------------------------------------------------------------------------
  const PROP_PLACEMENTS: Array<{
    name: string;
    x: number;
    z: number;
    yaw: number;
    sink: number;
    color: string;
  }> = [
    { name: 'viaduct', x: 0.0, z: -30.0, yaw: 0.0, sink: 0.35, color: '#8f9bab' },
    { name: 'ruin', x: -10.5, z: -14.0, yaw: 0.42, sink: 0.25, color: '#8f9bab' },
    { name: 'bridge', x: 0.5, z: -3.5, yaw: 0.1, sink: 0.3, color: '#8f9bab' },
    { name: 'column', x: -7.5, z: -6.5, yaw: 0.8, sink: 0.2, color: '#969cab' },
    { name: 'column', x: -6.5, z: -11.0, yaw: 2.1, sink: 0.2, color: '#969cab' },
    { name: 'column', x: 7.2, z: -9.0, yaw: 4.0, sink: 0.2, color: '#969cab' },
    { name: 'shrine', x: 10.6, z: -18.5, yaw: -0.5, sink: 0.3, color: '#8f9bab' },
  ];

  const propsReady = new Promise<void>((resolve) => {
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();
    gltfLoader.load(
      valleyPropsGlbUrl,
      (gltf) => {
        // Group every primitive under its owning glTF node name (multi-material parts are
        // exported as several primitives and wrapped in a Group by GLTFLoader).
        const source = new Map<string, THREE.Mesh[]>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const owner =
            (mesh.userData?.name as string | undefined) ??
            (mesh.parent?.userData?.name as string | undefined) ??
            mesh.name;
          const list = source.get(owner) ?? [];
          list.push(mesh);
          source.set(owner, list);
        });
        const stoneTex = texLoader.load(valleyStoneTexUrl);
        stoneTex.wrapS = THREE.RepeatWrapping;
        stoneTex.wrapT = THREE.RepeatWrapping;
        textures.push(stoneTex);

        for (const p of PROP_PLACEMENTS) {
          if (grove && p.z > -25) continue;
          const parts = source.get(p.name);
          if (!parts) continue;
          const y = evaluateValleyHeight(p.x, p.z) - p.sink;
          for (let i = 0; i < parts.length; i++) {
            // World-scale box projection so the tiling masonry texture keeps a constant
            // texel density (the exported glb carries no UVs).
            const geo = registerGeo(applyBoxProjectionUv(parts[i].geometry, 2.4));
            addMesh(
              `prop-${p.name}-${i}-${p.x.toFixed(0)},${p.z.toFixed(0)}`,
              geo,
              new THREE.Color(p.color),
              {
                position: [p.x, y, p.z],
                rotation: [0, p.yaw, 0],
                castsShadow: true,
                isTerrain: false,
                map: stoneTex,
              },
            );
          }
        }
        resolve();
      },
      undefined,
      (err) => {
        console.error('[fog-valley] failed to load props.glb:', err);
        resolve();
      },
    );
  });

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  };

  return {
    root,
    meshes,
    casters,
    updateAnimation,
    propsReady,
    dispose,
  };
}
