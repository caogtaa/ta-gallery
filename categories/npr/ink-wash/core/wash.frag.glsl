#version 300 es
precision highp float;
in vec3 vP,vN;
in float vDistance;
uniform sampler2D uBrush,uRamp;
uniform vec3 uLight;
uniform float uGrain,uBias,uBlur,uMist,uPaper;
uniform int uView;
out vec4 color;

// One-dimensional Gaussian along the tonal axis. Paper-white highlights
// stay crisp across a silhouette because the taps never cross surfaces.
float ramp(float t){
  float d=.032*uBlur;
  float ink=texture(uRamp,vec2(t,.5)).r*.40262;
  ink+=(texture(uRamp,vec2(t+d,.5)).r+texture(uRamp,vec2(t-d,.5)).r)*.2442;
  ink+=(texture(uRamp,vec2(t+d*2.,.5)).r+texture(uRamp,vec2(t-d*2.,.5)).r)*.05449;
  return ink;
}
void main(){
  vec3 n=normalize(vN);
  vec3 w=n*n; w*=w; w/=max(dot(w,vec3(1)),.0001);
  // Object-space projection prevents a turning camera from sliding the wash.
  vec3 p=vP*vec3(.194,.074,.194);
  vec3 a=texture(uBrush,p.zy).rgb*w.x+texture(uBrush,p.xz).rgb*w.y+texture(uBrush,p.xy).rgb*w.z;
  vec2 st=vec2(vP.x+.51*vP.z,vP.y)*vec2(.119,.062)+.067*(a.rb-.5);
  vec3 b=texture(uBrush,st).rgb;
  float grain=dot(a-.5,vec3(.49,.34,.33))+.44*(b.g-.5);
  float light=.5+.5*dot(n,uLight);
  float t=light+uBias+grain*uGrain;
  float ink=ramp(t);
  float fog=clamp(uMist*(.81*smoothstep(11.,43.,vDistance)+.26*(1.-smoothstep(.0,2.2,vP.y))),0.,.95);
  float fiber=texture(uBrush,gl_FragCoord.xy/512.).a-.5;
  vec3 paper=vec3(.987,.981,.955)+uPaper*(fiber*.025+.024*(a.r-.5));
  vec3 c=mix(paper,vec3(.075,.091,.102),ink*(1.-fog));
  if(uView==1)c=vec3(light);
  if(uView==2)c=vec3(.5+grain);
  if(uView==3)c=vec3(1.-ink);
  if(uView==4)c=paper;
  color=vec4(c,1.);
}
