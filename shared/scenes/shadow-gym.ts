import * as THREE from 'three';

export interface ShadowGymCaster {
  name: string;
  mesh: THREE.Mesh;
  blobRadius: number;
  baseY: number;
  isDynamic: boolean;
}

export interface ShadowGymSurface {
  mesh: THREE.Mesh;
  baseColor: THREE.Color;
  isGround: boolean;
  castsShadow: boolean;
}

export interface ShadowGymInstance {
  root: THREE.Group;
  groundMesh: THREE.Mesh;
  surfaces: ShadowGymSurface[];
  casters: ShadowGymCaster[];
  updateAnimation: (elapsedSeconds: number, animate: boolean) => void;
  dispose: () => void;
}

// Consistent neutral palette designed to expose shadow edges, acne, and penumbra clearly
export const GYM_COLORS = {
  ground: new THREE.Color('#c9cdd4'),
  architecture: new THREE.Color('#aeb6c2'),
  ramp: new THREE.Color('#9ea9b8'),
  pillar: new THREE.Color('#d6d9df'),
  heroA: new THREE.Color('#e09f67'), // warm terracotta
  heroB: new THREE.Color('#669bbc'), // muted slate blue
  heroC: new THREE.Color('#7fb685'), // sage green
  accent: new THREE.Color('#d66853'), // coral accent
};

export const GYM_LIGHTING = {
  sunColor: new THREE.Color('#fff7e8'),
  skyColor: new THREE.Color('#8eb4d9'),
  groundBounceColor: new THREE.Color('#4a4f5c'),
  ambientIntensity: 0.34,
  sunIntensity: 1.05,
};

/**
 * Builds the canonical procedural shadow test gym:
 * - Large flat ground plane (y = 0) -> ideal showcase for Planar Shadow
 * - 3-step staircase & 22-deg sloped ramp -> exposes Blob & Planar failure on non-flat surfaces
 * - Tall slender obelisk -> exposes contact hardening vs penumbra widening (PCF vs PCSS)
 * - Archway & curved torus knot -> exposes self-shadowing, bias acne, and Peter Panning
 * - Floating animated sphere + orbiting cube -> exposes height-dependent penumbra & dynamic tracking
 */
