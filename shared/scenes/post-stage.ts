import * as THREE from 'three';

export interface PostStageMesh {
  name: string;
  mesh: THREE.Mesh;
  albedo: THREE.Color;
  emissive: THREE.Color; // HDR linear emissive (> 1.0 drives Tonemapping hue-shift, Bloom & Bokeh!)
  roughness: number;
  metallic: number;
  isGround: boolean;
  isChecker: boolean;
}

export interface PostStageInstance {
  root: THREE.Group;
  meshes: PostStageMesh[];
  updateAnimation: (elapsedSeconds: number, animate: boolean) => void;
  dispose: () => void;
}

/**
 * Shared linear-HDR surface shader for `post-stage`.
 * Outputs true unbounded Linear HDR radiance (0 .. 18+) into RGBA16F capture targets so
 * Tonemapping (ACES vs AgX vs Reinhard), Dual Kawase Bloom (+ Karis firefly guard),
 * SSAO/GTAO, Bokeh DoF, and FXAA all operate on identical pixel-aligned source imagery.
 */
export const POST_STAGE_SCENE_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const POST_STAGE_SCENE_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;

uniform vec3 uAlbedo;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetallic;
uniform float uIsGround;
uniform float uIsChecker;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;

out vec4 fragColor;

float floorGrid(vec2 p) {
  vec2 g = abs(fract(p * 0.5 - 0.5) - 0.5) / max(fwidth(p * 0.5), vec2(0.0001));
  return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 H = normalize(L + V);

  vec3 base = uAlbedo;
  if (uIsGround > 0.5) {
    float g = floorGrid(vWorldPos.xz);
    base = mix(base, base * 0.72, g * 0.65);
  }
  if (uIsChecker > 0.5) {
    // High-frequency diagonal micro-checker to expose FXAA texture-blur trade-off
    vec2 c = floor(vWorldPos.xy * 6.5 + vWorldPos.z * 2.0);
    float chk = mod(c.x + c.y, 2.0);
    base = mix(vec3(0.14, 0.16, 0.20), vec3(0.86, 0.88, 0.92), chk);
  }

  float ndotl = max(dot(N, L), 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float ndotv = max(dot(N, V), 0.0);

  // Clean analytical GGX-like specular (high intensity on smooth metals to test HDR Bloom & Karis fireflies!)
  float alpha = max(uRoughness * uRoughness, 0.03);
  float alpha2 = alpha * alpha;
  float denom = ndoth * ndoth * (alpha2 - 1.0) + 1.0;
  float D = alpha2 / max(3.14159265 * denom * denom, 1e-4);
  vec3 F0 = mix(vec3(0.04), base, uMetallic);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - ndotv, 5.0);
  vec3 spec = F * min(D * 0.28, 16.0) * ndotl;

  // Dual fill + key lighting + cool gallery ambient
  vec3 keyLight = vec3(1.55, 1.44, 1.28) * ndotl;
  vec3 rimFill = vec3(0.32, 0.50, 0.85) * max(dot(N, normalize(vec3(-0.7, 0.35, -0.6))), 0.0);
  vec3 hemi = mix(vec3(0.08, 0.09, 0.13), vec3(0.24, 0.28, 0.38), N.y * 0.5 + 0.5);

  vec3 diffuse = base * (1.0 - uMetallic * 0.85) * (keyLight + rimFill + hemi);
  vec3 linearHdr = diffuse + spec * vec3(1.8, 1.7, 1.5) + uEmissive;

  fragColor = vec4(max(linearHdr, vec3(0.0)), 1.0);
}
`;

export const POST_STAGE_NORMAL_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vViewNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wn = normalize(mat3(modelMatrix) * normal);
  vViewNormal = normalize(mat3(viewMatrix) * wn);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const POST_STAGE_NORMAL_FRAG = `
