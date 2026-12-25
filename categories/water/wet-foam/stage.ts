import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { WORLD_SIZE, buildParticleUvGeometry } from './solver';
import waterVert from './core/water.vert.glsl?raw';
import waterFrag from './core/water.frag.glsl?raw';
import particlesRenderVert from './core/particles-render.vert.glsl?raw';
import particlesRenderFrag from './core/particles-render.frag.glsl?raw';

export const BASIN_CENTER = new THREE.Vector3(0.0, 0.0, -0.5);

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(110, 28, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 horizon = vec3(0.58, 0.68, 0.77);
        vec3 zenith  = vec3(0.20, 0.36, 0.56);
        vec3 col = mix(horizon, zenith, pow(h, 0.55));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'SkyDome';
  return mesh;
}

/** Build the orange-white stirring buoy sphere (matches Video 2 OrbitFoam visual). */
function createBuoyGroup(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'StirringBuoy';
  const bodyGeo = new THREE.SphereGeometry(0.68, 28, 20);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xf48b42,
    roughness: 0.36,
    metalness: 0.06,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.08;

  const bandGeo = new THREE.TorusGeometry(0.67, 0.045, 10, 32);
  bandGeo.rotateX(Math.PI * 0.5);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xf5f2ea, roughness: 0.3 });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = 0.16;

  const capGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.16, 16);
  const cap = new THREE.Mesh(capGeo, bandMat);
  cap.position.y = 0.74;

  group.add(body, band, cap);
  return group;
}

/** Build a sleek white speedboat hull (matches Video 1 泡沫1.0 Boat Fluid Foam visual). */
function createBoatGroup(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'SpeedBoat';

  // Sculpted tapered hull along +Z (forward)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 1.55);
  hullShape.quadraticCurveTo(0.54, 0.72, 0.52, -1.45);
  hullShape.lineTo(-0.52, -1.45);
  hullShape.quadraticCurveTo(-0.54, 0.72, 0, 1.55);

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.38,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  hullGeo.rotateX(Math.PI * 0.5);
  hullGeo.translate(0, 0.28, 0);

  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.28, metalness: 0.08 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x16384c, roughness: 0.35, metalness: 0.15 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1622, roughness: 0.12, metalness: 0.65 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xc29e74, roughness: 0.72, metalness: 0.02 });

  const hull = new THREE.Mesh(hullGeo, whiteMat);

  const cabinGeo = new THREE.BoxGeometry(0.68, 0.28, 1.15);
  const cabin = new THREE.Mesh(cabinGeo, whiteMat);
  cabin.position.set(0, 0.42, 0.08);

  const glassGeo = new THREE.BoxGeometry(0.62, 0.18, 0.55);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.position.set(0, 0.48, 0.42);
  glass.rotation.x = -0.32;

  const deckGeo = new THREE.BoxGeometry(0.74, 0.06, 0.72);
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.set(0, 0.32, -0.96);

  const trimGeo = new THREE.BoxGeometry(0.96, 0.06, 0.12);
  const trim = new THREE.Mesh(trimGeo, stripeMat);
  trim.position.set(0, 0.25, -1.42);

  group.add(hull, cabin, glass, deck, trim);
  return group;
}

export function makeWetFoamStage(partGrid: number) {
  const scene = new THREE.Scene();

  const sky = createSkyDome();
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xcde2f7, 0x123847, 1.05);
  const sun = new THREE.DirectionalLight(0xfff5e4, 2.2);
  sun.position.set(16, 26, 12);
  scene.add(hemi, sun);

  // Outer deep ocean skirt around the 22m simulation basin so edges blend seamlessly into the horizon
  const skirtGeo = new THREE.RingGeometry(WORLD_SIZE * 0.5 * Math.SQRT2 * 0.99, 105, 4);
  skirtGeo.rotateX(-Math.PI * 0.5);
  skirtGeo.rotateY(Math.PI * 0.25);
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0x093545, roughness: 0.55, metalness: 0.12 });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.name = 'OuterOcean';
  skirtMesh.position.set(BASIN_CENTER.x, -0.06, BASIN_CENTER.z);
  scene.add(skirtMesh);

  // Main simulated ocean surface with EXACT (x, z) -> (u, v) mapping matching fluid.frag.glsl!
  const waterGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 128, 128);
  waterGeo.rotateX(-Math.PI * 0.5);
  const posAttr = waterGeo.attributes.position as THREE.BufferAttribute;
  const uvAttr = waterGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    uvAttr.setXY(i, posAttr.getX(i) / WORLD_SIZE + 0.5, posAttr.getZ(i) / WORLD_SIZE + 0.5);
  }
  uvAttr.needsUpdate = true;

  const waterMat = createRawGLSL3Material({
    name: 'WetFoamOceanSurface',
    vertexShader: waterVert,
    fragmentShader: waterFrag,
    uniforms: {
      uFoam: { value: null },
      uSurfVel: { value: null },
      uEnergy: { value: null },
      uPartDens: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 256, 1 / 256) },
      uWorldSize: { value: WORLD_SIZE },
      uCamPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3(0.4, 0.75, 0.4).normalize() },
      uTime: { value: 0 },
      uView: { value: 0 },
    },
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'OceanBasin';
  waterMesh.position.copy(BASIN_CENTER);
  scene.add(waterMesh);

  // 65,536 GPU particles rendered on top of the ocean surface
  let partGeo = buildParticleUvGeometry(partGrid);
  const partMat = createRawGLSL3Material({
    name: 'WetFoamParticles',
    vertexShader: particlesRenderVert,
    fragmentShader: particlesRenderFrag,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uPartPos: { value: null },
      uPartVel: { value: null },
      uFoam: { value: null },
      uPartDens: { value: null },
      uWorldSize: { value: WORLD_SIZE },
      uTime: { value: 0 },
      uPixelScale: { value: 520.0 },
      uView: { value: 0 },
    },
  });
  const partPoints = new THREE.Points(partGeo, partMat);
  partPoints.name = 'WetFoamParticles';
  partPoints.position.copy(BASIN_CENTER);
  partPoints.frustumCulled = false;
  partPoints.renderOrder = 6;
  scene.add(partPoints);

  const buoy = createBuoyGroup();
  const boat = createBoatGroup();
  boat.visible = false;
  scene.add(buoy, boat);

  function rebuildParticleGeometry(nextPartGrid: number) {
    partGeo.dispose();
    partGeo = buildParticleUvGeometry(nextPartGrid);
    partPoints.geometry = partGeo;
  }

  return {
    scene,
    sky,
    sun,
    skirtMesh,
    waterMesh,
    waterMat,
    partPoints,
    partMat,
    buoy,
    boat,
    rebuildParticleGeometry,
    setWireframe(wire: boolean) {
      waterMat.wireframe = wire;
      buoy.traverse((o) => {
        if (o instanceof THREE.Mesh && 'wireframe' in o.material) {
          (o.material as THREE.MeshStandardMaterial).wireframe = wire;
        }
      });
      boat.traverse((o) => {
        if (o instanceof THREE.Mesh && 'wireframe' in o.material) {
          (o.material as THREE.MeshStandardMaterial).wireframe = wire;
        }
      });
    },
    dispose() {
      const mats = new Set<THREE.Material>();
      const geos = new Set<THREE.BufferGeometry>();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          geos.add(o.geometry);
          if (Array.isArray(o.material)) o.material.forEach((m) => mats.add(m));
          else mats.add(o.material);
        }
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
