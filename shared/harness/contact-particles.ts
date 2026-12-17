import * as T from 'three';

// Fixed slots, compact active particles into one instanced draw.
export function contactParticles(scene: T.Scene) {
  const capacity = 768;
  const items = Array.from({ length: capacity }, () => ({
    pos: new T.Vector3(),
    v: new T.Vector3(),
    color: new T.Color(),
    age: 2,
    life: 1,
    size: 0,
    gravity: 0,
    stretch: 1,
  }));
  const mesh = new T.InstancedMesh(new T.OctahedronGeometry(1), new T.MeshBasicMaterial(), capacity);
  scene.add(mesh);
  mesh.frustumCulled = false;
  mesh.count = 0;
  let cursor = 0;
  const obj = new T.Object3D();
  function burst(
    at: T.Vector3,
    count: number,
    color: number,
    speed: number,
    g: number,
    size: number,
    spread: number,
    stretch = 1,
  ) {
    for (let i = 0; i < count; i++) {
      const particle = items[cursor++ % capacity],
        a = i * 2.4 + cursor * 0.17;
      const lateral = spread * (0.45 + 0.55 * Math.random());
      particle.pos.copy(at);
      particle.v.set(Math.cos(a) * lateral, speed * (0.45 + 0.65 * Math.random()), Math.sin(a) * lateral);
      particle.gravity = g;
      particle.age = 0;
      particle.life = 0.48 + Math.random() * 0.59;
      particle.size = size * (0.55 + Math.random() * 0.85);
      particle.color.setHex(color);
      particle.stretch = stretch;
    }
  }
  function advance(dt: number, level: number) {
    let i = 0;
    for (const s of items) {
      if (s.age >= s.life) continue;
      s.age += dt;
      s.v.y -= dt * s.gravity;
      s.pos.addScaledVector(s.v, dt);
      if (s.gravity < 0 ? s.pos.y >= level : s.pos.y < level - 0.03) {
        s.age = s.life;
        continue;
      }
      obj.position.copy(s.pos);
      const r = s.size * Math.max(0, 1 - s.age / s.life);
      obj.scale.set(r, r * s.stretch, r);
      obj.rotation.set(s.age * 3, i * 0.2, s.age * 2);
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      mesh.setColorAt(i++, s.color);
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return i;
  }
  return { burst, advance };
}
