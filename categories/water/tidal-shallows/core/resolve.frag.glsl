#version 300 es
precision highp float;
uniform float ballY;
uniform sampler2D stateMap,bedMap,wakeMap;
uniform vec3 sphere;
uniform float dx;
out vec4 resolved;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec4 q=texelFetch(stateMap,p,0);
  float bed=texelFetch(bedMap,p,0).r;
  vec2 d=gl_FragCoord.xy*dx-12.-sphere.xy;
  bed+=min(max(0.,-bed),max(0.,sqrt(max(0.,sphere.z*sphere.z-dot(d,d)))-ballY));
  float ripple=texelFetch(wakeMap,p,0).x;
  float eta=bed+q.x+ripple*smoothstep(.04,.24,q.x);
  // Extend the free surface into dry neighbours. Otherwise interpolation
  // connects wet cells to the cliff top and forms a saw-toothed water wall.
  if(q.x<.009){
    float sum=0.,weight=0.;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
      ivec2 j=clamp(p+ivec2(x,y),ivec2(0),textureSize(bedMap,0)-1);
      float h=texelFetch(stateMap,j,0).r;
      if(h>.009){sum+=h+texelFetch(bedMap,j,0).r;weight+=1.;}
    }
    if(weight>0.) eta=min(eta,sum/weight);
  }
  resolved=vec4(eta,q.x,q.w/max(q.x,.006),length(q.yz)/max(q.x,.006));
}
