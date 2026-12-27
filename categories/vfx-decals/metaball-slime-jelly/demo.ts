import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import slimeFragSrc from './core/slime-jelly.frag.glsl?raw';

const ID = 'vfx-decals/metaball-slime-jelly';

interface LobeState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  vy: number;
  radius: number;
  squash: number;
  squashVel: number;
  faceX: number;
  faceZ: number;
}

interface DewState {
  baseX: number;
  baseZ: number;
  phase: number;
  pulse: number;
  respawnTimer: number;
}

export function createMetaballSlimeJellyRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    metaballState: 'cycle',
    smoothK: 0.48,
    jellyWobble: 1.0,
    absorption: 1.0,
    bubbles: 1.15,
    ior: 1.38,
  };

  const invProj = new THREE.Matrix4();
  const invView = new THREE.Matrix4();
  const camPos = new THREE.Vector3();
  const sunDir = new THREE.Vector3(-0.62, 0.72, -0.32).normalize();
  const boundsCenter = new THREE.Vector3(0, 0.7, 0);

  const blobUniforms = Array.from({ length: 4 }, () => new THREE.Vector4(0, 0.5, 0, 0.5));
  const deformUniforms = Array.from({ length: 4 }, () => new THREE.Vector4(1, 1, 0, 1));
  const facingUniforms = Array.from({ length: 4 }, () => new THREE.Vector2(0, 1));
  const dewUniforms = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0.4, 0, 1));
  const hoverCursor = new THREE.Vector4(0, 0, 0, 0);

  const mat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: slimeFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uCamPos: { value: camPos },
      uSunDir: { value: sunDir },
      uTime: { value: 0 },
      uSmoothK: { value: 0.48 },
      uAbsorption: { value: 1.0 },
      uBubbles: { value: 1.15 },
      uIor: { value: 1.38 },
      uSodaMode: { value: 0.0 },
      uViewMode: { value: 0 },
      uMaxSteps: { value: 48 },
      uBoundsCenter: { value: boundsCenter },
      uBoundsRadius: { value: 2.6 },
      uBlobs: { value: blobUniforms },
      uDeform: { value: deformUniforms },
      uFacing: { value: facingUniforms },
      uDews: { value: dewUniforms },
      uHoverCursor: { value: hoverCursor },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, mat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // --- Soft-body Metaball Lobe States (1 Hero + 3 Satellites) ---
  const lobes: LobeState[] = [
    { x: -0.10, y: 0.52, z: 0.05, vx: 0, vy: 0, vz: 0, radius: 0.92, squash: 0, squashVel: 0, faceX: 0.10, faceZ: 0.99 },
    { x: 1.05, y: 0.34, z: 0.36, vx: 0, vy: 0, vz: 0, radius: 0.50, squash: 0, squashVel: 0, faceX: -0.25, faceZ: 0.96 },
    { x: -1.02, y: 0.32, z: -0.45, vx: 0, vy: 0, vz: 0, radius: 0.45, squash: 0, squashVel: 0, faceX: 0.30, faceZ: 0.95 },
    { x: 0.24, y: 0.28, z: -0.78, vx: 0, vy: 0, vz: 0, radius: 0.40, squash: 0, squashVel: 0, faceX: -0.10, faceZ: 0.99 },
  ];

  // --- 6 Golden Teardrop Dews (金露) stationed around the circular mossy courtyard ---
  const dews: DewState[] = [
    { baseX: -2.45, baseZ: -1.15, phase: 0.0, pulse: 1.0, respawnTimer: 0 },
    { baseX: -2.85, baseZ: 0.55, phase: 1.1, pulse: 1.0, respawnTimer: 0 },
    { baseX: -1.40, baseZ: 1.75, phase: 2.2, pulse: 1.0, respawnTimer: 0 },
    { baseX: 1.55, baseZ: 1.65, phase: 3.1, pulse: 1.0, respawnTimer: 0 },
    { baseX: 2.75, baseZ: 0.30, phase: 4.3, pulse: 1.0, respawnTimer: 0 },
    { baseX: 2.30, baseZ: -1.35, phase: 5.2, pulse: 1.0, respawnTimer: 0 },
  ];

  // Interactive cursor guidance & spring-damper state
  let targetX = -0.10;
  let targetZ = 0.05;
  let cursorActive = false;
  let cursorFade = 0;
  let simTime = 0;
  let lastElapsed = -1;
  let lastStepsBudget = 48;

  // LMB courtyard interaction strictly via shared surfacePointer (Agent.md compliant!)
  // Clicking near the slime triggers an elastic jelly bounce/squish; dragging slides the slime
  // across the courtyard while satellites stretch glistening Smooth-Min necks to follow!
  const pointer = surfacePointer(
    () => true,
    (ray, first) => {
      const dirY = ray.ray.direction.y;
      if (dirY >= -0.025) return false; // Sky click: never clamp to edges!
      const t = -ray.ray.origin.y / dirY;
      if (t <= 0 || t > 32) return false;
      const hx = ray.ray.origin.x + ray.ray.direction.x * t;
      const hz = ray.ray.origin.z + ray.ray.direction.z * t;
      const rDist = Math.hypot(hx, hz);
      if (rDist > 4.9) return false; // Outside courtyard stone boundary

      const clampR = Math.min(rDist, 3.6);
      const scale = rDist > 1e-4 ? clampR / rDist : 0;
      const gx = hx * scale;
      const gz = hz * scale;

      hoverCursor.set(gx, 0.0, gz, 1.0);
      cursorActive = true;
      cursorFade = 1.0;

      const hero = lobes[0];
      const distHero = Math.hypot(gx - hero.x, gz - hero.z);
      if (first && distHero < 1.25) {
        // Poke / elastic jump-squish impulse!
        hero.vy = 2.65;
        hero.squashVel = -5.4;
        for (let i = 1; i < 4; i++) {
          lobes[i].vy = 1.85 + i * 0.25;
          lobes[i].squashVel = -4.2;
        }
      } else {
        targetX = gx;
        targetZ = gz;
        if (first) {
          hero.squashVel -= 2.4;
        }
      }
      return true;
    },
  );

  function stepPhysics(dt: number, animate: boolean) {
    const state = String(params.metaballState ?? 'cycle');
    const isSoda = state === 'soda' ? 1.0 : 0.0;
    const wobbleAmp = Number(params.jellyWobble ?? 1.0);

    if (animate) {
      simTime += dt;
    }

    if (!pointer.active) {
      cursorActive = false;
      cursorFade = Math.max(0, cursorFade - dt * 1.8);
    }
    hoverCursor.w = cursorFade;

    // Hero slime movement toward LMB target (or gentle center breathing when idle)
    const hero = lobes[0];
    const idleX = cursorActive ? targetX : targetX * 0.992;
    const idleZ = cursorActive ? targetZ : targetZ * 0.992;
    if (!cursorActive) {
      targetX = idleX;
      targetZ = idleZ;
    }

    const stiffness = isSoda > 0.5 ? 11.5 : 15.0;
    const damping = isSoda > 0.5 ? 4.2 : 5.4;
    const fx = (targetX - hero.x) * stiffness - hero.vx * damping;
    const fz = (targetZ - hero.z) * stiffness - hero.vz * damping;
    hero.vx += fx * dt;
    hero.vz += fz * dt;
    hero.x += hero.vx * dt;
    hero.z += hero.vz * dt;

    // Vertical hop gravity + elastic landing squash-and-stretch!
    const baseHeroR = isSoda > 0.5 ? 1.00 : 0.92;
    hero.radius += (baseHeroR - hero.radius) * Math.min(1, dt * 6);
    const heroGroundY = hero.radius * (isSoda > 0.5 ? 0.44 : 0.50);

    hero.vy -= 9.5 * dt;
    hero.y += hero.vy * dt;
    if (hero.y < heroGroundY) {
      if (hero.vy < -0.5) {
        hero.squashVel += hero.vy * 1.45;
      }
      hero.y = heroGroundY;
      hero.vy = 0;
    }

    // Second-order spring-damper jelly squash oscillation
    const speed = Math.hypot(hero.vx, hero.vz);
    const breathTarget = Math.sin(simTime * (isSoda > 0.5 ? 3.2 : 2.3)) * (isSoda > 0.5 ? 0.08 : 0.045) * wobbleAmp
                       - Math.min(speed * 0.06, 0.16);
    const sqK = isSoda > 0.5 ? 28.0 : 40.0;
    const sqD = isSoda > 0.5 ? 3.4 : 4.8;
    hero.squashVel += ((breathTarget - hero.squash) * sqK - hero.squashVel * sqD) * dt;
    hero.squash = THREE.MathUtils.clamp(hero.squash + hero.squashVel * dt, -0.34, 0.38);

    // Smoothly turn hero's glowing eyes toward motion (or friendly camera-facing default)
    if (speed > 0.18) {
      const invS = 1 / speed;
      hero.faceX += (hero.vx * invS - hero.faceX) * Math.min(1, dt * 5);
      hero.faceZ += (hero.vz * invS - hero.faceZ) * Math.min(1, dt * 5);
    } else {
      hero.faceX += (0.06 - hero.faceX) * Math.min(1, dt * 2.2);
      hero.faceZ += (0.99 - hero.faceZ) * Math.min(1, dt * 2.2);
    }
    const fLen = Math.hypot(hero.faceX, hero.faceZ) || 1;
    hero.faceX /= fLen;
    hero.faceZ /= fLen;

    // Satellite metaball lobe choreography for each preset state!
    // In 'cycle' (default), lobe 1 & 2 continuously stretch out and pull back through
    // luscious Smooth-Min liquid bridges; in 'merged'/'soda', they tuck cleanly inside the plump dome!
    const cyclePhase = 0.5 + 0.5 * Math.sin(simTime * 0.72 + 0.55); // Starts near picturesque bridging pose!
    for (let i = 1; i < 4; i++) {
      const sat = lobes[i];
      let orbitR = 0.0;
      let ang = simTime * (0.34 + i * 0.09) + i * 2.15;
      let targetR = i === 1 ? 0.52 : i === 2 ? 0.46 : 0.41;

      if (state === 'merged' || state === 'soda') {
        orbitR = isSoda > 0.5 ? 0.34 : 0.28;
        ang = i * 2.1 + Math.sin(simTime * 0.8 + i) * 0.25;
        targetR = i === 1 ? 0.52 : i === 2 ? 0.46 : 0.40;
      } else if (state === 'split') {
        orbitR = 1.28 + 0.14 * Math.sin(simTime * 1.1 + i * 2.0);
        ang = (i - 1) * 2.094 + 0.45 + Math.sin(simTime * 0.4 + i) * 0.15;
        targetR = i === 1 ? 0.55 : i === 2 ? 0.50 : 0.46;
      } else {
        // 'cycle': 1 satellite actively stretching/bridging right now + 1 coalescing + 1 tucked for multi-eye richness!
        const localCycle = 0.5 + 0.5 * Math.sin(simTime * 0.78 + i * 1.95 + 1.15);
        orbitR = i === 3
          ? 0.28 + 0.22 * cyclePhase
          : 0.48 + 0.88 * Math.pow(localCycle, 0.82);
      }

      const tx = hero.x + Math.cos(ang) * orbitR;
      const tz = hero.z + Math.sin(ang) * orbitR;
      const sStiff = 8.5 + i * 1.4;
      const sDamp = 4.0 + i * 0.4;
      sat.vx += ((tx - sat.x) * sStiff - sat.vx * sDamp) * dt;
      sat.vz += ((tz - sat.z) * sStiff - sat.vz * sDamp) * dt;
      sat.x += sat.vx * dt;
      sat.z += sat.vz * dt;
      sat.radius += (targetR - sat.radius) * Math.min(1, dt * 5);

      const satGroundY = sat.radius * (state === 'merged' || state === 'soda' ? 0.46 : 0.52);
      sat.vy -= 9.5 * dt;
      sat.y += sat.vy * dt;
      if (sat.y < satGroundY) {
        if (sat.vy < -0.4) sat.squashVel += sat.vy * 1.3;
        sat.y = satGroundY;
        sat.vy = 0;
      }

      const sBreath = Math.sin(simTime * 2.7 + i * 1.6) * 0.055 * wobbleAmp;
      sat.squashVel += ((sBreath - sat.squash) * 34.0 - sat.squashVel * 4.4) * dt;
      sat.squash = THREE.MathUtils.clamp(sat.squash + sat.squashVel * dt, -0.32, 0.35);

      // Eyes look slightly outward/forward
      const sSpd = Math.hypot(sat.vx, sat.vz);
      if (sSpd > 0.15) {
        sat.faceX += (sat.vx / sSpd - sat.faceX) * Math.min(1, dt * 4);
        sat.faceZ += (sat.vz / sSpd - sat.faceZ) * Math.min(1, dt * 4);
      } else {
        sat.faceX += (Math.cos(ang) * 0.35 - sat.faceX) * Math.min(1, dt * 2);
        sat.faceZ += (0.94 - sat.faceZ) * Math.min(1, dt * 2);
      }
      const sf = Math.hypot(sat.faceX, sat.faceZ) || 1;
      sat.faceX /= sf;
      sat.faceZ /= sf;
    }

    // Update Golden Dews (hover bobbing + collect burst when slime touches one!)
    for (let i = 0; i < dews.length; i++) {
      const dew = dews[i];
      const bobY = 0.42 + Math.sin(simTime * 2.1 + dew.phase) * 0.07;
      if (dew.respawnTimer > 0) {
        dew.respawnTimer = Math.max(0, dew.respawnTimer - dt);
        dew.pulse = Math.max(0, dew.pulse - dt * 3.5);
      } else {
        dew.pulse = Math.min(1.0, dew.pulse + dt * 2.2);
        const dHero = Math.hypot(hero.x - dew.baseX, hero.z - dew.baseZ);
        if (dHero < hero.radius + 0.36) {
          // Collected golden dew! Slime bounces happily & expands slightly!
          dew.respawnTimer = 4.0;
          hero.squashVel -= 4.2;
          hero.vy = Math.max(hero.vy, 1.8);
        }
      }
      dewUniforms[i].set(dew.baseX, bobY, dew.baseZ, dew.pulse);
    }

    // Pack lobe uniforms + compute tight bounding sphere for zero-step early-out!
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < 4; i++) {
      const l = lobes[i];
      cx += l.x;
      cy += l.y;
      cz += l.z;
      blobUniforms[i].set(l.x, l.y, l.z, l.radius);
      const yScale = Math.max(0.62, (isSoda > 0.5 ? 0.88 : 1.0) * (1.0 + l.squash));
      const xzScale = 1.0 / Math.sqrt(yScale); // Strict volume preservation!
      deformUniforms[i].set(xzScale, yScale, i * 1.73, wobbleAmp);
      facingUniforms[i].set(l.faceX, l.faceZ);
    }
    cx *= 0.25;
    cy = cy * 0.25 + 0.28;
    cz *= 0.25;
    boundsCenter.set(cx, cy, cz);

    let maxR = 0.8;
    for (let i = 0; i < 4; i++) {
      const l = lobes[i];
      const d = Math.hypot(l.x - cx, l.y - cy, l.z - cz) + l.radius * 1.38;
      if (d > maxR) maxR = d;
    }
    // Include escaping effervescent fizz bubbles above hero crown
    const crownDist = Math.hypot(hero.x - cx, hero.y + hero.radius * 1.95 - cy, hero.z - cz) + 0.35;
    mat.uniforms.uBoundsRadius.value = Math.max(maxR, crownDist);
  }

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '物理与性能诊断 / View',
          type: 'select',
          options: [
            { label: '完整萤庭柔体果冻史莱姆 / Full Metaball Jelly', value: '0' },
            { label: '分屏：折射气泡吸收 vs 不透明凝胶 / Volumetric vs Flat', value: '1' },
            { label: 'Smooth-Min 厚度与融合颈热图 / Thickness & Bridge', value: '2' },
            { label: '内部折射、萤眼与气泡剖视 / Internal Optics Cutaway', value: '3' },
            { label: '球面追踪步数与包围盒早退热图 / Raymarch Steps', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'metaballState',
          label: '露团形态与融合模式 / Metaball State',
          type: 'select',
          options: [
            { label: '动态分裂融合演示（推荐） / Live Split & Merge', value: 'cycle' },
            { label: '聚拢单团露团 / Coalesced Hero Dome', value: 'merged' },
            { label: '分散三团（左键拖动合并） / Split Trio', value: 'split' },
            { label: '汽水软弹气泡模式（#20 汽水） / Fizzy Soda Soft Mode', value: 'soda' },
          ],
          defaultValue: 'cycle',
        },
        { key: 'smoothK', label: 'Smooth-Min 融合圆角 / Smooth Blend k', type: 'number', min: 0.12, max: 0.90, step: 0.02, defaultValue: 0.48 },
        { key: 'jellyWobble', label: '果冻弹性晃动振幅 / Jelly Elasticity', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 1.0 },
        { key: 'absorption', label: '翡翠 Beer-Lambert 吸收 / Gel Absorption', type: 'number', min: 0.25, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'bubbles', label: '内部悬浮气泡与汽水咕噜 / Bubbles', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 1.15 },
        { key: 'ior', label: '果冻折射率 / Gel IOR', type: 'number', min: 1.05, max: 1.60, step: 0.01, defaultValue: 1.38 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'metaballState') {
        // Give a joyful tactile squish pulse when switching state!
        lobes[0].squashVel -= 3.2;
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = lastElapsed < 0 ? 1 / 60 : Math.min(0.05, Math.max(0.001, elapsedSeconds - lastElapsed));
      lastElapsed = elapsedSeconds;

      stepPhysics(dt, constraints.animate);

      // Sun direction synced to global light controls (offset so default matches sunlit upper-left courtyard!)
      const az = THREE.MathUtils.degToRad(constraints.lightAzimuthDeg - 155);
      const el = THREE.MathUtils.degToRad(Math.max(18, constraints.lightElevationDeg));
      sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();

      lastStepsBudget = { low: 34, medium: 42, high: 52 }[constraints.qualityTier];

      mat.uniforms.uTime.value = simTime;
      mat.uniforms.uSmoothK.value = Number(params.smoothK ?? 0.48);
      mat.uniforms.uAbsorption.value = Number(params.absorption ?? 1.0);
      mat.uniforms.uBubbles.value = Number(params.bubbles ?? 1.15);
      mat.uniforms.uIor.value = Number(params.ior ?? 1.38);
      mat.uniforms.uSodaMode.value = String(params.metaballState ?? 'cycle') === 'soda' ? 1.0 : 0.0;
      mat.uniforms.uViewMode.value = Number(params.view ?? 0);
      mat.uniforms.uMaxSteps.value = lastStepsBudget;
    },

    prepareFrame() {},

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      pointer.bind(renderer.domElement, camera, vp);

      camera.updateMatrixWorld();
      camPos.copy(camera.position);
      invProj.copy(camera.projectionMatrixInverse);
      invView.copy(camera.matrixWorld);

      renderer.render(quadScene, orthoCam);
    },

    getStats(): RuntimeStats {
      return {
        ...stats(1, 1, 2, 0, 0),
        note: `零离屏 RT 单 Pass 包围球早退 3D Smooth-Min（≤${lastStepsBudget} 步）+ 双界面 Snell 折射 + Beer-Lambert 翡翠吸收 + 内部 3D 气泡与萤眼`,
      };
    },

    dispose() {
      pointer.dispose();
      quadGeo.dispose();
      mat.dispose();
    },
  };
}
