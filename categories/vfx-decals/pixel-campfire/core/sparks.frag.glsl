#version 300 es
precision highp float;

flat in vec3 vSparkColor;
in float vSparkDepth;

uniform sampler2D uSceneDepth;
uniform vec2 uLowResSize;

out vec4 fragColor;

void main() {
  vec2 screenUv = gl_FragCoord.xy / uLowResSize;
  float sceneDepth = texture(uSceneDepth, screenUv).r;
  if (vSparkDepth > sceneDepth + 0.0005) {
    discard;
  }
  fragColor = vec4(vSparkColor, 1.0);
}
