uniform vec3 historyPoints[16];
uniform vec4 param;
uniform float time;
varying vec3 tangentWS,world;
varying vec4 strand;
void main(){
  vec3 root=instanceMatrix[3].xyz;
  float h=position.y;
  float seed=fract(sin(dot(root.xz,vec2(14.27,33.81)))*7658.49);
  vec2 force=vec2(0.);
  float best=0.;
  for(int i=0;i<16;i++){
    vec2 delta=root.xz-historyPoints[i].xy;
    float age=time-historyPoints[i].z;
    float w=(1.-smoothstep(.0,param.z,age))*(1.-smoothstep(.0,1.,length(delta)/param.x));
    if(w>best){
      best=w;
      force=delta/max(.025,length(delta))*w*(1.+.13*sin(11.*age));
    }
  }
  vec2 wind=vec2(.27+.2*sin(root.z*2.+time+root.x),.17*cos(root.x*3.+time));
  vec2 v=wind+force*2.4;
  float a=min(length(v),1.5);
  vec2 dir=v/max(length(v),.001);
  float L=param.y*(.76+.32*seed);
  // Constant curvature arc, close to horizontal at full pressure.
  float theta=h*a;
  vec2 arc=dir*(1.-cos(theta))/max(a,.001);
  vec2 side=vec2(cos(seed*6.28),sin(seed*6.28));
  vec2 q=arc*L+force*h*.31+position.x*.086*(1.-h*h)*side;
  world=root+vec3(q.x,L*(a<.001?h:sin(theta)/a)*(1.-best*.63),q.y);
  tangentWS=normalize(vec3(dir.x*sin(theta),cos(theta),dir.y*sin(theta)));
  strand=vec4(h,best,force);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
