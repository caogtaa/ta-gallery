import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import quadVert from './core/quad.vert.glsl?raw';
import fluidFrag from './core/fluid.frag.glsl?raw';
import particlesSimFrag from './core/particles-sim.frag.glsl?raw';
import particlesSplatVert from './core/particles-splat.vert.glsl?raw';
import particlesSplatFrag from './core/particles-splat.frag.glsl?raw';

export const WORLD_SIZE = 22.0;
export const STEP_DT = 1 / 60;

export interface WetFoamStepInput {
  time: number;
  sourcePos: THREE.Vector2;
  sourceVel: THREE.Vector2;
  sourceDir: THREE.Vector2;
  sourceRadius: number;
  scenario: number;
  resetSheet: boolean;
  upwelling: number;
  multiScale: boolean;
  cohesion: number;
  pressure: number;
  foamLife: number;
  bubblesOn: boolean;
}

function makePingPong(
  size: number,
  linear: boolean,
  type: THREE.TextureDataType,
  name: string,
): [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] {
  const filter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  const make = (suffix: string) => {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false,
      type,
      format: THREE.RGBAFormat,
      minFilter: filter,
      magFilter: filter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
    rt.texture.name = name + suffix;
    return rt;
  };
  return [make('A'), make('B')];
}

function makeParticleMRT(size: number, type: THREE.TextureDataType, name: string): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    count: 2,
    depthBuffer: false,
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  rt.textures[0].name = name + 'Pos';
  rt.textures[1].name = name + 'Vel';
  return rt;
}

export function buildParticleUvGeometry(partGrid: number): THREE.BufferGeometry {
  const count = partGrid * partGrid;
  const uvs = new Float32Array(count * 2);
  let k = 0;
  for (let y = 0; y < partGrid; y++) {
    const v = (y + 0.5) / partGrid;
    for (let x = 0; x < partGrid; x++) {
      uvs[k++] = (x + 0.5) / partGrid;
      uvs[k++] = v;
    }
  }
  const geo = new THREE.BufferGeometry();
  // Keep dummy 3D position for Three.js draw count + real aParticleUv attribute for texel lookup
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aParticleUv', new THREE.BufferAttribute(uvs, 2));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), WORLD_SIZE);
  return geo;
}

