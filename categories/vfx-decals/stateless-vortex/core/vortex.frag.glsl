#version 300 es
precision highp float;
precision highp int;

uniform sampler2D noiseTex;
uniform vec3 cameraPosition;
uniform int mode;
uniform float time, detail, opacity;
in vec2 ribbonUV;
in vec3 world, normalWS, edge;
in vec3 lighting;
flat in vec4 seed;
flat in float sheet;

layout(location=0) out vec4 color;
#ifndef DIRECT
uniform highp sampler2D sceneDepth;
uniform bool hasScene;
layout(location=1) out float opticalDepth;
#endif

void main() {
#ifndef DIRECT
    if (hasScene && gl_FragCoord.z > texelFetch(sceneDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
#else
    if (mode == 1 || mode == 2 || mode == 3) {
        vec3 line = smoothstep(vec3(0.), fwidth(edge) * 1.3, edge);
        float fill = min(line.x, min(line.y,line.z));
        vec3 tint = mix(vec3(.07,.68,.85), vec3(1.,.51,.14), sheet);
        color = vec4(mode == 3 ? vec3(ribbonUV,.15 + .65 * sheet) :
                     mix(vec3(.98),tint * (.6 + .4*ribbonUV.x),fill), 1.);
        return;
    }
#endif
    vec3 view = normalize(cameraPosition - world);
    vec3 n = normalize(normalWS);
    float facing = pow(abs(dot(view,n)),1.5);
    float mask = 1. - smoothstep(.36, .5, length(ribbonUV - .5));
    vec2 coord = ribbonUV * vec2(1., .20);
    vec2 drift = seed.xy - vec2(time * seed.z, 0.);
    float noise = .55 * texture(noiseTex, coord + drift).r
               + .30 * texture(noiseTex, coord*2. + drift).r
               + .15 * texture(noiseTex, coord*4. + drift).r;
    float smoke = mix(1., smoothstep(.32,.67,noise), detail);
    float alpha = opacity * mask * facing * smoke;
    vec3 tint = lighting * (.70 + .35 * seed.w + .32 * (smoke - .4));
#ifdef DIRECT
    if (mode == 4) tint = n * .5 + .5;
    if (mode == 5) tint = vec3(1.);
    color = vec4(tint,alpha);
#else
    // Both MRT attachments add. Summing log transmittance avoids indexed blending.
    float weight = alpha * exp2(clamp(8. - .85 / gl_FragCoord.w, -8., 4.));
    color = vec4(tint,1.) * weight;
    opticalDepth = -log(max(1. - alpha, .0001));
#endif
}
