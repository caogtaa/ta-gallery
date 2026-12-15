import * as THREE from 'three';
import type { TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { computeLightDirection } from '@shared/harness/shader-utils';
import { makeFluid, stepTime } from './fluid';
import { makeStage } from './stage';

const controls: TechniqueControlDef[] = [
  { key:'scene', label:'交互场景 / Scene', type:'select', defaultValue:'torch', options:[
    {label:'挥动火把 / Torch',value:'torch'}, {label:'火桶与金属环 / Ring',value:'ring'},
  ]},
  { key:'view', label:'显示 / View', type:'select', defaultValue:'fire', options:[
    {label:'最终合成 / Composite',value:'fire'}, {label:'温度 / Heat',value:'heat'},
    {label:'速度 / Velocity',value:'velocity'},
  ]},
  { key:'auto', label:'自动摆动 / Sway',type:'boolean',defaultValue:true },
  { key:'fuel', label:'燃料 / Fuel', type:'number',min:0,max:1.4,step:.05,defaultValue:1 },
  { key:'wind', label:'横风 / Wind', type:'number',min:-1,max:1,step:.02,defaultValue:0 },
  { key:'curl', label:'涡旋 / Curl', type:'number',min:0,max:2,step:.05,defaultValue:1 },
  { key:'bloom', label:'辉光 / Glow', type:'number',min:0,max:2,step:.05,defaultValue:1 },
  { key:'tilt', label:'圆环倾角 / Ring tilt',type:'number',min:0,max:90,step:1,defaultValue:58 },
  { key:'violet', label:'紫焰 / Violet tips',type:'boolean',defaultValue:false },
  { key:'lock', label:'固定模拟平面 / Lock sheet',type:'boolean',defaultValue:false },
];

export function createFluidFireRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map(c => [c.key,c.defaultValue]));
  const stage = makeStage();
  let fluid: ReturnType<typeof makeFluid> | undefined;
  let previous = -1, time = 0, accumulator = 0, reset = true;
  let draws = 0, triangles = 0, passes = 0, bandwidth = 0;
  const orientation = new THREE.Quaternion();
  const axis = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const cursor = new THREE.Vector2(), handle = new THREE.Vector2(), goal = new THREE.Vector2();
  const offset = new THREE.Vector2(), base = new THREE.Vector3();
  const hit = new THREE.Vector3(), plane = new THREE.Plane(), ray = new THREE.Raycaster();
  const cameraCopy = new THREE.PerspectiveCamera();
  let viewport: ViewportRect;
  let canvas: HTMLCanvasElement;
  let pointer = -1;
  const listeners = new AbortController();

  function locate(e: PointerEvent, initial: boolean) {
    const rect = canvas.getBoundingClientRect(), vp = viewport;
    const x = e.clientX-rect.left, y = rect.bottom-e.clientY;
    if (initial && (x<vp.scissorX || x>=vp.scissorX+vp.scissorWidth ||
        y<vp.scissorY || y>=vp.scissorY+vp.scissorHeight)) return false;
    cursor.set(2*(x-vp.x)/vp.width-1,2*(y-vp.y)/vp.height-1);
    ray.setFromCamera(cursor,cameraCopy);
    if (!ray.ray.intersectPlane(plane,hit)) return false;
    hit.sub(stage.scene.position).sub(base);
    cursor.set(hit.dot(right),hit.dot(up));
    return true;
  }
  function bind(element: HTMLCanvasElement) {
    canvas = element;
    const options = { capture:true, signal:listeners.signal };
    canvas.addEventListener('pointerdown',e => {
      if (!e.isPrimary || e.button!==0 || !locate(e,true)) return;
      const ring = params.scene==='ring';
      if (!ring && cursor.y<handle.y) {
        // The grip extends below the emitter. Raycast it as well as the hot tip.
        if (cursor.distanceTo(handle)>.9 && !ray.intersectObject(stage.torch,true).length) return;
      } else if (cursor.distanceTo(handle)>(ring ? 1.3 : .98)) return;
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      pointer = e.pointerId;
      offset.copy(handle).sub(cursor);
      goal.copy(handle);
    },options);
    canvas.addEventListener('pointermove',e => {
      if (e.pointerId!==pointer || !locate(e,false)) return;
      goal.copy(cursor).add(offset);
      goal.x = THREE.MathUtils.clamp(goal.x,-2.8,2.8);
      goal.y = THREE.MathUtils.clamp(goal.y,params.scene==='ring' ? .34 : -.16,2.5);
    },options);
    const release = (e: PointerEvent) => {
      if (e.pointerId===pointer) pointer = -1;
    };
    for (const event of ['pointerup','pointercancel','lostpointercapture'] as const)
      canvas.addEventListener(event,release,options);
  }

  function advance() {
    const u = fluid!.uniforms, ring = u.uBarrel.value;
    time += stepTime;
    u.uTime.value = time;
    if (pointer<0 && params.auto) {
      if (ring) goal.set(1.34*Math.sin(time*1.47),1.38+.51*Math.cos(2.3*time));
      else goal.set(.53*Math.sin(time*1.9)+.3*Math.sin(time*3.4),.08*Math.cos(time*3.8));
    }
    handle.lerp(goal,.22);
    const source = u.uSource.value, obstacle = u.uRing.value;
    u.uMotion.value.copy(source);
    u.uRingMotion.value.copy(obstacle);
    source.set(.5,.36);
    if (!ring) source.addScaledVector(handle,1/9);
    obstacle.set(.5,.36).addScaledVector(handle,1/9);
    u.uMotion.value.sub(source).multiplyScalar(-1/stepTime).clampLength(0,1);
    u.uRingMotion.value.sub(obstacle).multiplyScalar(-1/stepTime).clampLength(0,1);
    fluid!.step();
  }

  return {
    id:'vfx-decals/fluid-fire',
    auxiliary: [stage.torch, stage.barrel, stage.floor, stage.ring, stage.fill, stage.flame],
    getControls:()=>controls,
    getParams:()=>({...params}),
    setParam(key,value) {
      if (key==='scene' && value!==params.scene) reset = true;
      params[key] = value;
    },
    update(elapsed,constraints) {
      if (previous>=0) accumulator += Math.max(0,Math.min(.05,elapsed-previous));
      previous = elapsed;
      computeLightDirection(constraints.lightAzimuthDeg,constraints.lightElevationDeg,stage.fill.position);
      stage.setWireframe(constraints.showWireframe);
    },
    prepareFrame(renderer,constraints) {
      const [size,iterations] = { low:[128,4], medium:[192,7], high:[288,10] }[constraints.qualityTier];
      if (fluid?.size!==size) {
        fluid?.dispose();
        fluid = makeFluid(renderer,size,iterations);
        stage.scene.add(fluid.sheet);
        reset = true;
      }
    },
    renderViewport(renderer,camera,vp) {
      if (!canvas) bind(renderer.domElement);
      viewport = vp;
      cameraCopy.copy(camera);
      const f = fluid!, u = f.uniforms;
      const ring = params.scene==='ring';
      if (!params.lock || reset) orientation.copy(camera.quaternion);
      right.set(1,0,0).applyQuaternion(orientation);
      up.set(0,1,0).applyQuaternion(orientation);
      base.set(0,ring ? stage.barrel.position.y : -.30,0);
      plane.setFromNormalAndCoplanarPoint(axis.crossVectors(right,up),hit.copy(stage.scene.position).add(base));
      f.sheet.quaternion.copy(orientation);
      f.sheet.position.copy(base).addScaledVector(up,.14*9);
      stage.ring.rotation.x = -THREE.MathUtils.degToRad(Number(params.tilt));
      axis.set(0,0,1).applyQuaternion(stage.ring.quaternion);
      u.uAxis.value.set(axis.dot(right),axis.dot(up));
      u.uBarrel.value = ring;
      u.uRadius.value = ring ? .114 : .062;
      u.uWind.value = Number(params.wind);
      u.uFuel.value = Number(params.fuel);
      u.uCurl.value = Number(params.curl);
      u.uBloom.value = Number(params.bloom);
      u.uView.value = params.view==='fire' ? 0 : params.view==='heat' ? 1 : 2;
      u.uViolet.value = !!params.violet;
      const target = renderer.getRenderTarget();
      if (reset) {
        f.reset();
        handle.set(0,ring ? 1.44 : 0);
        goal.copy(handle);
        u.uSource.value.set(.5,.36);
        u.uRing.value.set(.5,.36).addScaledVector(handle,1/9);
        time = 0;
        accumulator = stepTime*5;
        reset = false;
      }
      let steps = 0;
      while (accumulator>=stepTime) {
        advance();
        accumulator -= stepTime;
        steps++;
      }
      if (steps) f.glow();
      renderer.setRenderTarget(target);
      stage.torch.visible = !ring;
      stage.ring.visible = stage.barrel.visible = ring;
      const obj = ring ? stage.ring : stage.torch;
      obj.position.copy(base).addScaledVector(right,handle.x).addScaledVector(up,handle.y);
      if (!ring) {
        axis.set(0,1,0);
        stage.torch.quaternion.setFromUnitVectors(axis,hit.copy(right).multiplyScalar(handle.x*.24).add(axis).normalize());
      }
      const origin = ring ? stage.barrel.position : stage.torch.position;
      stage.flame.position.copy(origin);
      stage.flame.position.y += .66;
      const power = Math.min(1.25,u.uFuel.value)*(.95+.08*Math.sin(time*14)+.04*Math.sin(time*31));
      stage.flame.intensity = power*31;
      stage.coal.color.setHex(0xffe6ac).multiplyScalar(power*1.5);
      stage.floor.material.uniforms.power.value = power;
      stage.floor.material.uniforms.drum.value = ring;
      stage.sparks.visible = !u.uView.value;
      const sparks = stage.sparks.material.uniforms;
      sparks.time.value = time;
      sparks.source.value.copy(origin);
      sparks.wind.value = u.uWind.value;
      sparks.fuel.value = u.uFuel.value;
      renderer.render(stage.scene,camera);
      passes = steps*(3+f.iterations)+(steps ? 1 : 0);
      draws = renderer.info.render.calls + passes;
      triangles = renderer.info.render.triangles + 2*passes;
      bandwidth = (steps*f.stepBytes+(steps ? f.size*f.size/8 : 0))/1048576;
    },
    getStats:()=>({
      passes:passes+1, drawCalls:draws, triangles, activeRtCount:6,
      estimatedRtBandwidthMb:bandwidth, shadowMapRes:null,
      note:params.scene==='ring' ? '拖动金属环分流 · Drag ring' : '拖动火把 · Drag torch',
    }),
    dispose() {
      listeners.abort();
      fluid?.dispose();
      stage.dispose();
    },
  };
}