export function createShadowGym(
  createMaterial: (info: { color: THREE.Color; isGround: boolean; name: string }) => THREE.Material
): ShadowGymInstance {
  const root = new THREE.Group();
  root.name = 'shadow-gym';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const surfaces: ShadowGymSurface[] = [];
  const casters: ShadowGymCaster[] = [];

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
      isGround?: boolean;
      castsShadow?: boolean;
      blobRadius?: number;
      isDynamic?: boolean;
    } = {}
  ): THREE.Mesh => {
    const isGround = opts.isGround ?? false;
    const castsShadow = opts.castsShadow ?? !isGround;
    const mat = createMaterial({ color, isGround, name });
    materials.push(mat);

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    if (opts.position) mesh.position.set(...opts.position);
    if (opts.rotation) mesh.rotation.set(...opts.rotation);
    root.add(mesh);

    surfaces.push({ mesh, baseColor: color, isGround, castsShadow });
    if (castsShadow) {
      casters.push({
        name,
        mesh,
        blobRadius: opts.blobRadius ?? 1.0,
        baseY: opts.position ? opts.position[1] : 0,
        isDynamic: opts.isDynamic ?? false,
      });
    }
    return mesh;
  };

  // 1. Flat ground plane (y = 0)
  const groundGeo = registerGeo(new THREE.PlaneGeometry(24, 24, 1, 1));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = addMesh('ground-plane', groundGeo, GYM_COLORS.ground, {
    position: [0, 0, 0],
    isGround: true,
    castsShadow: false,
  });

  // 2. Stepped platform on the left (exposes non-planar receiving & self-shadowing)
  const stepWidths = [3.6, 2.7, 1.8];
  stepWidths.forEach((w, idx) => {
    const h = 0.42;
    const geo = registerGeo(new THREE.BoxGeometry(w, h, 3.2));
    addMesh(`stair-step-${idx}`, geo, GYM_COLORS.architecture, {
      position: [-4.4 - idx * 0.45, h * 0.5 + idx * h, -1.2],
      castsShadow: true,
      blobRadius: w * 0.55,
    });
  });

  // Small box resting ON TOP of stairs (exposes Planar Shadow projecting through stairs to y=0!)
  const stairTopGeo = registerGeo(new THREE.BoxGeometry(0.75, 0.75, 0.75));
  const stairTopBox = addMesh('stair-top-cube', stairTopGeo, GYM_COLORS.accent, {
    position: [-5.3, 1.26 + 0.375, -1.2],
    rotation: [0, 0.45, 0],
    castsShadow: true,
    blobRadius: 0.65,
  });

  // 3. Sloped ramp on the right (exposes Blob & Planar Shadow breakdown on inclines)
  const rampShape = new THREE.Shape();
  rampShape.moveTo(0, 0);
  rampShape.lineTo(4.0, 0);
  rampShape.lineTo(4.0, 1.6);
  rampShape.closePath();
  const rampGeo = registerGeo(
    new THREE.ExtrudeGeometry(rampShape, {
      depth: 2.8,
      bevelEnabled: false,
    })
  );
  rampGeo.translate(-2.0, 0, -1.4);
  addMesh('sloped-ramp', rampGeo, GYM_COLORS.ramp, {
    position: [4.2, 0, -0.6],
    castsShadow: true,
    blobRadius: 2.2,
  });

  // Cylinder sitting directly on the slope (shows shadow cast onto ramp vs ground)
  const rampPostGeo = registerGeo(new THREE.CylinderGeometry(0.28, 0.28, 1.6, 20));
  addMesh('ramp-post', rampPostGeo, GYM_COLORS.heroB, {
    position: [3.9, 0.75 + 0.8, -0.6],
    castsShadow: true,
    blobRadius: 0.5,
  });

  // 4. Rear Archway (two columns + lintel -> dramatic ground & self shadow)
  const colGeo = registerGeo(new THREE.BoxGeometry(0.65, 3.2, 0.65));
  addMesh('arch-col-left', colGeo, GYM_COLORS.pillar, {
    position: [-1.45, 1.6, -3.5],
    castsShadow: true,
    blobRadius: 0.65,
  });
  addMesh('arch-col-right', colGeo, GYM_COLORS.pillar, {
    position: [1.45, 1.6, -3.5],
    castsShadow: true,
    blobRadius: 0.65,
  });
  const lintelGeo = registerGeo(new THREE.BoxGeometry(4.1, 0.55, 0.85));
  addMesh('arch-lintel', lintelGeo, GYM_COLORS.pillar, {
    position: [0, 3.475, -3.5],
    castsShadow: true,
    blobRadius: 1.5,
  });

  // 5. Tall Slender Contact-Hardening Pillar (front-left, shows crisp root -> soft tip in PCSS!)
  const obeliskGeo = registerGeo(new THREE.CylinderGeometry(0.16, 0.34, 3.8, 16));
  addMesh('contact-pillar', obeliskGeo, GYM_COLORS.pillar, {
    position: [-1.65, 1.9, 1.4],
    castsShadow: true,
    blobRadius: 0.55,
  });

  // 6. Grounded Curved Hero (TorusKnot on ground -> self-shadowing + bias acne test)
  const knotGeo = registerGeo(new THREE.TorusKnotGeometry(0.58, 0.19, 96, 18));
  const heroKnot = addMesh('hero-torus-knot', knotGeo, GYM_COLORS.heroA, {
    position: [1.65, 1.05, 1.85],
    castsShadow: true,
    blobRadius: 0.95,
    isDynamic: true,
  });

  // 7. Dynamic Floating Sphere (bobbing height -> demonstrates PCSS penumbra scaling & Blob attenuation)
  const sphereGeo = registerGeo(new THREE.SphereGeometry(0.65, 32, 24));
  const floatingSphere = addMesh('floating-sphere', sphereGeo, GYM_COLORS.heroB, {
    position: [0.0, 1.75, 0.4],
    castsShadow: true,
    blobRadius: 0.9,
    isDynamic: true,
  });

  // 8. Orbiting Satellite Cube (dynamic moving shadow crossing flat ground & ramp edge)
  const satGeo = registerGeo(new THREE.BoxGeometry(0.52, 0.52, 0.52));
  const satelliteCube = addMesh('orbiting-cube', satGeo, GYM_COLORS.heroC, {
    position: [0.0, 2.3, 0.4],
    castsShadow: true,
    blobRadius: 0.55,
    isDynamic: true,
  });

  const updateAnimation = (elapsedSeconds: number, animate: boolean) => {
    const t = animate ? elapsedSeconds : 0.85;
    // Floating sphere smoothly bobs between y=0.72 (nearly touching ground!) and y=2.55 (high penumbra!)
    floatingSphere.position.y = 1.62 + Math.sin(t * 1.15) * 0.9;

    // Satellite orbits around the center and dips near the ramp/ground
    const orbitAngle = t * 0.85;
    satelliteCube.position.set(
      Math.cos(orbitAngle) * 2.1,
      1.65 + Math.sin(t * 1.7) * 0.45,
      0.1 + Math.sin(orbitAngle) * 1.65
    );
    satelliteCube.rotation.set(t * 0.7, t * 1.1, t * 0.4);

    // Gentle rotation of hero torus knot
    heroKnot.rotation.y = t * 0.45;
    heroKnot.rotation.x = Math.sin(t * 0.35) * 0.25;

    // Subtle rotation on stair-top cube
    stairTopBox.rotation.y = 0.45 + t * 0.35;

    root.updateMatrixWorld(true);
  };

  // Initialize deterministic pose
  updateAnimation(0.85, false);

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return {
    root,
    groundMesh,
    surfaces,
    casters,
    updateAnimation,
    dispose,
  };
}
