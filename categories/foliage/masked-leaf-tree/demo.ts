import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { RuntimeStats, TechniqueControlDef, TechniqueFactory } from '@shared/types/technique';
import { sampleMeadowHeight } from '@shared/scenes/foliage-meadow';
import { createTreeStage, TRUNK_VERT } from '../tree-stage';
import treeUrl from './WardBirch.glb?url';
import maskUrl from './WardLeaves.png?url';
import vertexShader from './core/crown.vert.glsl?raw';
import fragmentShader from './core/crown.frag.glsl?raw';
import barkShader from './core/birch.frag.glsl?raw';

const controls: TechniqueControlDef[] = [
  { key: 'view', label: '调试视图', type: 'select', defaultValue: 0,
    options: ['最终着色', '仅树冠基体', '仅叶片层', '原始遮罩与卡片', '卡片几何法线', '径向编辑法线']
      .map((label, value) => ({label, value})) },
  { key: 'transfer', label: '径向法线权重', type: 'number', min: 0, max: 1, step: .01, defaultValue: 1 },
  { key: 'tiling', label: '遮罩平铺次数', type: 'number', min: 1, max: 4, step: 1, defaultValue: 1 },
  { key: 'cutoff', label: '叶片裁剪阈值', type: 'number', min: .1, max: .9, step: .01, defaultValue: .43 },
  { key: 'gold', label: '秋色', type: 'number', min: 0, max: 1, step: .01, defaultValue: 0 },
  { key: 'wind', label: '枝叶风动', type: 'number', min: 0, max: 1.5, step: .05, defaultValue: .45 },
  { key: 'grove', label: '远景白桦林', type: 'boolean', defaultValue: true },
];

