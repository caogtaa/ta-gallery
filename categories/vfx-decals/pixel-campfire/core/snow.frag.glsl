#version 300 es
precision highp float;

in float vSnowDepth;
in float vSnowAlpha;

uniform sampler2D uSceneDepth;
uniform vec2 uLowResSize;

out vec4 fragColor;

void main() {
  vec2 screenUv = gl_FragCoord.xy / uLowResSize;
  float sceneDepth = texture(uSceneDepth, screenUv).r;
  if (vSnowDepth > sceneDepth + 0.0005) {
    discard;
  }
  // Crisp cool snow-white pixel in linear space
  fragColor = vec4(vec3(0.46, 0.58, 0.82), vSnowAlpha);
}