precision mediump float;
in vec3 vViewNormal;
out vec4 fragColor;
void main() {
  fragColor = vec4(normalize(vViewNormal) * 0.5 + 0.5, 1.0);
}
`;

/**
 * Builds the canonical procedural HDR Post-Processing Showcase Stage (`post-stage`):
 * - Near foreground pillar + glowing amber lantern (z = +2.4) -> Near-field Bokeh DoF & CoC edge bleeding
 * - Midground recessed alabaster crevice gallery + stacked blocks + clustered matte spheres -> Intense SSAO/GTAO contact occlusion!
 * - Midground chrome torus knot + tiny specular firefly beads (HDR specular > 10.0) -> Dual Kawase Bloom & Karis Average!
 * - High-contrast thin diagonal metallic louver slats + micro-checker panel -> FXAA stair-step cleanup vs fine-texture blur!
 * - Far neon archway with intense HDR orange / magenta / cyan emissive strips & bokeh orbs (radiance 8..16) -> ACES vs AgX hue shift & circular Bokeh discs!
 */
export function createPostStage(
  createMaterial: (info: {
    albedo: THREE.Color;
    emissive: THREE.Color;
    roughness: number;
    metallic: number;
    isGround: boolean;
    isChecker: boolean;
    name: string;
  }) => THREE.Material
): PostStageInstance {
  const root = new THREE.Group();
  root.name = 'post-stage';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const meshes: PostStageMesh[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const addMesh = (
    name: string,
    geometry: THREE.BufferGeometry,
    opts: {
      albedo?: string;
      emissive?: [number, number, number]; // true unbounded HDR RGB
      roughness?: number;
      metallic?: number;
      position?: [number, number, number];
      rotation?: [number, number, number];
      isGround?: boolean;
      isChecker?: boolean;
    } = {}
  ): THREE.Mesh => {
    const albedo = new THREE.Color(opts.albedo ?? '#b8bec8');
    const emissive = opts.emissive ? new THREE.Color().setRGB(...opts.emissive) : new THREE.Color(0, 0, 0);
    const roughness = opts.roughness ?? 0.65;
    const metallic = opts.metallic ?? 0.0;
    const isGround = opts.isGround ?? false;
    const isChecker = opts.isChecker ?? false;

    const mat = createMaterial({ albedo, emissive, roughness, metallic, isGround, isChecker, name });
    materials.push(mat);

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    if (opts.position) mesh.position.set(...opts.position);
    if (opts.rotation) mesh.rotation.set(...opts.rotation);
    root.add(mesh);

    meshes.push({ name, mesh, albedo, emissive, roughness, metallic, isGround, isChecker });
    return mesh;
  };

  // 1. Dark Gallery Floor (y = 0)
  const floorGeo = regGeo(new THREE.PlaneGeometry(34, 34));
  floorGeo.rotateX(-Math.PI / 2);
  addMesh('gallery-floor', floorGeo, {
    albedo: '#3c4350',
    roughness: 0.42,
    metallic: 0.15,
    isGround: true,
  });

  // 2. FOREGROUND (z ≈ +2.4) — Near-field DoF subject + crisp foreground silhouette
  const fgPedestalGeo = regGeo(new THREE.BoxGeometry(0.9, 1.35, 0.9));
  addMesh('fg-pedestal', fgPedestalGeo, {
    albedo: '#a9b1bd',
    roughness: 0.72,
    position: [-2.35, 0.675, 2.35],
    rotation: [0, 0.28, 0],
  });
  const fgLanternGeo = regGeo(new THREE.OctahedronGeometry(0.32, 0));
  const fgLantern = addMesh('fg-hdr-lantern', fgLanternGeo, {
    albedo: '#ffb060',
    emissive: [6.5, 2.3, 0.35], // Intense warm orange -> exposes ACES orange-to-yellow shift vs AgX!
    roughness: 0.25,
    position: [-2.35, 1.72, 2.35],
  });

  // Foreground diagonal thin louver rack on right (classic FXAA stair-step torture test!)
  const slatGeo = regGeo(new THREE.BoxGeometry(0.045, 2.6, 0.08));
  for (let i = 0; i < 6; i++) {
    addMesh(`fxaa-slat-${i}`, slatGeo, {
      albedo: '#d8dee8',
      roughness: 0.35,
      metallic: 0.5,
      position: [2.25 + i * 0.24, 1.35, 2.1 - i * 0.12],
      rotation: [0, -0.35, 0.24], // Diagonal tilt maximizes pixel stair-stepping!
    });
  }

  // Fine high-frequency checker reference panel (exposes FXAA texture-blurring trade-off!)
  const checkerGeo = regGeo(new THREE.BoxGeometry(1.15, 1.15, 0.14));
  addMesh('fxaa-checker-board', checkerGeo, {
    albedo: '#ffffff',
    roughness: 0.85,
    isChecker: true,
    position: [2.85, 0.62, 0.1],
    rotation: [0, -0.55, 0],
  });

  // 3. MIDGROUND HERO & SSAO/GTAO CREVICE ALCOVE (z ≈ -0.8 .. -2.5)
  // Stepped white matte alabaster plinth (deep concave right-angle corners for SSAO/GTAO!)
  const dais0 = regGeo(new THREE.BoxGeometry(4.2, 0.35, 3.2));
  addMesh('ao-dais-0', dais0, { albedo: '#cfd4dc', roughness: 0.85, position: [-0.1, 0.175, -0.9] });
  const dais1 = regGeo(new THREE.BoxGeometry(2.8, 0.35, 2.2));
  addMesh('ao-dais-1', dais1, { albedo: '#d8dce3', roughness: 0.85, position: [-0.1, 0.525, -0.9] });

  // Clustered matte spheres packed tightly in a corner (textbook SSAO vs GTAO contact-occlusion test!)
  const aoWallL = regGeo(new THREE.BoxGeometry(0.32, 2.3, 2.4));
  addMesh('ao-corner-wall-l', aoWallL, { albedo: '#d0d5dd', roughness: 0.88, position: [-2.85, 1.15, -1.6] });
  const aoWallB = regGeo(new THREE.BoxGeometry(2.6, 2.3, 0.32));
  addMesh('ao-corner-wall-b', aoWallB, { albedo: '#d0d5dd', roughness: 0.88, position: [-1.7, 1.15, -2.65] });

  const matteBallGeo = regGeo(new THREE.SphereGeometry(0.42, 24, 20));
  const ballCoords: Array<[number, number, number]> = [
    [-2.22, 0.42, -2.02],
    [-1.42, 0.42, -2.05],
    [-2.18, 0.42, -1.22],
    [-1.88, 1.12, -1.78],
  ];
  ballCoords.forEach((pos, idx) => {
    addMesh(`ao-cluster-sphere-${idx}`, matteBallGeo, {
      albedo: '#e2e5ea',
      roughness: 0.9,
      position: pos,
    });
  });

  // Central rotating polished chrome TorusKnot (high-intensity specular glints -> Karis Average firefly test!)
  const knotGeo = regGeo(new THREE.TorusKnotGeometry(0.62, 0.2, 96, 20));
  const heroKnot = addMesh('hero-chrome-knot', knotGeo, {
    albedo: '#e8edf5',
    roughness: 0.12,
    metallic: 0.92,
    position: [0.15, 1.65, -0.7],
  });

  // Tiny high-radiance HDR pin lights orbiting the chrome knot (pure Bloom & Karis Average stress test!)
  const pinGeo = regGeo(new THREE.SphereGeometry(0.085, 12, 10));
  const fireflyPinA = addMesh('hdr-pin-cyan', pinGeo, {
    albedo: '#ffffff',
    emissive: [0.9, 10.5, 14.0],
    position: [1.1, 1.8, -0.4],
  });
  const fireflyPinB = addMesh('hdr-pin-magenta', pinGeo, {
    albedo: '#ffffff',
    emissive: [13.5, 1.1, 8.5],
    position: [-0.8, 2.1, -0.9],
  });

  // 4. BACKGROUND NEON GALLERY ARCHWAY & DISTANT BOKEH ORBS (z ≈ -5.8 .. -12.5)
  const colGeo = regGeo(new THREE.BoxGeometry(0.8, 4.6, 0.9));
  [-3.8, -1.5, 1.5, 3.8].forEach((x, i) => {
    addMesh(`bg-col-${i}`, colGeo, { albedo: '#6d7788', roughness: 0.7, position: [x, 2.3, -6.2] });
  });
  const lintelGeo = regGeo(new THREE.BoxGeometry(9.6, 0.75, 1.1));
  addMesh('bg-lintel', lintelGeo, { albedo: '#5c6676', roughness: 0.72, position: [0, 4.85, -6.2] });

  // Vertical HDR Neon Tubes recessed along the archway (intense saturated colors for ACES vs AgX + Bloom!)
  const neonTubeGeo = regGeo(new THREE.CylinderGeometry(0.075, 0.075, 3.8, 12));
  addMesh('hdr-neon-orange', neonTubeGeo, {
    emissive: [12.0, 3.4, 0.3], // Extreme fiery orange (ACES turns yellow, AgX preserves hue!)
    position: [-2.65, 2.2, -6.0],
  });
  addMesh('hdr-neon-cyan', neonTubeGeo, {
    emissive: [0.4, 8.8, 12.5], // Electric cyan
    position: [0.0, 2.2, -6.0],
  });
  addMesh('hdr-neon-magenta', neonTubeGeo, {
    emissive: [11.0, 0.8, 7.2], // Vivid magenta
    position: [2.65, 2.2, -6.0],
  });

  // Far dark back wall + bright floating HDR Bokeh Orbs (z = -10.5 .. -12.0) -> explodes into circular Bokeh discs in DoF!
  const backWallGeo = regGeo(new THREE.BoxGeometry(24, 9, 0.5));
  addMesh('far-back-wall', backWallGeo, { albedo: '#232834', roughness: 0.9, position: [0, 4.2, -13.5] });

  const bokehOrbGeo = regGeo(new THREE.SphereGeometry(0.24, 14, 12));
  const bokehSpecs: Array<{ pos: [number, number, number]; em: [number, number, number] }> = [
    { pos: [-4.6, 3.4, -10.8], em: [10.0, 5.5, 1.0] },
    { pos: [-2.1, 1.3, -11.4], em: [1.0, 9.5, 12.0] },
    { pos: [-0.8, 3.8, -11.8], em: [12.0, 2.2, 6.5] },
    { pos: [1.2, 2.9, -11.2], em: [11.5, 8.2, 1.8] },
    { pos: [3.2, 1.6, -10.6], em: [2.0, 10.5, 6.5] },
    { pos: [4.8, 3.7, -11.5], em: [10.5, 1.8, 11.0] },
    { pos: [0.3, 1.0, -10.2], em: [14.0, 12.0, 9.0] },
  ];
  const bokehOrbs: THREE.Mesh[] = [];
  bokehSpecs.forEach((b, i) => {
    bokehOrbs.push(
      addMesh(`far-bokeh-orb-${i}`, bokehOrbGeo, {
        emissive: b.em,
        position: b.pos,
      })
    );
  });

  const updateAnimation = (elapsedSeconds: number, animate: boolean) => {
    const t = animate ? elapsedSeconds : 1.0;

    heroKnot.rotation.y = t * 0.55;
    heroKnot.rotation.x = Math.sin(t * 0.4) * 0.35;

    fgLantern.rotation.y = t * 0.85;
    fgLantern.position.y = 1.72 + Math.sin(t * 1.4) * 0.14;

    fireflyPinA.position.set(
      0.15 + Math.cos(t * 1.25) * 1.25,
      1.75 + Math.sin(t * 1.9) * 0.4,
      -0.7 + Math.sin(t * 1.25) * 1.15
    );
    fireflyPinB.position.set(
      0.15 + Math.cos(t * 0.95 + 2.4) * 1.35,
      1.85 + Math.cos(t * 1.6) * 0.45,
      -0.7 + Math.sin(t * 0.95 + 2.4) * 1.2
    );

    bokehOrbs.forEach((orb, idx) => {
      const base = bokehSpecs[idx].pos;
      orb.position.y = base[1] + Math.sin(t * 0.9 + idx * 1.1) * 0.28;
    });

    root.updateMatrixWorld(true);
  };

  updateAnimation(1.0, false);

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { root, meshes, updateAnimation, dispose };
}
