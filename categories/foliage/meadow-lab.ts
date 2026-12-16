import * as T from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
} from '@shared/scenes/foliage-meadow';
import { computeLightDirection } from '@shared/harness/shader-utils';
import type { GlobalConstraints } from '@shared/types/technique';
export function meadowLab() {
  const light = new T.Vector3(),
    scene = new T.Scene(),
    sky = createMeadowSkyBackdrop(),
    ground = createMeadowGroundMesh(),
    props = createMeadowProps(light);
  const auxiliary = [ground.mesh, sky.mesh, props.group];
  scene.add(...auxiliary);
  return {
    scene,
    ground: ground.mesh,
    light,
    auxiliary,
    draw(r: T.WebGLRenderer, cam: T.PerspectiveCamera, c: GlobalConstraints) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      sky.update(cam, light);
      ground.material.uniforms.uLightDir.value.copy(light);
      ground.material.uniforms.uCameraPos.value.copy(cam.position);
      r.render(scene, cam);
    },
    dispose() {
      sky.dispose();
      props.dispose();
      ground.dispose();
    },
  };
}