export async function loadMaskedLeafTree(): Promise<TechniqueFactory> {
  const [{scene}, image] = await Promise.all([
    new GLTFLoader().loadAsync(treeUrl),
    new THREE.ImageLoader().loadAsync(maskUrl),
  ]);
  scene.updateMatrixWorld(true);
  // Bake Blender node transforms once. Each viewport can then own and dispose
  // independent GPU buffers without affecting another copy of this technique.
  function part(name: string) {
    const obj = scene.getObjectByName(name) as THREE.Mesh | undefined;
    if (!obj?.isMesh) throw new Error('WardBirch.glb missing ' + name);
    return obj.geometry.clone().applyMatrix4(obj.matrixWorld);
  }
  const trunk = part('Birch');
  const core = mergeGeometries([part('BodyMain'),part('BodySide')]);
  const proxy = mergeGeometries([part('FarMain'),part('FarSide')]);
  const leaves = mergeGeometries([part('LeavesMain'),part('LeavesSide')]);
  return () => {
    const params = Object.fromEntries(controls.map(c => [c.key, c.defaultValue]));
    const birch = trunk.clone();
    const stage = createTreeStage(birch, barkShader);
    const body = core.clone(), cards = leaves.clone();
    const mask = new THREE.Texture(image);
    mask.wrapS = mask.wrapT = THREE.RepeatWrapping;
    mask.needsUpdate = true;
    const common = {
      uLight: {value: stage.lightDir}, uEye: {value: new THREE.Vector3()},
      uTime: {value: 0}, uWind: {value: 0}, uGold: {value: 0}, uView: {value: 0},
      uMask: {value: mask}, uTiling: {value: 1}, uCutoff: {value: .43}, uTransfer: {value: 1},
    };
    const crowns = stage.trees.map(({group, phase}) => {
      const uniforms = {...common, uPhase: {value: phase}};
      const inner = new THREE.Mesh(body, createRawGLSL3Material({
        vertexShader, fragmentShader, uniforms, defines: {BODY: 1},
      }));
      const outer = new THREE.Mesh(cards, createRawGLSL3Material({
        vertexShader, fragmentShader, uniforms, side: THREE.DoubleSide,
      }));
      // A moving crown must not disappear as its rest-pose bounds exit the view.
      inner.frustumCulled = outer.frustumCulled = false;
      group.add(inner,outer);
      return {inner, outer};
    });
    // Distant trees use the unmasked silhouettes, in two shared draws.
    const count = 24;
    const farTrunks = new THREE.InstancedMesh(birch, createRawGLSL3Material({
      vertexShader: TRUNK_VERT, fragmentShader: barkShader, defines: {GROVE: 1},
      uniforms: {uLightDir: common.uLight, uCameraPos: common.uEye, uTime: common.uTime,
        uWindStrength: common.uWind, uTreePhase: {value: 1}},
    }), count);
    const farCrowns = new THREE.InstancedMesh(proxy.clone(), createRawGLSL3Material({
      vertexShader, fragmentShader, defines: {BODY: 1, GROVE: 1},
      uniforms: {...common, uPhase: {value: 1}},
    }), count);
    for (let i=0; i<count; i++) {
      const x = -13 - (i % 3)*3.6 + Math.cos(i*3.3);
      const z = 8 - Math.floor(i/3)*3.75 + Math.sin(i*2.3)*1.4;
      const scale = .63 + .16*Math.sin(7*i);
      const transform = new THREE.Matrix4().makeRotationY(i*2.4).scale(new THREE.Vector3(scale,scale,scale));
      transform.setPosition(x,sampleMeadowHeight(x,z)-.12,z);
      farTrunks.setMatrixAt(i,transform);
      farCrowns.setMatrixAt(i,transform);
    }
    stage.scene.add(farTrunks,farCrowns);
    const stats: RuntimeStats = {
      passes: 1, drawCalls: 0, triangles: 0, shadowMapRes: null, activeRtCount: 0, estimatedRtBandwidthMb: 0,
    };
    return {
      id: 'foliage/masked-leaf-tree',
      auxiliary: stage.auxiliary,
      getControls: () => controls,
      getParams: () => ({...params}),
      setParam(key, value) { params[key] = value; },
      update(time, c) {
        computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, stage.lightDir);
        if (c.animate) common.uTime.value = time;
        common.uView.value = +params.view;
        common.uWind.value = +params.wind;
        common.uTiling.value = +params.tiling;
        common.uCutoff.value = +params.cutoff;
        common.uGold.value = +params.gold;
        common.uTransfer.value = +params.view === 4 ? 0 : +params.transfer;
        stage.update(common.uTime.value, +params.wind, c.showWireframe);
        farTrunks.visible = farCrowns.visible = !!params.grove && +params.view === 0;
        farTrunks.material.wireframe = farCrowns.material.wireframe = c.showWireframe;
        for (const {inner, outer} of crowns) {
          inner.visible = +params.view < 2;
          outer.visible = +params.view !== 1;
          inner.material.wireframe = outer.material.wireframe = c.showWireframe;
        }
        stats.note = `近景每树 ${+params.view === 1 ? 0 : cards.index!.count / 6} 张叶片卡 · 远景 ${farCrowns.visible ? count : 0} 棵仅绘制树干与基体`;
      },
      prepareFrame() {},
      renderViewport(renderer, camera, vp) {
        stage.updateCamera(camera);
        common.uEye.value.copy(camera.position);
        renderer.setRenderTarget(null);
        renderer.setViewport(vp.x,vp.y,vp.width,vp.height);
        renderer.setScissor(vp.scissorX,vp.scissorY,vp.scissorWidth,vp.scissorHeight);
        renderer.setScissorTest(true);
        renderer.clear(true,true,false);
        const info = renderer.info.render;
        const calls = renderer.info.autoReset ? 0 : info.calls;
        const tris = renderer.info.autoReset ? 0 : info.triangles;
        renderer.render(stage.scene,camera);
        stats.drawCalls = info.calls-calls;
        stats.triangles = info.triangles-tris;
      },
      getStats: () => ({...stats}),
      dispose() {
        for (const batch of [farTrunks,farCrowns]) {
          batch.dispose();
          batch.material.dispose();
        }
        for (const {inner,outer} of crowns) {
          inner.material.dispose();
          outer.material.dispose();
        }
        cards.dispose();
        farCrowns.geometry.dispose();
        body.dispose();
        mask.dispose();
        stage.dispose();
      },
    };
  };
}
