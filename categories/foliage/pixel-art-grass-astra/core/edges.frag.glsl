#version 300 es
precision highp float;
uniform sampler2D uDepth,uSurface,uColor;
uniform mat4 viewMatrix;
uniform float uThreshold;
uniform bool uEdge;
uniform int uView;
out vec4 color;
const ivec2 off[4]=ivec2[4](ivec2(1,0),ivec2(0,1),ivec2(-1,0),ivec2(0,-1));
void main(){
  ivec2 xy=ivec2(gl_FragCoord.xy),limit=textureSize(uDepth,0)-1;
  vec3 c=texelFetch(uColor,xy,0).rgb;
  vec4 s=texelFetch(uSurface,xy,0);
  float d=texelFetch(uDepth,xy,0).r;
  float silhouette=0.,bevel=0.,shore=0.;
  if(s.a>.2){
    vec3 n=normalize(s.rgb*2.-1.);
    for(int i=0;i<4;i++){
      ivec2 q=clamp(xy+off[i],ivec2(0),limit);
      vec4 t=texelFetch(uSurface,q,0);
      float dz=texelFetch(uDepth,q,0).r-d;
      vec3 m=normalize(t.rgb*2.-1.);
      if(s.a>.5){
        // Only the near side owns a silhouette. Only the face nearer the
        // viewer owns a convex crease, even if the same edge is visited twice.
        if(dz>uThreshold && (t.a<.5 || dot(m,n)<.92 || dz>2.5*uThreshold))silhouette=1.;
        vec3 turn=mat3(viewMatrix)*(m-n);
        if(t.a>.5 && abs(dz)<uThreshold && dot(turn.xy,vec2(off[i]))>.28 && turn.z<-.002)bevel=1.;
      }else if(t.a<.2 && abs(dz)<uThreshold*1.35)shore=1.;
    }
  }
  if(uEdge && uView==0){
    c=mix(c,vec3(.705,.947,.863),.79*shore);
    c=mix(c,min(c*1.17+.16,vec3(1)),bevel);
    c=mix(c,c*vec3(.53,.57,.68),silhouette);
  }
  if(uView==4)c=vec3(silhouette,bevel,shore);
  color=vec4(c,1.);
}
