#version 300 es
#ifndef WATER
#define WATER 1
#endif
precision highp float;
in vec3 world, surfaceNormal;
centroid in vec4 fluid;
in vec2 bank;
uniform vec3 cameraPosition, light;
uniform float clock, strength;
uniform int view;
uniform sampler2D waves;
out vec4 color;

vec2 flowWaves() {
    float t = fract(clock/1.6);
    float other = fract(t+.5);
    vec2 uv = world.xz/4.;
    vec2 shift = fluid.gb*1.6/4.;
    vec2 a = texture(waves,uv-(t-.5)*shift).rg;
    vec2 b = texture(waves,uv+.5-(other-.5)*shift).rg;
    return mix(b,a,1.-abs(2.*t-1.))*2.-1.;
}

void main() {
    float alpha = 1.;
    vec3 c;
#if WATER
    alpha = smoothstep(0.,.10,fluid.r);
    if (alpha < 1./255.) discard;
    vec2 ripples = flowWaves() * strength * (.12+.16*min(1.,length(fluid.gb)));
    vec3 n = normalize(surfaceNormal+vec3(ripples.x,0.,ripples.y));
    vec3 eye = normalize(cameraPosition-world);
    float spec = pow(max(0.,dot(n,normalize(light+eye))),96.);
    float fresnel = pow(1.-clamp(dot(eye,n),0.,1.),4.);
    vec3 water = mix(vec3(.40,.83,.69),vec3(.015,.26,.36),1.-exp(-fluid.r*3.6));
    c = water*(.56+.53*max(0.,dot(n,light)));
    c = mix(c,vec3(.76,.88,.98),.08+.76*fresnel) + spec*.76;
    c = mix(c,vec3(.91,.99,1.),smoothstep(.24,.98,fluid.a)*.66);
    if (view==1) c=vec3(.05,.34,.84)*min(1.,fluid.x*1.9);
    if (view==2) c=vec3(.5+fluid.gb*.4,.12+length(fluid.gb)*.55);
    if (view==4) { c=vec3(.08,.86,1.); alpha=1.; }
    if (view==5) c=.5+.5*normalize(surfaceNormal);
#else
    vec3 n = normalize(surfaceNormal);
    float l = .58+.42*dot(n,light);
    float grain = texture(waves,world.xz*.42).r;
    c = mix(vec3(.72,.54,.32),mix(vec3(.2,.39,.19),vec3(.7,.75,.27),bank.y),smoothstep(.13,.29,bank.x));
    c = mix(c,vec3(.5,.45,.38),smoothstep(.47,.78,bank.x))*l*(.88+.24*grain);
    if (view==3) c=vec3(bank.x);
#endif
    float fog = view==0 ? smoothstep(15.,34.,length(cameraPosition-world)) : 0.;
    color=vec4(mix(c,vec3(.73,.81,.85),fog),alpha);
}
