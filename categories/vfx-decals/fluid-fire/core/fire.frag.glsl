#version 300 es
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D uState, uGlow;
uniform int uView;
uniform float uBloom;
uniform bool uViolet;

float halo(float lod) {
    vec2 d = vec2(exp2(lod)*.43/float(textureSize(uGlow,0).x),0.);
    return .25*(textureLod(uGlow,vUv+d,lod).r + textureLod(uGlow,vUv-d,lod).r
               + textureLod(uGlow,vUv+d.yx,lod).r + textureLod(uGlow,vUv-d.yx,lod).r);
}
void main() {
    vec4 field = texture(uState,vUv);
    float h = field.z, soot = field.w;
    if (uView==1) {
        color = vec4(smoothstep(.08,.56,h), smoothstep(.32,.89,h),
                      smoothstep(.01,.23,h)-smoothstep(.2,.53,h)+smoothstep(.8,1.,h),1.);
        return;
    }
    if (uView==2) {
        vec2 v = field.xy;
#ifdef BYTE_GRID
        v = (v*255.-128.)/112.;
#endif
        color = vec4(.065+vec3(max(v.x,0.),max(v.y,0.),max(-v.x,0.)+max(-v.y,0.))*1.7,1.);
        return;
    }
    vec2 edge = min(vUv,1.-vUv);
    float fade = smoothstep(0.,.085,min(edge.x,edge.y));
    float glow = (.45*halo(.6)+.67*halo(1.9)+.97*halo(3.25))*uBloom;
    vec3 tint = mix(vec3(.76,.165,.032),vec3(1.,.63,.12),smoothstep(.10,.55,h));
    tint = mix(tint,vec3(1.,.955,.63),smoothstep(.43,.75,h));
    if (uViolet) tint = mix(vec3(.39,.18,.92),vec3(1.,.57,.29),smoothstep(.03,.53,h));
    tint = mix(tint,vec3(1.,.995,.92),smoothstep(.71,.96,h));
    float burn = smoothstep(.045,.245,h);
    float smoke = smoothstep(.09,.56,soot)*.58*(1.-burn);
    vec3 rgb = tint*burn + vec3(.30,.255,.25)*smoke;
    rgb += sqrt(glow)*vec3(.66,.337,.113)*(1.-.91*burn);
    color = vec4(rgb, burn+smoke)*fade;
}