export function makeWetFoamSolver(
  renderer: THREE.WebGLRenderer,
  gridSize: number,
  partGrid: number,
  jacobiIterations: number,
) {
  const hasFloat = renderer.extensions.has('EXT_color_buffer_float');
  const gridType = THREE.HalfFloatType;
  const partType = hasFloat ? THREE.FloatType : THREE.HalfFloatType;

  // Eulerian 2D NS + 3-Band Energy + Continuous Upwelling Potential + Compressible Foam RTs
  let [velA, velB] = makePingPong(gridSize, true, gridType, 'Vel');
  const divCurl = new THREE.WebGLRenderTarget(gridSize, gridSize, {
    depthBuffer: false,
    type: gridType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  divCurl.texture.name = 'DivCurl';
  let [pressA, pressB] = makePingPong(gridSize, false, gridType, 'Pressure');
  let [energyA, energyB] = makePingPong(gridSize, true, gridType, 'Energy3Band');
  let [phiA, phiB] = makePingPong(gridSize, true, gridType, 'Phi3Band');
  const surfVel = new THREE.WebGLRenderTarget(gridSize, gridSize, {
    depthBuffer: false,
    type: gridType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  surfVel.texture.name = 'SurfaceVel';
  let [foamA, foamB] = makePingPong(gridSize, true, gridType, 'RTFoam');

  // Lagrangian Particle MRT + Weta SPH Packing Density & Cohesion Blur RTs
  let partA = makeParticleMRT(partGrid, partType, 'ParticlesA');
  let partB = makeParticleMRT(partGrid, partType, 'ParticlesB');
  const densSize = Math.min(256, gridSize);
  const partDens = new THREE.WebGLRenderTarget(densSize, densSize, {
    depthBuffer: false,
    type: gridType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  partDens.texture.name = 'ParticleDensity';
  const blurSize = Math.max(96, Math.floor(densSize / 2));
  const blurTemp = new THREE.WebGLRenderTarget(blurSize, blurSize, {
    depthBuffer: false,
    type: gridType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  blurTemp.texture.name = 'CohesionBlurTemp';
  const partBlur = new THREE.WebGLRenderTarget(blurSize, blurSize, {
    depthBuffer: false,
    type: gridType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  partBlur.texture.name = 'CohesionBlur';

  const fluidUniforms = {
    uVel: { value: velA.texture },
    uDivCurl: { value: divCurl.texture },
    uPressure: { value: pressA.texture },
    uEnergy: { value: energyA.texture },
    uPhi: { value: phiA.texture },
    uSurfVel: { value: surfVel.texture },
    uFoam: { value: foamA.texture },
    uDens: { value: partDens.texture },
    uTexel: { value: new THREE.Vector2(1 / gridSize, 1 / gridSize) },
    uWorldSize: { value: WORLD_SIZE },
    uDt: { value: STEP_DT },
    uTime: { value: 0 },
    uSourcePos: { value: new THREE.Vector2() },
    uSourceVel: { value: new THREE.Vector2() },
    uSourceDir: { value: new THREE.Vector2(1, 0) },
    uSourceRadius: { value: 0.72 },
    uScenario: { value: 0 },
    uResetSheet: { value: 0 },
    uUpwelling: { value: 1.55 },
    uMultiScale: { value: 1 },
    uFoamLife: { value: 6.5 },
    uBubblesOn: { value: 1 },
    uBlurDir: { value: new THREE.Vector2(1 / blurSize, 0) },
  };

  function makeFluidPass(define: string) {
    return createRawGLSL3Material({
      name: 'Fluid_' + define,
      vertexShader: quadVert,
      fragmentShader: fluidFrag,
      defines: { [define]: 1 },
      uniforms: fluidUniforms,
      depthTest: false,
      depthWrite: false,
    });
  }

  const advectVelMat = makeFluidPass('ADVECT_VEL');
  const divCurlMat = makeFluidPass('DIV_CURL');
  const jacobiMat = makeFluidPass('JACOBI');
  const projectMat = makeFluidPass('PROJECT');
  const advectEnergyMat = makeFluidPass('ADVECT_ENERGY');
  const evolvePhiMat = makeFluidPass('EVOLVE_PHI');
  const surfVelMat = makeFluidPass('SURFACE_VEL');
  const advectFoamMat = makeFluidPass('ADVECT_FOAM');
  const blurDensMat = makeFluidPass('BLUR_DENSITY');

  const partSimUniforms = {
    uPartPos: { value: partA.textures[0] },
    uPartVel: { value: partA.textures[1] },
    uVel: { value: velA.texture },
    uSurfVel: { value: surfVel.texture },
    uPartDens: { value: partDens.texture },
    uPartBlur: { value: partBlur.texture },
    uDensTexel: { value: new THREE.Vector2(1 / densSize, 1 / densSize) },
    uWorldSize: { value: WORLD_SIZE },
    uDt: { value: STEP_DT },
    uTime: { value: 0 },
    uSourcePos: fluidUniforms.uSourcePos,
    uSourceVel: fluidUniforms.uSourceVel,
    uSourceDir: fluidUniforms.uSourceDir,
    uSourceRadius: fluidUniforms.uSourceRadius,
    uScenario: fluidUniforms.uScenario,
    uResetSheet: fluidUniforms.uResetSheet,
    uCohesion: { value: 0.75 },
    uPressure: { value: 1.2 },
    uFoamLife: fluidUniforms.uFoamLife,
    uBubblesOn: fluidUniforms.uBubblesOn,
  };
  const partSimMat = createRawGLSL3Material({
    name: 'ParticlesSimMRT',
    vertexShader: quadVert,
    fragmentShader: particlesSimFrag,
    uniforms: partSimUniforms,
    depthTest: false,
    depthWrite: false,
  });

  const splatGeo = buildParticleUvGeometry(partGrid);
  const splatUniforms = {
    uPartPos: { value: partA.textures[0] },
    uPartVel: { value: partA.textures[1] },
    uWorldSize: { value: WORLD_SIZE },
  };
  const splatMat = createRawGLSL3Material({
    name: 'ParticlesSplat',
    vertexShader: particlesSplatVert,
    fragmentShader: particlesSplatFrag,
    uniforms: splatUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const splatPoints = new THREE.Points(splatGeo, splatMat);
  splatPoints.frustumCulled = false;
  const splatScene = new THREE.Scene();
  splatScene.add(splatPoints);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, advectVelMat);
  quadMesh.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const ndcCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const savedClear = new THREE.Color();

  function drawQuad(mat: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget) {
    quadMesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, ndcCam);
  }

  function clearAll() {
    renderer.getClearColor(savedClear);
    const savedAlpha = renderer.getClearAlpha();
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);
    for (const rt of [
      velA, velB, divCurl, pressA, pressB, energyA, energyB, phiA, phiB, surfVel, foamA, foamB,
      partA, partB, partDens, blurTemp, partBlur,
    ]) {
      renderer.setRenderTarget(rt);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(savedClear, savedAlpha);
  }

  function step(input: WetFoamStepInput, runParticles: boolean) {
    renderer.setScissorTest(false);
    fluidUniforms.uTime.value = input.time;
    fluidUniforms.uSourcePos.value.copy(input.sourcePos);
    fluidUniforms.uSourceVel.value.copy(input.sourceVel);
    fluidUniforms.uSourceDir.value.copy(input.sourceDir);
    fluidUniforms.uSourceRadius.value = input.sourceRadius;
    fluidUniforms.uScenario.value = input.scenario;
    fluidUniforms.uResetSheet.value = input.resetSheet ? 1.0 : 0.0;
    fluidUniforms.uUpwelling.value = input.upwelling;
    fluidUniforms.uMultiScale.value = input.multiScale ? 1.0 : 0.0;
    fluidUniforms.uFoamLife.value = input.foamLife;
    fluidUniforms.uBubblesOn.value = input.bubblesOn ? 1.0 : 0.0;

    partSimUniforms.uTime.value = input.time;
    partSimUniforms.uCohesion.value = input.cohesion;
    partSimUniforms.uPressure.value = input.pressure;

    // 1. 2D Incompressible Navier-Stokes (Advect -> Div/Curl -> Jacobi -> Project)
    fluidUniforms.uVel.value = velA.texture;
    drawQuad(advectVelMat, velB);
    [velA, velB] = [velB, velA];
    fluidUniforms.uVel.value = velA.texture;

    drawQuad(divCurlMat, divCurl);

    for (let i = 0; i < jacobiIterations; i++) {
      fluidUniforms.uPressure.value = pressA.texture;
      drawQuad(jacobiMat, pressB);
      [pressA, pressB] = [pressB, pressA];
    }
    fluidUniforms.uPressure.value = pressA.texture;

    drawQuad(projectMat, velB);
    [velA, velB] = [velB, velA];
    fluidUniforms.uVel.value = velA.texture;
    partSimUniforms.uVel.value = velA.texture;

    // 2. 3-Band Independent Turbulence Energy (L0=0.45s, L1=1.25s, L2=3.1s)
    fluidUniforms.uEnergy.value = energyA.texture;
    drawQuad(advectEnergyMat, energyB);
    [energyA, energyB] = [energyB, energyA];
    fluidUniforms.uEnergy.value = energyA.texture;

    // 3. Advected Continuous Multi-Scale Upwelling Potential & Surface Velocity (u_NS + grad(phi))
    fluidUniforms.uPhi.value = phiA.texture;
    drawQuad(evolvePhiMat, phiB);
    [phiA, phiB] = [phiB, phiA];
    fluidUniforms.uPhi.value = phiA.texture;

    drawQuad(surfVelMat, surfVel);
    fluidUniforms.uSurfVel.value = surfVel.texture;
    partSimUniforms.uSurfVel.value = surfVel.texture;

    // 4. Compressible Eulerian Wet Foam & Buoyant Bubble Rise (RT path)
    fluidUniforms.uFoam.value = foamA.texture;
    drawQuad(advectFoamMat, foamB);
    [foamA, foamB] = [foamB, foamA];
    fluidUniforms.uFoam.value = foamA.texture;

    // 5. Lagrangian 65K GPU Particles: Splat Packing Density -> Separable Cohesion Blur -> MRT Integrate
    if (runParticles) {
      splatUniforms.uPartPos.value = partA.textures[0];
      splatUniforms.uPartVel.value = partA.textures[1];
      renderer.getClearColor(savedClear);
      const savedAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(partDens);
      renderer.clear(true, false, false);
      renderer.render(splatScene, ndcCam);
      renderer.setClearColor(savedClear, savedAlpha);

      fluidUniforms.uDens.value = partDens.texture;
      fluidUniforms.uBlurDir.value.set(1 / blurSize, 0);
      drawQuad(blurDensMat, blurTemp);
      fluidUniforms.uDens.value = blurTemp.texture;
      fluidUniforms.uBlurDir.value.set(0, 1 / blurSize);
      drawQuad(blurDensMat, partBlur);

      partSimUniforms.uPartPos.value = partA.textures[0];
      partSimUniforms.uPartVel.value = partA.textures[1];
      drawQuad(partSimMat, partB);
      [partA, partB] = [partB, partA];
    }
  }

  // Approximate per-step RT traffic (bytes)
  const gridBytes = gridSize * gridSize * 8; // RGBA16F
  const partBytes = partGrid * partGrid * (hasFloat ? 16 : 8) * 2; // MRT Pos+Vel
  const stepBytes = (gridBytes * (7 + jacobiIterations) + partBytes + densSize * densSize * 8 + blurSize * blurSize * 16) * 2;

  return {
    gridSize,
    partGrid,
    jacobiIterations,
    particleCount: partGrid * partGrid,
    stepBytes,
    splatGeo,
    get foamTexture() {
      return foamA.texture;
    },
    get surfVelTexture() {
      return surfVel.texture;
    },
    get energyTexture() {
      return energyA.texture;
    },
    get partPosTexture() {
      return partA.textures[0];
    },
    get partVelTexture() {
      return partA.textures[1];
    },
    get partDensTexture() {
      return partDens.texture;
    },
    clearAll,
    step,
    dispose() {
      for (const rt of [
        velA, velB, divCurl, pressA, pressB, energyA, energyB, phiA, phiB, surfVel, foamA, foamB,
        partA, partB, partDens, blurTemp, partBlur,
      ]) {
        rt.dispose();
      }
      for (const m of [
        advectVelMat, divCurlMat, jacobiMat, projectMat, advectEnergyMat, evolvePhiMat, surfVelMat,
        advectFoamMat, blurDensMat, partSimMat, splatMat,
      ]) {
        m.dispose();
      }
      splatGeo.dispose();
      quadGeo.dispose();
    },
  };
}
