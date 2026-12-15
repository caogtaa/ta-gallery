import * as THREE from 'three';
import type { GlobalConstraints } from '../types/technique';
import { computeLightDirection, createRawGLSL3Material } from '../harness/shader-utils';

/**
 * Shared Cornell-Box-Inspired Architectural Atrium & Reflection Gallery Bounds
 * Exact box bounds used by Box-Projected Cubemaps, L2 SH Probe Grid, SSR, and SSGI!
 */
export const GI_ROOM_MIN = new THREE.Vector3(-7.0, 0.0, -7.0);
export const GI_ROOM_MAX = new THREE.Vector3(7.0, 7.4, 7.0);
export const GI_PROBE_POS = new THREE.Vector3(0.0, 2.4, -0.4);

export interface GiObjectDescriptor {
  mesh: THREE.Mesh;
  baseColor: THREE.Color; // Linear RGB albedo
  roughness: number;
  metalness: number;
  emissive: THREE.Color;  // Linear RGB emissive (0 for non-emissive)
  isFloor?: boolean;
  isDynamic?: boolean;
}

export interface GiGalleryBuildResult {
  auxiliary: THREE.Object3D[];
  group: THREE.Group;
  objects: GiObjectDescriptor[];
  dynamicOrbMesh: THREE.Mesh;
  torusKnotMesh: THREE.Mesh;
  floorTileTex: THREE.DataTexture; // RGB = linear marble/terrazzo variation, A = spatially varying roughness!
  updateDynamicObjects: (elapsedSeconds: number, constraints: GlobalConstraints) => {
    lightDir: THREE.Vector3;
    orbPos: THREE.Vector3;
    orbColor: THREE.Color;
  };
  dispose: () => void;
}

/**
 * Generate seamless 256x256 polished dark terrazzo / marble floor texture (0 KB binary assets).
 * RGB: subtle dark-slate marble tile color variation (linear), A: roughness in [0.06..0.44] (glossy slabs + matte grout).
 */
