#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D sceneColor, accumulation, attenuation;
uniform bool hasScene;
uniform vec3 background;
out vec4 color;

void main() {
    vec4 sum = texture(accumulation, uv);
    float transmission = exp(-texture(attenuation, uv).r);
    vec3 base = hasScene ? texture(sceneColor, uv).rgb : background;
    vec3 srgb = mix(12.92 * base, 1.055 * pow(base, vec3(1./2.4)) - .055, step(vec3(.0031308),base));
    color = vec4(mix(sum.rgb / max(sum.a,.00001), srgb, transmission), 1.);
}
