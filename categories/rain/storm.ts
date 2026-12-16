import * as T from 'three';
import { makeCourt } from './court';
// Low-cost wet backdrop for character and transition studies. No additional reflection pass.
export function stormCourt(light: T.Vector3) {
  const court = makeCourt(light);
  const floor = new T.ShaderMaterial({
    vertexShader:
      'varying vec3 p; void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 p;
 float hash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+31.7);return fract((q.x+q.y)*q.z);}
 void main(){
  vec2 tile=p.xz/vec2(1.5,.9);tile.x+=mod(floor(tile.y),2.)*.5;
  vec2 d=abs(fract(tile)-.5);
  float grain=hash(floor(p.xz*vec2(11.,62.)))-.5;
  float seam=smoothstep(.476,.5,max(d.x,d.y));
  float gloss=.65+.35*hash(floor(tile));
  vec3 c=mix(vec3(.08,.16,.245),vec3(.23,.36,.44),gloss*.6+grain*.2);
  vec3 ray=reflect(normalize(p-cameraPosition),vec3(0,1,0));
  vec2 spot=p.xz+ray.xz*1.12/max(.08,ray.y);
  vec2 offset=vec2(abs(spot.x)-3.22+grain*.46,mod(spot.y-9.+2.15,4.3)-2.15);
  c+=vec3(.83,.38,.11)*exp(-dot(offset,offset)*2.)*gloss;
  c*=1.-.49*seam;
  gl_FragColor=vec4(mix(c,vec3(.39,.59,.7),smoothstep(6.,31.,length(p-cameraPosition))),1.);
 }`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(160, 160).rotateX(-Math.PI / 2), floor);
  mesh.name = 'Wet stone';
  court.group.add(mesh);
  return {
    ...court,
    floor,
    dispose() {
      mesh.geometry.dispose();
      floor.dispose();
      court.dispose();
    },
  };
}
