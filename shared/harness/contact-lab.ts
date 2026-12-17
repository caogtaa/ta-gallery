import * as T from 'three';
import { surfacePointer } from './surface-pointer';
import { settings, stats } from './lab-controls';
import { computeLightDirection } from './shader-utils';
import type { TechniqueControlDef, TechniqueRuntime } from '../types/technique';

export const groundVS = `
varying vec3 world;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

export function contactLab(id: string, controls: TechniqueControlDef[], hint: string) {
  const { api, p } = settings(controls);
  const scene = new T.Scene();
  scene.background = new T.Color(0x123446);
  const sun = new T.DirectionalLight(0xfff0d8, 2.3);
  scene.add(sun, new T.HemisphereLight(0xfff4dd, 0x39718a, 1.65));
  const auxiliary: T.Object3D[] = [];
  const targets: T.Object3D[] = [];
  const point = new T.Vector3(),
    normal = new T.Vector3();
  let contact: T.Object3D | undefined,
    pending = false,
    last = 0,
    until = -1;
  let startStroke = false;
  const pointer = surfacePointer(
    () => true,
    (ray, first) => {
      const hit = ray.intersectObjects(targets, false)[0];
      if (!hit) return false;
      point.copy(hit.point);
      if (hit.face) normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      contact = hit.object;
      startStroke ||= first;
      pending = true;
      return true;
    },
  );
  const u = { time: { value: 0 }, lightDir: { value: new T.Vector3() }, viewMode: { value: 0 } };
  function mesh<G extends T.BufferGeometry, M extends T.Material>(g: G, m: M, aux = false) {
    const o = new T.Mesh(g, m);
    scene.add(o);
    if (aux) auxiliary.push(o);
    return o;
  }
  function floor(size: number, material: T.Material, aux = false) {
    const o = mesh(new T.PlaneGeometry(size, size).rotateX(-Math.PI / 2), material, aux);
    targets.push(o);
    return o;
  }
  function runtime(
    tick: (
      t: number,
      dt: number,
      pressed: boolean,
      auto: boolean,
      object: T.Object3D | undefined,
      first: boolean,
    ) => void,
    title: () => string,
  ): TechniqueRuntime {
    return {
      id,
      ...api,
      auxiliary,
      update(t, c) {
        const pressed = pending || pointer.active;
        if (pressed) until = t + 3;
        const dt = Math.min(0.05, Math.max(0, t - last));
        last = t;
        u.time.value = t;
        u.viewMode.value = +p.view;
        computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, u.lightDir.value);
        sun.position.copy(u.lightDir.value);
        tick(t, dt, pressed, !!p.auto && t > until, contact, startStroke);
        startStroke = false;
        pending = false;
        scene.traverse((o) => {
          if (o instanceof T.Mesh) o.material.wireframe = c.showWireframe;
        });
      },
      prepareFrame() {},
      renderViewport(r, cam, v) {
        pointer.bind(r.domElement, cam, v);
        r.render(scene, cam);
      },
      getStats: () => ({ ...stats(1, 0, 0), diagnostic: { title: title(), hint } }),
      dispose() {
        pointer.dispose();
        scene.traverse((o) => {
          if (o instanceof T.Mesh || o instanceof T.Points) {
            o.geometry.dispose();
            o.material.dispose();
            if (o instanceof T.InstancedMesh) o.dispose();
          }
        });
      },
    };
  }
  return { p, scene, auxiliary, targets, mesh, floor, u, point, normal, runtime };
}
