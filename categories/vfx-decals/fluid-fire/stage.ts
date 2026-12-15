import * as THREE from 'three';

export function makeStage() {
  const scene = new THREE.Scene();
  scene.position.set(0,1.45,-.8);
  scene.background = new THREE.Color(0x120f16);
  scene.fog = new THREE.FogExp2(0x120f16,.021);
  const torch = new THREE.Group(), barrel = new THREE.Group();
  const flame = new THREE.PointLight(0xffa450,35,12,2);
  const fill = new THREE.DirectionalLight(0xb4cfff,1.1);
  scene.add(torch,barrel,flame,fill,new THREE.HemisphereLight(0x777ca3,0x6d3524,.54));
  const metal = (color: number, roughness: number, metalness = .57) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const bronze = metal(0xc68340,.33), brass = metal(0xfbb759,.27);
  const iron = metal(0x44404a,.38), leather = metal(0x632e1d,.68,.08);
  const wood = metal(0x341710,.88,.06), rim = metal(0x8892aa,.34,.64);
  const coal = new THREE.MeshBasicMaterial({color:0xffc557});
  function part(group: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, y: number) {
    const mesh = new THREE.Mesh(geo,mat);
    mesh.position.y = y;
    group.add(mesh);
    return mesh;
  }
  function profile(group: THREE.Group, mat: THREE.Material, points: number[][]) {
    part(group,new THREE.LatheGeometry(points.map(([r,y]) => new THREE.Vector2(r,y)),64),mat,0);
  }
  function band(group: THREE.Group, mat: THREE.Material, r: number, y: number, width: number) {
    part(group,new THREE.TorusGeometry(r,width,10,64),mat,y).rotation.x = Math.PI/2;
  }
  // All fittings are relative to the mouth of the burner.
  profile(torch,wood,[[0,-3.87],[.094,-3.84],[.128,-.52],[0,-.5]]);
  profile(torch,iron,[[0,-3.95],[.122,-3.84],[.122,-3.69],[.105,-3.63]]);
  profile(torch,bronze,[[.12,-1.13],[.19,-1.02],[.154,-.83],[.28,-.5],[.28,-.39]]);
  profile(torch,iron,[[.17,-.67],[.29,-.53],[.47,-.31],[.56,-.07],[.54,0],[.42,-.04]]);
  band(torch,brass,.18,-1.04,.023);
  band(torch,brass,.22,-.65,.03);
  band(torch,bronze,.47,-.31,.037);
  band(torch,brass,.55,-.044,.038);
  part(torch,new THREE.CylinderGeometry(.5,.4,.075,48),coal,-.055);
  const wrap = [];
  for (let i=0; i<=256; i++) {
    const phi = i*Math.PI/16;
    wrap.push(new THREE.Vector3(.128*Math.sin(phi),-3.48+i/224,.128*Math.cos(phi)));
  }
  part(torch,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wrap),256,.066,8),leather,0);
  for (const y of [-3.54,-2.27,-1.44]) band(torch,bronze,.139,y,.028);

  barrel.position.y = -1.07;
  profile(barrel,iron,[[0,-3.22],[1,-3.21],[1.04,-3.1],[1.04,-.09],[.99,0],[.88,-.06]]);
  for (const y of [-3.12,-2.48,-.56,-.1]) {
    band(barrel,bronze,1.04,y,.049);
    band(barrel,iron,1.04,y-.082,.042);
  }
  const rivets = new THREE.InstancedMesh(new THREE.SphereGeometry(.055,10,8),bronze,36);
  for (let i=0; i<36; i++) {
    const angle = Math.PI*i/9;
    rivets.setMatrixAt(i,new THREE.Matrix4().makeTranslation(1.04*Math.cos(angle),i<18 ? -.84 : -2.3,1.04*Math.sin(angle)));
  }
  barrel.add(rivets);
  part(barrel,new THREE.CylinderGeometry(.96,.9,.1,64),coal,-.079);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.89,.205,32,96),rim);
  scene.add(ring);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(180,180),new THREE.ShaderMaterial({
    uniforms: { light: { value: flame.position }, power: {value:1}, drum: {value:false} },
    vertexShader: `
      varying vec2 p;
      void main(){
        p = vec2(position.x,-position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform vec3 light;
      uniform float power;
      uniform bool drum;
      float hash(vec2 v) {
        vec3 q=fract(v.xyx*.1031);
        q+=dot(q,q.yzx+19.19);
        return fract((q.x+q.y)*q.z);
      }
      float grain(vec2 v) {
        vec2 i=floor(v), f=fract(v);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        float d=length(p-light.xz);
        float grit=grain(p*1.6)*.45+grain(p*5.)*.32+grain(p*21.)*.22+grain(p*83.)*.15;
        vec2 grid=p/2.5+.5;
        grid.x+=.5*mod(floor(grid.y),2.);
        vec2 seam=abs(fract(grid)-.5);
        float crack=smoothstep(.488,.5,max(seam.x,seam.y)+.009*(grit-.5));
        float shadow=drum ? mix(.07,1.,smoothstep(1.43,2.45,length(p))) : 1.;
        float lit=pow(max(.0,grit),1.65)*(1.-.58*crack)*power*shadow;
        vec3 c=vec3(.072,.059,.086)+vec3(.61,.274,.075)*lit/(1.+.063*d*d);
        gl_FragColor=vec4(mix(c,vec3(.071,.059,.086),smoothstep(5.,19.,d)),1.);
      }`,
  }));
  floor.position.y = -4.3;
  floor.rotation.x = -Math.PI/2;
  scene.add(floor);
  // Sparse, ballistic embers are independent of the grid resolution.
  const seeds = new Float32Array(3*144);
  for (let i=0; i<seeds.length; i++) seeds[i] = THREE.MathUtils.seededRandom(712+i);
  const points = new THREE.BufferGeometry();
  points.setAttribute('position',new THREE.BufferAttribute(seeds,3));
  const sparks = new THREE.Points(points,new THREE.ShaderMaterial({
    transparent:true, blending:THREE.AdditiveBlending, depthWrite:false,
    uniforms:{ time:{value:0}, source:{value:new THREE.Vector3()}, wind:{value:0}, fuel:{value:1} },
    vertexShader:`
      uniform float time,wind,fuel;
      uniform vec3 source;
      varying float a;
      void main() {
        float t=fract(position.x + time*(.39+.58*position.z));
        vec3 p=source+vec3((position.y-.5)*(.9+2.3*t)+.24*sin(t*8.+position.z*64.)+wind*t*3.,
          t*(2.+4.*position.z),.7*sin(27.*position.x)*t);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp((8.+21.*position.y)/-mv.z,1.,5.);
        a=(1.-t)*(.57+.43*sin(22.*t+position.y*223.))*fuel;
      }`,
    fragmentShader:`
      varying float a;
      void main(){gl_FragColor=vec4(1.,.71,.3,a*(1.-smoothstep(.07,.5,length(gl_PointCoord-.5))));}`,
  }));
  sparks.frustumCulled = false;
  sparks.renderOrder = 2;
  scene.add(sparks);
  return {
    scene,torch,barrel,ring,fill,flame,coal,floor,sparks,
    setWireframe(value: boolean) {
      for (const mat of [bronze,brass,iron,leather,wood,rim,coal]) mat.wireframe = value;
    },
    dispose() {
      const materials = new Set<THREE.Material>();
      scene.traverse(o => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          materials.add(o.material);
        }
      });
      rivets.dispose();
      materials.forEach(m=>m.dispose());
    },
  };
}
