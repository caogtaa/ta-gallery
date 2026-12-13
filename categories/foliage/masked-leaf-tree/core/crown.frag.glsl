#version 300 es
precision highp float;
in vec3 vNormal, vWorld, vLocal;
#ifndef BODY
in vec2 vUv;
uniform sampler2D uMask;
uniform float uTiling, uCutoff, uTransfer;
#endif
uniform vec3 uLight, uEye;
uniform float uGold, uPhase;
uniform int uView;
out vec4 fragColor;

void main() {
  vec3 edited = normalize(vNormal);
  vec3 n = edited;
  float variation = 0.;
#ifndef BODY
  vec3 plane = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  if (dot(edited,plane)<0.) plane=-plane;
  n = normalize(mix(plane, edited, uTransfer));
  vec2 uv = vUv*uTiling;
  float mask = texture(uMask,uv).r;
  if (uView==3) {
    fragColor = vec4(vec3(mask),1.);
    return;
  }
  if (mask < uCutoff) discard;
  variation = .031*sin(dot(fract(uv),vec2(11.,6.))) + .012;
#endif
  if (uView==4 || uView==5) {
    fragColor = vec4(.5+.5*(uView==4?n:edited),1.);
    return;
  }
  // Keep the lit lobes broad. The underside shifts to a cooler green.
  float key = dot(n,uLight);
  float hemi = n.y*.5+.5;
  float light = .48*hemi + .52*(.5+.5*key) + variation;
  light += .045*sin(uPhase*2.5+1.) + .035*sin(vLocal.x*4.+vLocal.z*3.+vLocal.y*5.);
  float bright = smoothstep(.40,.83,light);
  vec3 shade = mix(vec3(.135,.255,.047),vec3(.45,.25,.08),uGold);
  vec3 mid = mix(vec3(.45,.645,.095),vec3(.92,.54,.099),uGold);
  vec3 tip = mix(vec3(.87,.95,.255),vec3(1.,.87,.35),uGold);
  vec3 color = mix(shade,mid,smoothstep(.07,.46,light));
  color = mix(color,tip,bright);
  vec3 view = uEye-vWorld;
  float rim = pow(1.-abs(dot(normalize(view),n)),3.)*smoothstep(.12,.78,key);
  color += vec3(.16,.115,.03)*rim;
  color = mix(color,vec3(.72,.82,.90),.33*smoothstep(15.,48.,length(view)));
  fragColor = vec4(color,1.);
}
