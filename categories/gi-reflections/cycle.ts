import * as T from 'three';
import { buildGiGalleryScene, computeGallerySH9Coefficients } from '@shared/scenes/gi-gallery';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { settings, stats, toggle, slider, menu } from '@shared/harness/lab-controls';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './spherical-harmonics-gi/core/sh-gi.vert.glsl?raw';
import { interval, hours } from './probe-cycle/core/interval';
function bakeProbes() {
  return [0x243b8e, 0xff7559, 0xffdca1, 0xd6eeff, 0xff793d, 0x5150a7].map((tint, i) => {
    const sun = new T.Vector3(Math.cos((hours[i] * Math.PI) / 12), 0.6, 0.4).normalize();
    const samples = [-4, 4].map((x) =>
      computeGallerySH9Coefficients(new T.Vector3(x, 2, 0), sun, new T.Vector3(), new T.Color(), false),
    );
    const rgb = new T.Vector3(...new T.Color(tint).toArray());
    for (const coeff of samples.flat()) coeff.multiply(rgb);
    return samples;
  });
}
export function cycle(id: string, fragmentShader: string, maps?: T.DataTexture[]): TechniqueRuntime {
  const { api, p } = settings(
    [
      slider('hour', '时间 / Hour', 17.5, 0, 24, 0.1),
      toggle('auto', '循环 / Cycle', false),
      slider('gain', '间接光 / Indirect', 1, 0, 2.5),
      menu('mode', '显示 / View', ['合成 / Lit', '间接光 / Irradiance', '分区 / Regions', '仅直射 / Direct']),
    ].map((c) => ({ ...c, syncGroup: 'day-cycle' })),
  );
  const scene = new T.Scene(),
    probes = maps ? null : bakeProbes();
  const coeff = () => Array.from({ length: 9 }, () => new T.Vector3());
  const u = {
    sun: { value: new T.Vector3() },
    day: { value: 0 },
    gain: { value: 1 },
    mode: { value: 0 },
    a: { value: maps?.[0] },
    b: { value: maps?.[1] },
    leftSH: { value: coeff() },
    rightSH: { value: coeff() },
  };
  const room = buildGiGalleryScene((d) =>
    createRawGLSL3Material({
      vertexShader,
      fragmentShader,
      uniforms: {
        ...u,
        base: { value: d.baseColor },
        emission: { value: d.emissive },
        metal: { value: d.metalness },
        floorFlag: { value: d.isFloor },
      },
    }),
  );
  scene.add(room.group);
  let clock = 0;
  return {
    id,
    ...api,
    auxiliary: maps ? [room.dynamicOrbMesh, room.torusKnotMesh] : room.auxiliary,
    prepareFrame() {},
    update(t, c) {
      clock = (+p.hour + (p.auto ? t * 1.35 : 0)) % 24;
      const { i, j, f } = interval(clock);
      if (probes)
        for (const [k, out] of [u.leftSH, u.rightSH].entries())
          for (let b = 0; b < 9; b++) out.value[b].lerpVectors(probes[i][k][b], probes[j][k][b], f);
      const sun = Math.sin(((clock - 6) * Math.PI) / 12);
      u.day.value = T.MathUtils.smoothstep(sun, -0.28, 0.68);
      computeLightDirection(
        c.lightAzimuthDeg + (clock - 12) * 15,
        Math.max(0.1, sun) * c.lightElevationDeg,
        u.sun.value,
      );
      u.gain.value = +p.gain;
      u.mode.value = +p.mode;
      room.updateDynamicObjects(t, c);
      room.dynamicOrbMesh.position.x = 4.9 * Math.sin(t * 0.78);
    },
    renderViewport(r, cam) {
      r.render(scene, cam);
    },
    getStats: () => ({ ...stats(1, room.objects.length), note: clock.toFixed(1) + ' h' }),
    dispose() {
      room.dispose();
      maps?.forEach((m) => m.dispose());
    },
  };
}
