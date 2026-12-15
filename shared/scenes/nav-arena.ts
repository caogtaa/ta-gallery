import * as THREE from 'three';
import type { GlobalConstraints, NavScenarioId } from '../types/technique';
import {
  getDynamicObstacleRect,
  NAV_AGENT_RADIUS,
  NAV_ARENA_HALF,
  NAV_ARENA_SIZE,
  NAV_COST_ZONES,
  NAV_STATIC_OBSTACLES,
} from './nav-arena-data';

export interface NavArenaSceneRig {
  auxiliary: THREE.Object3D[];
  scene: THREE.Scene;
  root: THREE.Group;
  keyLight: THREE.DirectionalLight;
  dynamicGateMesh: THREE.Mesh;
  goalBeaconA: THREE.Group;
  goalBeaconB: THREE.Group;
  agentBodies: THREE.InstancedMesh;
  agentArrows: THREE.InstancedMesh;
  maxAgents: number;
  wireframeTargets: THREE.Material[];
  syncLighting: (constraints: GlobalConstraints) => void;
  syncDynamicGate: (elapsed: number, enabled: boolean) => void;
  syncGoalBeacons: (scenario: NavScenarioId, swarmGoalX: number, swarmGoalZ: number, elapsed: number) => void;
  syncAgents: (
    count: number,
    posX: Float32Array,
    posZ: Float32Array,
    velX: Float32Array,
    velZ: Float32Array,
    team: Uint8Array,
    highlightIdx?: number
  ) => void;
  dispose: () => void;
}

function createTacticalFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#141a26';
  ctx.fillRect(0, 0, 512, 512);

  // Fine sub-grid (every 0.625m -> 8 cells per tile)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(512, i + 0.5);
    ctx.stroke();
  }

  // Major 5m tactical grid border
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 510, 510);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGoalBeacon(colorHex: number): THREE.Group {
  const group = new THREE.Group();
  const ringGeo = new THREE.RingGeometry(1.05, 1.38, 32);
  ringGeo.rotateX(-Math.PI * 0.5);
  const ringMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  group.add(ring);

  const pillarGeo = new THREE.CylinderGeometry(0.14, 0.24, 1.6, 12);
  const pillarMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.75,
    roughness: 0.3,
    metalness: 0.2,
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.position.y = 0.8;
  group.add(pillar);
  return group;
}

/**
 * Shared 3D Tactical Navigation & Crowd Arena (0 KB binary assets, GPU-Instanced agents).
 * Minimal GPU overhead (<8 Draw Calls) ensures CPU simulation benchmarking stays isolated and 60 FPS locked.
 */
