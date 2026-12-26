#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform vec2 uTexelSize;

out vec4 fragColor;

float perceptualLuma(vec3 hdr) {
  // Softly compress HDR before derivatives so bright emissives do not swamp geometric edges
  vec3 c = hdr / (1.0 + hdr);
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec2 d = uTexelSize;
  float tl = perceptualLuma(texture(uSceneColor, vUv + vec2(-d.x,  d.y)).rgb);
  float tc = perceptualLuma(texture(uSceneColor, vUv + vec2( 0.0,  d.y)).rgb);
  float tr = perceptualLuma(texture(uSceneColor, vUv + vec2( d.x,  d.y)).rgb);
  float ml = perceptualLuma(texture(uSceneColor, vUv + vec2(-d.x,  0.0)).rgb);
  float mr = perceptualLuma(texture(uSceneColor, vUv + vec2( d.x,  0.0)).rgb);
  float bl = perceptualLuma(texture(uSceneColor, vUv + vec2(-d.x, -d.y)).rgb);
  float bc = perceptualLuma(texture(uSceneColor, vUv + vec2( 0.0, -d.y)).rgb);
  float br = perceptualLuma(texture(uSceneColor, vUv + vec2( d.x, -d.y)).rgb);

  // Scharr 3x3 rotational-invariant spatial derivatives
  float gx = (-3.0 * tl - 10.0 * ml - 3.0 * bl + 3.0 * tr + 10.0 * mr + 3.0 * br) / 32.0;
  float gy = (-3.0 * bl - 10.0 * bc - 3.0 * br + 3.0 * tl + 10.0 * tc + 3.0 * tr) / 32.0;

  // Structure tensor components: Jxx, Jyy, Jxy, center luminance
  float lum = perceptualLuma(texture(uSceneColor, vUv).rgb);
  fragColor = vec4(gx * gx, gy * gy, gx * gy, lum);
}
