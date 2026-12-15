#version 300 es
precision highp float;
uniform float ballY;
precision highp int;
uniform sampler2D stateMap, bedMap;
uniform vec3 sphere; // horizontal position, radius
uniform vec2 jet;
uniform float dt, dx, time, swell, feed;
uniform int axis; // -1 initializes a dry or flooded basin
uniform bool dry;
out vec4 result;

const float g=9.81;
struct Cell { vec4 q; float bed; };
Cell loadCell(ivec2 p){
  int n=textureSize(bedMap,0).x;
  ivec2 i=clamp(p,ivec2(0),ivec2(n-1));
  float bed=texelFetch(bedMap,i,0).r;
  vec2 d=(vec2(i)+.5)*dx-12.-sphere.xy;
  // The moving sphere removes a column of water without deleting its mass.
  float section=sqrt(max(0.,sphere.z*sphere.z-dot(d,d)));
  bed+=min(max(0.,-bed),max(0.,section-ballY));
  vec4 q=texelFetch(stateMap,i,0);
  if(axis==1) q.yz=q.zy;
  if(any(notEqual(p,i))) q.y=-q.y;
  return Cell(q,bed);
}

// q = (depth, normal discharge, tangent discharge, depth * foam).
// Hydrostatic reconstruction at the higher bed, plus the pressure difference
// on the centre-cell side, keeps a lake at rest over a non-flat bottom.
vec4 edge(Cell a, Cell b, float centre){
  float sill=max(a.bed,b.bed);
  float l=max(0.,a.q.x+(a.bed-sill)), r=max(0.,b.q.x+(b.bed-sill));
  vec4 A=a.q*(l/max(a.q.x,.00001)), B=b.q*(r/max(b.q.x,.00001));
  float u=A.y/max(l,.00001), v=B.y/max(r,.00001);
  float speed=max(abs(u)+sqrt(g*l),abs(v)+sqrt(g*r));
  vec4 f=.5*(A*u+B*v-speed*(B-A));
  f.y+=.25*g*(l*l+r*r-2.*centre*centre);
  return f;
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec2 x=gl_FragCoord.xy*dx-12.;
  Cell m=loadCell(p);
  if(axis<0){
    float eta=dry ? -3. : .19*cos(2.1*x.y+.12*x.x)*swell;
    float h=max(0.,eta-m.bed);
    result=vec4(h,0.,-h*eta*2.,0.);
    return;
  }
  ivec2 e=axis==0?ivec2(1,0):ivec2(0,1);
  Cell a=loadCell(p-e), b=loadCell(p+e);
  vec4 q=m.q+(dt/dx)*(edge(a,m,max(0.,m.q.x+min(0.,m.bed-a.bed)))-
                       edge(m,b,max(0.,m.q.x+min(0.,m.bed-b.bed))));
  if(axis==1) {
    q.yz=q.zy; // Return both discharges to world X,Z exactly once.
    // A wave paddle with a relaxation zone facing the open end of the bay.
    float phase=1.98*time+.08*x.x+.18*sin(x.x*.8)+.68*(x.y-9.);
    float crest=swell*(.36*sin(phase)+.095*sin(phase*2.-.8)+.065*sin(3.3*time-.33*x.x));
    float relax=smoothstep(7.5,11.9,x.y)*(1.-exp(-dt*5.));
    float pool=dry ? 0. : max(0.,crest-m.bed);
    q=mix(q,vec4(pool,0.,-pool*crest*2.48,0.),relax);
    float tap=dt*feed*exp(-dot(x-jet,x-jet)*3.7);
    q.x+=tap;
    q.w+=.25*tap;
    q.yz*=exp(-dt*(.17+.09/max(q.x,.065)));
  }
  float h=clamp(q.x,0.,3.8);
  if(h<.0008){result=vec4(0.);return;}
  vec2 velocity=q.yz/h;
  velocity*=min(1.,3.7/max(.001,length(velocity)));
  float compression=(a.q.y/max(a.q.x,.03)-b.q.y/max(b.q.x,.03))/(2.*dx);
  float rolling=max(0.,length(velocity)-.60*sqrt(g*h));
  float air=(dry?1.1:3.)*max(0.,compression-.36)+rolling*(dry ? .28 : 1.6);
  float spray=(1.-smoothstep(.1,.92,ballY))*exp(-abs(length(x-sphere.xy)-sphere.z)*6.);
  air+=spray*min(8.,length(velocity)*6.)*step(.1,sphere.z);
  float foam=clamp(q.w/h,0.,1.)*exp(-.4*dt);
  foam+=(1.-foam)*(1.-exp(-dt*air))*smoothstep(.004,.055,h);
  result=vec4(h,h*velocity,h*foam);
}