export function createNavArenaScene(maxAgents = 512): NavArenaSceneRig {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c111b');

  const root = new THREE.Group();
  scene.add(root);

  const disposables: Array<{ dispose: () => void }> = [];
  const wireframeTargets: THREE.Material[] = [];

  // Lighting
  const hemi = new THREE.HemisphereLight('#c8e4ff', '#1b2436', 0.95);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fff6e5', 1.65);
  keyLight.position.set(16, 34, 22);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#38bdf8', 0.45);
  rimLight.position.set(-22, 16, -18);
  scene.add(rimLight);

  // Tactical Floor
  const floorTex = createTacticalFloorTexture();
  disposables.push(floorTex);
  const floorGeo = new THREE.PlaneGeometry(NAV_ARENA_SIZE, NAV_ARENA_SIZE);
  floorGeo.rotateX(-Math.PI * 0.5);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.86,
    metalness: 0.12,
  });
  disposables.push(floorGeo, floorMat);
  wireframeTargets.push(floorMat);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  root.add(floorMesh);

  // Arena Perimeter Curb Walls
  const wallMat = new THREE.MeshStandardMaterial({
    color: '#283449',
    roughness: 0.62,
    metalness: 0.24,
  });
  const wallCapMat = new THREE.MeshStandardMaterial({
    color: '#3f5373',
    roughness: 0.45,
    metalness: 0.35,
  });
  disposables.push(wallMat, wallCapMat);
  wireframeTargets.push(wallMat);

  const borderThick = 0.6;
  const borderHeight = 1.1;
  const borders: Array<[number, number, number, number]> = [
    [0, -NAV_ARENA_HALF - borderThick * 0.5, NAV_ARENA_SIZE + borderThick * 2, borderThick],
    [0, NAV_ARENA_HALF + borderThick * 0.5, NAV_ARENA_SIZE + borderThick * 2, borderThick],
    [-NAV_ARENA_HALF - borderThick * 0.5, 0, borderThick, NAV_ARENA_SIZE],
    [NAV_ARENA_HALF + borderThick * 0.5, 0, borderThick, NAV_ARENA_SIZE],
  ];
  for (const [cx, cz, sx, sz] of borders) {
    const g = new THREE.BoxGeometry(sx, borderHeight, sz);
    disposables.push(g);
    const m = new THREE.Mesh(g, wallMat);
    m.position.set(cx, borderHeight * 0.5, cz);
    root.add(m);
  }

  // Static Courtyard Obstacles (with crisp architectural top trim)
  for (const obs of NAV_STATIC_OBSTACLES) {
    const sx = obs.maxX - obs.minX;
    const sz = obs.maxZ - obs.minZ;
    const cx = 0.5 * (obs.minX + obs.maxX);
    const cz = 0.5 * (obs.minZ + obs.maxZ);

    const bodyGeo = new THREE.BoxGeometry(sx, obs.height, sz);
    const capGeo = new THREE.BoxGeometry(sx + 0.16, 0.18, sz + 0.16);
    disposables.push(bodyGeo, capGeo);

    const body = new THREE.Mesh(bodyGeo, wallMat);
    body.position.set(cx, obs.height * 0.5, cz);
    root.add(body);

    const cap = new THREE.Mesh(capGeo, wallCapMat);
    cap.position.set(cx, obs.height + 0.09, cz);
    root.add(cap);
  }

  // Terrain Cost Zone (South Mud / Swamp Patch — 4x traversal penalty)
  const mudMat = new THREE.MeshStandardMaterial({
    color: '#5b4324',
    emissive: '#3b240b',
    emissiveIntensity: 0.45,
    roughness: 0.92,
    metalness: 0.05,
    transparent: true,
    opacity: 0.85,
  });
  disposables.push(mudMat);
  for (const z of NAV_COST_ZONES) {
    const sx = z.maxX - z.minX;
    const sz = z.maxZ - z.minZ;
    const mudGeo = new THREE.PlaneGeometry(sx, sz);
    mudGeo.rotateX(-Math.PI * 0.5);
    disposables.push(mudGeo);
    const mudMesh = new THREE.Mesh(mudGeo, mudMat);
    mudMesh.position.set(0.5 * (z.minX + z.maxX), 0.025, 0.5 * (z.minZ + z.maxZ));
    root.add(mudMesh);
  }

  // Dynamic Oscillating Gate Obstacle
  const gateGeo = new THREE.BoxGeometry(2.3, 1.9, 2.3);
  const gateMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#991b1b',
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.4,
  });
  disposables.push(gateGeo, gateMat);
  wireframeTargets.push(gateMat);
  const dynamicGateMesh = new THREE.Mesh(gateGeo, gateMat);
  dynamicGateMesh.visible = false;
  root.add(dynamicGateMesh);

  // Target Goal Beacons
  const goalBeaconA = createGoalBeacon(0x22d3ee);
  const goalBeaconB = createGoalBeacon(0xf59e0b);
  goalBeaconA.position.set(16.0, 0, 0);
  goalBeaconB.position.set(-16.0, 0, 0);
  root.add(goalBeaconA);
  root.add(goalBeaconB);

  // GPU-Instanced Stylized Crowd Agents (Body Capsule + Heading Cone Arrow = only 2 Draw Calls for 500+ agents!)
  const bodyGeo = new THREE.CylinderGeometry(NAV_AGENT_RADIUS * 0.82, NAV_AGENT_RADIUS * 0.92, 1.15, 10);
  bodyGeo.translate(0, 0.58, 0);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.38,
    metalness: 0.15,
  });
  disposables.push(bodyGeo, bodyMat);
  wireframeTargets.push(bodyMat);

  const agentBodies = new THREE.InstancedMesh(bodyGeo, bodyMat, maxAgents);
  agentBodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  agentBodies.frustumCulled = false;
  root.add(agentBodies);

  // Heading chevron cone mounted on top of each capsule pointing along +Z local (rotated by atan2(vx, vz))
  const arrowGeo = new THREE.ConeGeometry(NAV_AGENT_RADIUS * 0.58, 0.72, 4);
  arrowGeo.rotateX(Math.PI * 0.5);
  arrowGeo.translate(0, 1.24, 0.22);
  const arrowMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#334155',
    emissiveIntensity: 0.45,
    roughness: 0.25,
    metalness: 0.1,
  });
  disposables.push(arrowGeo, arrowMat);

  const agentArrows = new THREE.InstancedMesh(arrowGeo, arrowMat, maxAgents);
  agentArrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  agentArrows.frustumCulled = false;
  root.add(agentArrows);

  // Reusable scratch objects (zero per-frame allocations!)
  const dummy = new THREE.Object3D();
  const cyanBody = new THREE.Color('#22d3ee');
  const amberBody = new THREE.Color('#f59e0b');
  const heroBody = new THREE.Color('#4ade80');
  const cyanTip = new THREE.Color('#cffafe');
  const amberTip = new THREE.Color('#fef3c7');
  const heroTip = new THREE.Color('#bbf7d0');

  const syncLighting = (constraints: GlobalConstraints) => {
    const az = THREE.MathUtils.degToRad(constraints.lightAzimuthDeg);
    const el = THREE.MathUtils.degToRad(constraints.lightElevationDeg);
    const r = 42;
    keyLight.position.set(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r);
    for (const mat of wireframeTargets) {
      if ('wireframe' in mat) {
        (mat as THREE.MeshStandardMaterial).wireframe = constraints.showWireframe;
      }
    }
  };

  const syncDynamicGate = (elapsed: number, enabled: boolean) => {
    dynamicGateMesh.visible = enabled;
    if (enabled) {
      const r = getDynamicObstacleRect(elapsed);
      dynamicGateMesh.position.set(0.5 * (r.minX + r.maxX), r.height * 0.5, 0.5 * (r.minZ + r.maxZ));
    }
  };

  const syncGoalBeacons = (scenario: NavScenarioId, swarmGoalX: number, swarmGoalZ: number, elapsed: number) => {
    const pulse = 1.0 + Math.sin(elapsed * 4.0) * 0.1;
    if (scenario === 'chokepoint-clash') {
      goalBeaconA.visible = true;
      goalBeaconB.visible = true;
      goalBeaconA.position.set(16.2, 0, 0);
      goalBeaconB.position.set(-16.2, 0, 0);
      goalBeaconA.scale.set(pulse, 1, pulse);
      goalBeaconB.scale.set(pulse, 1, pulse);
    } else if (scenario === 'swarm-goal') {
      goalBeaconA.visible = true;
      goalBeaconB.visible = false;
      goalBeaconA.position.set(swarmGoalX, 0, swarmGoalZ);
      goalBeaconA.scale.set(pulse * 1.25, 1, pulse * 1.25);
    } else {
      goalBeaconA.visible = false;
      goalBeaconB.visible = false;
    }
  };

  const syncAgents = (
    count: number,
    posX: Float32Array,
    posZ: Float32Array,
    velX: Float32Array,
    velZ: Float32Array,
    team: Uint8Array,
    highlightIdx = -1
  ) => {
    const active = Math.min(count, maxAgents);
    agentBodies.count = active;
    agentArrows.count = active;

    for (let i = 0; i < active; i++) {
      const vx = velX[i];
      const vz = velZ[i];
      const speedSq = vx * vx + vz * vz;
      const yaw = speedSq > 1e-4 ? Math.atan2(vx, vz) : 0;
      const isHero = i === highlightIdx;
      const scale = isHero ? 1.28 : 1.0;

      dummy.position.set(posX[i], 0, posZ[i]);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();

      agentBodies.setMatrixAt(i, dummy.matrix);
      agentArrows.setMatrixAt(i, dummy.matrix);

      if (isHero) {
        agentBodies.setColorAt(i, heroBody);
        agentArrows.setColorAt(i, heroTip);
      } else if (team[i] === 0) {
        agentBodies.setColorAt(i, cyanBody);
        agentArrows.setColorAt(i, cyanTip);
      } else {
        agentBodies.setColorAt(i, amberBody);
        agentArrows.setColorAt(i, amberTip);
      }
    }

    agentBodies.instanceMatrix.needsUpdate = true;
    agentArrows.instanceMatrix.needsUpdate = true;
    if (agentBodies.instanceColor) agentBodies.instanceColor.needsUpdate = true;
    if (agentArrows.instanceColor) agentArrows.instanceColor.needsUpdate = true;
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
    goalBeaconA.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    goalBeaconB.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
  };

  return {
    scene,
    root,
    auxiliary: root.children.filter(o => o!==agentArrows && o!==agentBodies),
    keyLight,
    dynamicGateMesh,
    goalBeaconA,
    goalBeaconB,
    agentBodies,
    agentArrows,
    maxAgents,
    wireframeTargets,
    syncLighting,
    syncDynamicGate,
    syncGoalBeacons,
    syncAgents,
    dispose,
  };
}
