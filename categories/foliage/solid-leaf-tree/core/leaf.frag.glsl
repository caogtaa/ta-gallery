#version 300 es
precision highp float;
in vec3 vWorld, vField, vDetail;
uniform vec3 uLight, cameraPosition;
uniform float uTransfer, uWarmth, uSoftness;
uniform int uView;
out vec4 fragColor;

void main(){
  vec3 facet=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  vec3 field=normalize(vField);
  vec3 N=mix(facet,field,uTransfer);
  N=dot(N,N)<.00001?field:normalize(N);
  vec3 V=normalize(cameraPosition-vWorld);
  float nl=dot(N,uLight);
  float tip=vDetail.x, tone=vDetail.y, ao=vDetail.z;
  float value=nl*.46+.58+.173*N.y+.095*(tone-.5)+.045*(tip-.4);
  vec3 shade=vec3(.037,.307,.292);
  vec3 mid=vec3(.16,.647,.368);
  vec3 sun=vec3(.673,.923,.32);
  vec3 color=mix(shade,mid,smoothstep(.29-uSoftness,.29+uSoftness,value));
  color=mix(color,sun,smoothstep(.67-uSoftness,.67+uSoftness,value));
  color=mix(color,vec3(.98,.968,.519),smoothstep(.89,1.16,value)*.82);
  color*=ao*(.86+.19*tone+.058*tip);

  // Thin outer leaves glow towards the viewer when the sun is behind them.
  float alignment=smoothstep(.03,.9,dot(-uLight,V));
  float back=1.-smoothstep(-.32,.46,nl);
  float edge=1.-smoothstep(.05,.92,abs(dot(field,V)));
  // Favour the rim facing the projected sun, leaving the underside cool.
  float towardSun=dot(field,uLight-V*dot(uLight,V));
  float facing=mix(.14,1.,smoothstep(-.31,.24,towardSun));
  float transmission=alignment*back*(.13+.87*edge)*(.32+.68*tip)*ao*facing;
  vec3 warm=vec3(1.16,.403,.045)*transmission*uWarmth;
  color+=warm;
  float fog=smoothstep(13.,38.,distance(cameraPosition,vWorld));
  color=mix(color,vec3(.78,.88,.94),fog*.72);
  if(uView==1)color=facet*.5+.5;
  if(uView==2)color=N*.5+.5;
  if(uView==3)color=warm;
  fragColor=vec4(color,1.);
}
