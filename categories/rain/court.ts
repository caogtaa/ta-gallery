import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Build once per viewport. Bake the lanterns and timber into the same vertex-colour mesh.
export function makeCourt(light: THREE.Vector3) {
  let seed = 21871;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const parts: THREE.BufferGeometry[] = [];
  const lights: number[] = [];
  function put(g: THREE.BufferGeometry, x: number, y: number, z: number, rgb: number, tilt = 0) {
    g.rotateZ(tilt).translate(x, y, z);
    const colors = new Float32Array(g.attributes.position.count * 3);
    const c = new THREE.Color().setHex(rgb, THREE.LinearSRGBColorSpace);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: number, t = 0) =>
    put(new THREE.BoxGeometry(w, h, d), x, y, z, c, t);
  const taper = (x: number, y: number, z: number, top: number, base: number, h: number, c: number, n = 10) =>
    put(new THREE.CylinderGeometry(top, base, h, n), x, y, z, c);
  const rock = 0x354453,
    wood = 0x932e21,
    trim = 0x191d29,
    gold = 0xd2853b,
    lamp = 0xff9a35;
  // A sequence of vermilion gates. Lift the ends of the lintel and its cap.
  for (let i = 0; i < 3; i++) {
    const z = -6 - 5.4 * i;
    for (const s of [-1, 1]) {
      const x = s * 2.32;
      taper(x, 0.13, z, 0.44, 0.51, 0.26, rock);
      taper(x, 0.54, z, 0.29, 0.34, 0.62, trim);
      taper(x, 2.1, z, 0.205, 0.26, 2.8, wood, 18);
      for (const y of [0.84, 3.23, 3.47]) taper(x, y, z, 0.28, 0.28, 0.06, gold);
      box(x, 3.4, z, 0.82, 0.14, 0.66, wood);
      const a = s * 1.74;
      box(a, 2.78, z + 0.22, 0.025, 0.9, 0.025, trim);
      taper(a, 2.22, z + 0.22, 0.2, 0.2, 0.48, lamp, 16);
      for (const y of [1.95, 2.49]) taper(a, y, z + 0.22, 0.165, 0.165, 0.06, trim);
      taper(a, 1.81, z + 0.22, 0.02, 0.036, 0.22, wood);
      lights.push(a, 2.22, z + 0.22);
    }
    box(0, 2.97, z, 5.96, 0.16, 0.26, wood);
    box(0, 3.25, z, 0.47, 0.57, 0.27, gold);
    box(0, 3.25, z + 0.03, 0.41, 0.51, 0.29, trim);
    for (let j = -6; j <= 6; j++) {
      const x = j * 0.56,
        y = 3.55 + x * x * 0.021;
      box(x, y, z, 0.59, 0.24, 0.56, wood, x * 0.042);
      box(x, y + 0.18, z, 0.59, 0.145, 0.82, trim, x * 0.042);
    }
  }
  // Path lights, stone parapets and posts.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = 9 - i * 4.3,
        x = s * 3.22;
      box(x, 0.11, z, 0.76, 0.22, 0.76, rock);
      taper(x, 0.49, z, 0.115, 0.22, 0.62, rock, 6);
      box(x, 0.8, z, 0.65, 0.12, 0.65, trim);
      box(x, 1.075, z, 0.44, 0.44, 0.44, lamp);
      lights.push(x, 1.07, z);
      for (const u of [-0.22, 0.22])
        for (const v of [-0.22, 0.22]) box(x + u, 1.075, z + v, 0.048, 0.46, 0.048, trim);
      taper(x, 1.42, z, 0.14, 0.69, 0.27, rock, 4);
      taper(x, 1.65, z, 0.015, 0.095, 0.22, trim);
    }
    for (let i = 0; i < 20; i++) {
      const z = 14 - i * 2;
      box(s * 4.55, 0.13, z, 0.64, 0.26, 1.99, rock);
      box(s * 4.55, 0.56, z, 0.21, 1.12, 0.21, trim);
      box(s * 4.55, 1.11, z, 0.26, 0.12, 0.26, rock);
      for (const y of [0.48, 0.95]) box(s * 4.55, y, z, 0.12, 0.1, 2, wood);
    }
  }
  for (let i = 0; i < 310; i++) {
    const x = (random() - 0.5) * 80,
      z = (random() - 0.5) * 92;
    if (Math.abs(x) < 5.8 && Math.abs(z) < 25) continue;
    const h = 3 + random() * 9;
    taper(x, h * 0.29, z, 0.07, 0.17, h * 0.58, trim, 5);
    for (let j = 0; j < 6; j++) {
      const radius = h * (0.176 - j * 0.02);
      const g = new THREE.ConeGeometry(radius, h * 0.34, 9, 1, true);
      const pos = g.attributes.position;
      for (let k = 0; k < pos.count; k++)
        if (pos.getY(k) < 0) {
          const scale = 0.66 + 0.47 * random();
          pos.setXYZ(k, pos.getX(k) * scale, pos.getY(k) + radius * random() * 0.43, pos.getZ(k) * scale);
        }
      g.rotateY(random() * 6.28);
      put(g, x, h * (0.36 + j * 0.104), z, j % 2 ? 0x152938 : 0x193440);
    }
  }
  const geo = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: { uLight: { value: light } },
    vertexShader: `varying vec3 tint, world, N;
      void main(){tint=color;world=position;N=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec3 tint, world, N;
      uniform vec3 uLight;
      void main(){
        float dist=distance(cameraPosition,world);
        float haze=1.-exp(-.043*max(0.,dist-6.));
        vec3 fog=mix(vec3(.42,.63,.74),vec3(.11,.27,.42),smoothstep(0.,9.,world.y));
        vec3 col=tint*(.48+.45*max(dot(N,uLight),0.)+.15*N.y);
        float glint=pow(max(0.,dot(normalize(cameraPosition-world),reflect(-uLight,N))),18.);
        col+=vec3(.18,.33,.46)*glint;
        if(tint.r>.98){
          float rib=step(.85,fract(world.y*19.));
          col=vec3(1.36,.76,.33)-rib*vec3(.18,.16,.12);
          haze*=.56;
        }
        gl_FragColor=vec4(mix(col,fog,haze),0.);
      }`,
  });
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(108, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;void main(){dir=position-cameraPosition;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;void main(){vec3 d=normalize(dir);
      float y=d.y+.04*sin(13.*d.x+2.*sin(d.z*7.))+.017*sin(d.x*31.);
      vec3 sky=mix(vec3(.54,.76,.85),vec3(.045,.11,.21),smoothstep(.015,.39,y));
      gl_FragColor=vec4(sky,0.);}`,
    }),
  );
  sky.renderOrder = -1;
  const halos = new THREE.BufferGeometry();
  halos.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
  const glow = new THREE.Points(
    halos,
    new THREE.ShaderMaterial({
      uniforms: { uHeight: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      vertexShader: `uniform float uHeight;void main(){vec4 p=modelViewMatrix*vec4(position,1.);p.z+=.32;
      gl_Position=projectionMatrix*p;gl_PointSize=clamp(uHeight*2.8/max(.1,-p.z),1.,450.);}`,
      fragmentShader: `void main(){float r=length(gl_PointCoord-.5);float a=exp(-10.*r)*(1.-smoothstep(.32,.5,r));gl_FragColor=vec4(1.,.35,.07,a*.88);}`,
    }),
  );
  // Preserve the receiver tag in alpha while adding glow to RGB.
  glow.material.blendSrc = THREE.SrcAlphaFactor;
  glow.material.blendDst = THREE.OneFactor;
  glow.material.blendSrcAlpha = THREE.ZeroFactor;
  glow.material.blendDstAlpha = THREE.OneFactor;
  const group = new THREE.Group();
  group.add(sky, new THREE.Mesh(geo, mat), glow);
  const mirror = new THREE.Scene();
  const reflected = group.clone();
  reflected.scale.y = -1;
  mirror.add(reflected);
  return {
    group,
    mirror,
    mat,
    triangles: (geo.index!.count + sky.geometry.index!.count) / 3,
    height: glow.material.uniforms.uHeight,
    dispose() {
      for (const obj of [sky, glow]) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
      geo.dispose();
      mat.dispose();
    },
  };
}