export function createGalleryFloorTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const tiles = 4;
  const tilePx = size / tiles;

  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / tilePx);
    const ly = (y % tilePx) / tilePx;
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tilePx);
      const lx = (x % tilePx) / tilePx;

      const checker = (tx + ty) & 1;
      const border = Math.min(Math.min(lx, 1 - lx), Math.min(ly, 1 - ly));
      const isGrout = border < 0.032;

      // Subtle swirling marble veining (strictly periodic across tile wrap)
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const vein =
        0.5 +
        0.5 *
          Math.sin(
            u * 3.0 +
              v * 2.0 +
              Math.sin(u * 4.0 - v * 3.0) * 1.4 +
              Math.cos(u * 6.0 + v * 5.0) * 0.55
          );
      const veinRidge = Math.pow(vein, 3.0);

      let r: number;
      let g: number;
      let b: number;
      let rough: number;

      if (isGrout) {
        r = 0.08;
        g = 0.09;
        b = 0.11;
        rough = 0.78;
      } else if (checker === 0) {
        // Dark polished obsidian marble (high-contrast reflection showcase!)
        r = 0.055 + veinRidge * 0.055;
        g = 0.068 + veinRidge * 0.062;
        b = 0.088 + veinRidge * 0.072;
        rough = 0.04 + veinRidge * 0.055;
      } else {
        // Warm brushed stone terrazzo (slightly rougher -> shows roughness-blurred specular IBL & SSR!)
        r = 0.20 + veinRidge * 0.08;
        g = 0.19 + veinRidge * 0.075;
        b = 0.18 + veinRidge * 0.065;
        rough = 0.18 + veinRidge * 0.14;
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(THREE.MathUtils.clamp(r, 0, 1) * 255);
      data[idx + 1] = Math.round(THREE.MathUtils.clamp(g, 0, 1) * 255);
      data[idx + 2] = Math.round(THREE.MathUtils.clamp(b, 0, 1) * 255);
      data[idx + 3] = Math.round(THREE.MathUtils.clamp(rough, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Evaluate exact 9-coefficient L2 Spherical Harmonics (Ramamoorthi & Hanrahan) directly from our
 * Cornell gallery walls (crimson left, cobalt right, warm sunlit skylight top, dark floor, emissive orb).
 * Returns 9 THREE.Vector3 linear RGB SH irradiance coefficients ready for fast GPU evaluation!
 */
export function computeGallerySH9Coefficients(
  probePos: THREE.Vector3,
  lightDir: THREE.Vector3,
  orbPos: THREE.Vector3,
  orbColor: THREE.Color,
  includeDynamicOrb = true
): THREE.Vector3[] {
  const sh = Array.from({ length: 9 }, () => new THREE.Vector3(0, 0, 0));

  // Integrate irradiance over Fibonacci sphere (96 directions -> fast, smooth, exact wall bleed!)
  const samples = 96;
  const golden = Math.PI * (3.0 - Math.sqrt(5.0));
  const weight = (4.0 * Math.PI) / samples;

  // Room wall radiances (direct sun lit!)
  const leftRedDirect = Math.max(0.25, lightDir.x) * 1.65;
  const rightBlueDirect = Math.max(0.25, -lightDir.x) * 1.45;
  const backWallDirect = Math.max(0.25, lightDir.z) * 1.15;

  const colLeft = new THREE.Vector3(0.86, 0.08, 0.05).multiplyScalar(0.55 + leftRedDirect);
  const colRight = new THREE.Vector3(0.05, 0.34, 0.88).multiplyScalar(0.55 + rightBlueDirect);
  const colBack = new THREE.Vector3(0.76, 0.72, 0.65).multiplyScalar(0.45 + backWallDirect);
  const colCeiling = new THREE.Vector3(0.95, 0.90, 0.82).multiplyScalar(1.35);
  const colFloor = new THREE.Vector3(0.18, 0.19, 0.22);

  const dir = new THREE.Vector3();
  const rad = new THREE.Vector3();

  for (let i = 0; i < samples; i++) {
    const y = 1.0 - (i / (samples - 1)) * 2.0;
    const r = Math.sqrt(Math.max(0, 1.0 - y * y));
    const theta = golden * i;
    dir.set(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize();

    // Ray-box hit against room interior [-7..7, 0..7.4, -7..7]
    const tx = dir.x > 1e-4 ? (GI_ROOM_MAX.x - probePos.x) / dir.x : dir.x < -1e-4 ? (GI_ROOM_MIN.x - probePos.x) / dir.x : 1e6;
    const ty = dir.y > 1e-4 ? (GI_ROOM_MAX.y - probePos.y) / dir.y : dir.y < -1e-4 ? (GI_ROOM_MIN.y - probePos.y) / dir.y : 1e6;
    const tz = dir.z > 1e-4 ? (GI_ROOM_MAX.z - probePos.z) / dir.z : dir.z < -1e-4 ? (GI_ROOM_MIN.z - probePos.z) / dir.z : 1e6;
    const tHit = Math.min(tx, ty, tz);

    if (tHit === tx) {
      rad.copy(dir.x < 0 ? colLeft : colRight);
    } else if (tHit === ty) {
      if (dir.y > 0) {
        // Bright sunlit skylight aperture in the center of the ceiling!
        const hx = probePos.x + dir.x * tHit;
        const hz = probePos.z + dir.z * tHit;
        const inSkylight = Math.abs(hx) < 3.4 && Math.abs(hz + 0.5) < 3.4;
        rad.copy(colCeiling).multiplyScalar(inSkylight ? 2.1 : 0.42);
      } else {
        rad.copy(colFloor);
      }
    } else {
      rad.copy(colBack);
      // Glowing cyan/amber back alcove strips
      const hx = probePos.x + dir.x * tHit;
      const hy = probePos.y + dir.y * tHit;
      if (dir.z < 0 && hy > 1.0 && hy < 5.5) {
        if (Math.abs(hx + 3.8) < 0.75) rad.add(new THREE.Vector3(1.8, 0.55, 0.12));
        if (Math.abs(hx - 3.8) < 0.75) rad.add(new THREE.Vector3(0.12, 1.35, 1.9));
      }
    }

    // Add glowing orbiting emissive orb radiance into SH probe!
    if (includeDynamicOrb) {
      const toOrbX = orbPos.x - probePos.x;
      const toOrbY = orbPos.y - probePos.y;
      const toOrbZ = orbPos.z - probePos.z;
      const dist = Math.hypot(toOrbX, toOrbY, toOrbZ);
      if (dist > 0.2) {
        const dot = (dir.x * toOrbX + dir.y * toOrbY + dir.z * toOrbZ) / dist;
        if (dot > 0.82) {
          const glow = Math.pow((dot - 0.82) / 0.18, 2.0) * (2.6 / (1.0 + dist * dist * 0.22));
          rad.x += orbColor.r * glow;
          rad.y += orbColor.g * glow;
          rad.z += orbColor.b * glow;
        }
      }
    }

    // Real spherical harmonics basis multiplied by cosine-lobe convolution A_l (l=0: pi, l=1: 2pi/3, l=2: pi/4)
    const x = dir.x;
    const ny = dir.y;
    const z = dir.z;

    const c0 = 0.282095 * Math.PI * weight;
    const c1 = 0.488603 * (2.0 * Math.PI / 3.0) * weight;
    const c2a = 1.092548 * (Math.PI * 0.25) * weight;
    const c2b = 0.315392 * (Math.PI * 0.25) * weight;
    const c2c = 0.546274 * (Math.PI * 0.25) * weight;

    sh[0].addScaledVector(rad, c0);
    sh[1].addScaledVector(rad, c1 * ny);
    sh[2].addScaledVector(rad, c1 * z);
    sh[3].addScaledVector(rad, c1 * x);
    sh[4].addScaledVector(rad, c2a * x * ny);
    sh[5].addScaledVector(rad, c2a * ny * z);
    sh[6].addScaledVector(rad, c2b * (3.0 * ny * ny - 1.0));
    sh[7].addScaledVector(rad, c2a * x * z);
    sh[8].addScaledVector(rad, c2c * (x * x - z * z));
  }

  // Divide by PI to yield direct irradiance / PI diffuse term (ready to multiply by albedo!)
  for (let k = 0; k < 9; k++) {
    sh[k].multiplyScalar(1.0 / Math.PI);
  }
  return sh;
}

/**
 * Build the shared Cornell-inspired Architectural Gallery geometry with per-object PBR descriptors.
 * Callers supply a custom material factory so EVERY technique (Box Cubemap, SH GI, Split-Sum IBL,
 * SSR G-Buffer, SSGI) renders the EXACT same room & moving objects with pixel-perfect Split-Curtain alignment!
 */
export function buildGiGalleryScene(
  createMaterial: (desc: {
    baseColor: THREE.Color;
    roughness: number;
    metalness: number;
    emissive: THREE.Color;
    isFloor: boolean;
  }) => THREE.Material
): GiGalleryBuildResult {
  const group = new THREE.Group();
  const objects: GiObjectDescriptor[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const floorTileTex = createGalleryFloorTexture(256);
  disposables.push(floorTileTex);

  const addBox = (
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    hex: string,
    roughness: number,
    metalness = 0.0,
    emissiveHex = '#000000',
    emissiveMult = 0.0,
    isFloor = false
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const baseColor = new THREE.Color(hex).convertSRGBToLinear();
    const emissive = new THREE.Color(emissiveHex).convertSRGBToLinear().multiplyScalar(emissiveMult);
    const mat = createMaterial({ baseColor, roughness, metalness, emissive, isFloor });
    disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(px, py, pz);
    group.add(mesh);
    objects.push({ mesh, baseColor, roughness, metalness, emissive, isFloor });
    return mesh;
  };

  // 1. Polished Dark Terrazzo/Marble Floor (Y = 0)
  const floorGeo = new THREE.PlaneGeometry(14.0, 14.0);
  floorGeo.rotateX(-Math.PI * 0.5);
  const floorBase = new THREE.Color('#4a5568').convertSRGBToLinear();
  const floorMat = createMaterial({
    baseColor: floorBase,
    roughness: 0.08,
    metalness: 0.22,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: true,
  });
  disposables.push(floorGeo, floorMat);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  group.add(floorMesh);
  objects.push({
    mesh: floorMesh,
    baseColor: floorBase,
    roughness: 0.08,
    metalness: 0.22,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: true,
  });

  // 2. Iconic Cornell Colored Side Walls + Limestone Back Wall + Skylight Ceiling Frame
  // Left Crimson Wall (casts warm red GI color bleed!)
  addBox(0.35, 7.4, 14.2, -7.175, 3.7, 0.0, '#c83428', 0.84, 0.0);
  // Right Cobalt Wall (casts cool blue-teal GI color bleed!)
  addBox(0.35, 7.4, 14.2, 7.175, 3.7, 0.0, '#1d72b8', 0.84, 0.0);
  // Back Architectural Limestone Wall
  addBox(14.4, 7.4, 0.35, 0.0, 3.7, -7.175, '#d6cfc4', 0.82, 0.0);
  // Front Rear Wall (+Z cutaway plane facing -Z into the room):
  // Visible to CubeCamera & reflections inside the room (360° enclosure), while backface-culled
  // from outside (+Z > 7.0) so the main gallery camera frames the whole room without occlusion!
  const frontWallGeo = new THREE.PlaneGeometry(14.4, 7.4);
  frontWallGeo.rotateY(Math.PI);
  const frontWallBase = new THREE.Color('#8a94a6').convertSRGBToLinear();
  const frontWallMat = createMaterial({
    baseColor: frontWallBase,
    roughness: 0.82,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: false,
  });
  disposables.push(frontWallGeo, frontWallMat);
  const frontWallMesh = new THREE.Mesh(frontWallGeo, frontWallMat);
  frontWallMesh.position.set(0.0, 3.7, 7.0);
  group.add(frontWallMesh);
  objects.push({
    mesh: frontWallMesh,
    baseColor: frontWallBase,
    roughness: 0.82,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
  });

  // Ceiling perimeter beams framing a bright sunlit skylight panel in the center!
  addBox(14.4, 0.4, 3.8, 0.0, 7.6, -5.2, '#b9bec7', 0.85, 0.0);
  addBox(14.4, 0.4, 3.8, 0.0, 7.6, 5.2, '#b9bec7', 0.85, 0.0);
  addBox(3.6, 0.4, 6.8, -5.2, 7.6, 0.0, '#b9bec7', 0.85, 0.0);
  addBox(3.6, 0.4, 6.8, 5.2, 7.6, 0.0, '#b9bec7', 0.85, 0.0);
  // Glowing Daylight Skylight Ceiling Diffuser (vivid bright target in floor & chrome reflections!)
  addBox(7.0, 0.18, 6.8, 0.0, 7.55, 0.0, '#ffffff', 0.9, 0.0, '#fff7e8', 3.4);

  // 3. Back Wall Architectural Pilasters + High-Contrast Emissive Light Bars (Amber Left, Cyan Right)
  addBox(0.75, 7.4, 0.85, -5.2, 3.7, -6.65, '#c4bdb0', 0.72, 0.0);
  addBox(0.75, 7.4, 0.85, -2.0, 3.7, -6.65, '#c4bdb0', 0.72, 0.0);
  addBox(0.75, 7.4, 0.85, 2.0, 3.7, -6.65, '#c4bdb0', 0.72, 0.0);
  addBox(0.75, 7.4, 0.85, 5.2, 3.7, -6.65, '#c4bdb0', 0.72, 0.0);
  // Upper lintel trim
  addBox(14.0, 0.65, 0.95, 0.0, 6.6, -6.65, '#aba498', 0.68, 0.0);

  // Luminous Vertical Architectural Accent Light Bars (dramatic reflection & SSGI color-bleed emitters!)
  addBox(0.32, 4.6, 0.22, -3.6, 3.1, -6.85, '#ffbb55', 0.2, 0.0, '#ff8a1f', 4.6);
  addBox(0.32, 4.6, 0.22, 3.6, 3.1, -6.85, '#66eeff', 0.2, 0.0, '#18d4ff', 4.4);

  // 4. Central Matte White Sculpture Plinth + Torus Knot (Ultimate GI Color-Bleed & Contact Shadow Gauge!)
  addBox(2.2, 0.95, 2.2, 0.0, 0.475, -1.6, '#e6e4df', 0.88, 0.0);

  const auxiliary = [...group.children];
  const knotGeo = new THREE.TorusKnotGeometry(0.88, 0.27, 112, 22);
  const knotBase = new THREE.Color('#f0eee9').convertSRGBToLinear();
  const knotMat = createMaterial({
    baseColor: knotBase,
    roughness: 0.86,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: false,
  });
  disposables.push(knotGeo, knotMat);
  const torusKnotMesh = new THREE.Mesh(knotGeo, knotMat);
  torusKnotMesh.position.set(0.0, 2.38, -1.6);
  group.add(torusKnotMesh);
  objects.push({
    mesh: torusKnotMesh,
    baseColor: knotBase,
    roughness: 0.86,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
  });

  // 5. Left Flank: Matte White GI Sphere (right next to crimson wall!) + Mirror Chrome Sphere
  const sphereGeo = new THREE.SphereGeometry(0.95, 36, 24);
  disposables.push(sphereGeo);

  const matteLeftBase = new THREE.Color('#f2f0ec').convertSRGBToLinear();
  const matteLeftMat = createMaterial({
    baseColor: matteLeftBase,
    roughness: 0.92,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: false,
  });
  disposables.push(matteLeftMat);
  const matteLeftSphere = new THREE.Mesh(sphereGeo, matteLeftMat);
  matteLeftSphere.position.set(-4.3, 0.95, -0.8);
  group.add(matteLeftSphere);
  objects.push({
    mesh: matteLeftSphere,
    baseColor: matteLeftBase,
    roughness: 0.92,
    metalness: 0.0,
    emissive: new THREE.Color(0, 0, 0),
  });

  // Mirror Chrome Sphere (front-left)
  const chromeBase = new THREE.Color('#f4f7fb').convertSRGBToLinear();
  const chromeMat = createMaterial({
    baseColor: chromeBase,
    roughness: 0.04,
    metalness: 1.0,
    emissive: new THREE.Color(0, 0, 0),
    isFloor: false,
  });
  disposables.push(chromeMat);
  const chromeSphere = new THREE.Mesh(sphereGeo, chromeMat);
  chromeSphere.position.set(-2.6, 0.95, 2.15);
  group.add(chromeSphere);
  objects.push({
    mesh: chromeSphere,
    baseColor: chromeBase,
    roughness: 0.04,
    metalness: 1.0,
    emissive: new THREE.Color(0, 0, 0),
  });

  // 6. Right Flank: Roughness-Graded Brushed Gold Metallic Spheres (r = 0.14, 0.42, 0.76 -> exposes Split-Sum & Multi-Scatter!)
  const goldDefs: Array<[number, number, number, number]> = [
    [2.65, 0.78, 2.25, 0.12],
    [4.25, 0.78, 0.45, 0.44],
    [4.45, 0.78, -2.05, 0.78],
  ];
  const smallSphereGeo = new THREE.SphereGeometry(0.78, 32, 22);
  disposables.push(smallSphereGeo);

  for (const [gx, gy, gz, rough] of goldDefs) {
    const gBase = new THREE.Color('#f2c056').convertSRGBToLinear();
    const gMat = createMaterial({
      baseColor: gBase,
      roughness: rough,
      metalness: 1.0,
      emissive: new THREE.Color(0, 0, 0),
      isFloor: false,
    });
    disposables.push(gMat);
    const gm = new THREE.Mesh(smallSphereGeo, gMat);
    gm.position.set(gx, gy, gz);
    group.add(gm);
    objects.push({
      mesh: gm,
      baseColor: gBase,
      roughness: rough,
      metalness: 1.0,
      emissive: new THREE.Color(0, 0, 0),
    });
  }

  // 7. Dynamic Orbiting Glowing Emissive Sphere (proves dynamic SSR & live SSGI bounce vs static Cubemap/SH!)
  const orbGeo = new THREE.SphereGeometry(0.46, 24, 18);
  const orbBase = new THREE.Color('#ffefcf').convertSRGBToLinear();
  const orbEmissive = new THREE.Color('#ff6b2b').convertSRGBToLinear().multiplyScalar(5.8);
  const orbMat = createMaterial({
    baseColor: orbBase,
    roughness: 0.15,
    metalness: 0.0,
    emissive: orbEmissive,
    isFloor: false,
  });
  disposables.push(orbGeo, orbMat);
  const dynamicOrbMesh = new THREE.Mesh(orbGeo, orbMat);
  dynamicOrbMesh.position.set(0.0, 1.55, 1.8);
  group.add(dynamicOrbMesh);
  objects.push({
    mesh: dynamicOrbMesh,
    baseColor: orbBase,
    roughness: 0.15,
    metalness: 0.0,
    emissive: orbEmissive,
    isDynamic: true,
  });

  const lightDir = new THREE.Vector3();
  const orbPos = new THREE.Vector3();

  const updateDynamicObjects = (elapsedSeconds: number, constraints: GlobalConstraints) => {
    computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
    torusKnotMesh.rotation.y = elapsedSeconds * 0.32;
    torusKnotMesh.rotation.x = Math.sin(elapsedSeconds * 0.25) * 0.18;

    orbPos.set(
      Math.sin(elapsedSeconds * 0.72) * 3.1,
      1.35 + Math.sin(elapsedSeconds * 1.45) * 0.42,
      1.05 + Math.cos(elapsedSeconds * 0.72) * 1.85
    );
    dynamicOrbMesh.position.copy(orbPos);

    for (const obj of objects) {
      const m = obj.mesh.material;
      if ('wireframe' in m) {
        (m as THREE.RawShaderMaterial).wireframe = constraints.showWireframe;
      }
    }

    return { lightDir, orbPos, orbColor: orbEmissive };
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
  };

  return {
    group,
    auxiliary,
    objects,
    dynamicOrbMesh,
    torusKnotMesh,
    floorTileTex,
    updateDynamicObjects,
    dispose,
  };
}

const BAKE_VERT = `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BAKE_FRAG = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform vec3 uLightDir;
uniform sampler2D uFloorTex;
uniform int uIsFloor;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 albedo = uBaseColor;
  if (uIsFloor == 1) {
    albedo = texture(uFloorTex, vWorldPos.xz * 0.25).rgb;
  }
  float ndl = max(dot(N, L), 0.0);
  // Subtle analytical fill inside baked probe so dark corners keep natural bounce tone
  vec3 hemi = mix(vec3(0.06, 0.06, 0.08), vec3(0.22, 0.21, 0.20), N.y * 0.5 + 0.5);
  vec3 direct = albedo * (vec3(1.45, 1.32, 1.12) * ndl + hemi);
  fragColor = vec4(direct + uEmissive, 1.0);
}
`;

/**
 * Bake a real 6-face LINEAR HDR CubeMap of the static Cornell Gallery room from GI_PROBE_POS
 * using Three.js CubeCamera (runs ONCE on initialization, 0 KB binary assets).
 */
export function bakeGalleryEnvironmentCube(
  renderer: THREE.WebGLRenderer,
  lightDir: THREE.Vector3,
  size = 128
): THREE.WebGLCubeRenderTarget {
  renderer.extensions.get('EXT_color_buffer_float');
  renderer.extensions.get('OES_texture_float_linear');

  const cubeRT = new THREE.WebGLCubeRenderTarget(size, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
  });

  const bakeScene = new THREE.Scene();
  bakeScene.background = new THREE.Color(0x0b0e14);

  const floorTexRef: { tex: THREE.DataTexture | null } = { tex: null };
  const bakeMats: THREE.RawShaderMaterial[] = [];

  const gallery = buildGiGalleryScene(({ baseColor, emissive, isFloor }) => {
    const mat = createRawGLSL3Material({
      vertexShader: BAKE_VERT,
      fragmentShader: BAKE_FRAG,
      uniforms: {
        uBaseColor: { value: baseColor.clone() },
        uEmissive: { value: emissive.clone() },
        uLightDir: { value: lightDir.clone() },
        uFloorTex: { value: null },
        uIsFloor: { value: isFloor ? 1 : 0 },
      },
    });
    bakeMats.push(mat);
    return mat;
  });

  floorTexRef.tex = gallery.floorTileTex;
  for (const m of bakeMats) {
    m.uniforms.uFloorTex.value = floorTexRef.tex;
  }

  // Hide central sculpture & dynamic orb from room probe bake so probe captures clean architectural walls/lights
  gallery.dynamicOrbMesh.visible = false;
  gallery.torusKnotMesh.visible = false;
  bakeScene.add(gallery.group);

  const cubeCam = new THREE.CubeCamera(0.15, 40.0, cubeRT);
  cubeCam.position.copy(GI_PROBE_POS);

  renderer.setScissorTest(false);
  cubeCam.update(renderer, bakeScene);
  renderer.setRenderTarget(null);

  gallery.dispose();
  return cubeRT;
}

