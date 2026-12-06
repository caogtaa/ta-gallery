#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uLowResColor; // LinearFilter enabled for t3ssel8r texel-space sharp-bilinear AA!
uniform sampler2D uLowResDepth; // NearestFilter hardware depth for crisp 1-texel depth outlines
uniform vec2 uLowResSize;       // Padded low-res RT dimensions (e.g. 322x182)
uniform vec2 uSubpixelOffset;   // Residual fractional sub-texel camera snap error in UV units (for silky smooth scrolling!)
uniform float uNear;
uniform float uFar;
uniform int uIsOrtho;
uniform int uSharpAA;           // 1 = t3ssel8r texel-space box-filter AA, 0 = raw nearest-neighbor
uniform int uEnableOutlines;    // 1 = 1-texel depth silhouette outline + sunlit edge highlight

out vec4 fragColor;

float linearizeDepth(float rawDepth) {
  if (uIsOrtho == 1) {
    return mix(uNear, uFar, rawDepth);
  }
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

// t3ssel8r / Cole's Texel-Space Sharp-Bilinear Filter:
// Keeps texel interiors 100% crisp while softly anti-aliasing ONLY the 1-native-pixel seam between texels!
// Dramatically tames diagonal pixel crawl when rotating a 3D camera in low-resolution pixel art.
vec2 computeSharpTexelUv(vec2 uv, vec2 texSize) {
  vec2 tx = uv * texSize;
  vec2 boxSize = clamp(fwidth(tx), vec2(1e-4), vec2(1.0));
  vec2 txFrac = fract(tx - 0.5);
  vec2 txOffset = clamp((txFrac - 0.5) / boxSize + 0.5, 0.0, 1.0);
  return (floor(tx - 0.5) + 0.5 + txOffset) / texSize;
}

void main() {
  // Remap screen [0..1] inside the +2 texel padded RT and apply sub-pixel error compensation
  vec2 innerScale = (uLowResSize - vec2(2.0)) / uLowResSize;
  vec2 baseUv = vUv * innerScale + vec2(1.0) / uLowResSize + uSubpixelOffset;
  baseUv = clamp(baseUv, vec2(0.5) / uLowResSize, vec2(1.0) - vec2(0.5) / uLowResSize);

  vec2 sampleUv = (uSharpAA == 1)
    ? computeSharpTexelUv(baseUv, uLowResSize)
    : (floor(baseUv * uLowResSize) + 0.5) / uLowResSize;

  vec3 col = texture(uLowResColor, sampleUv).rgb;

  if (uEnableOutlines == 1) {
    // 4-neighbor cross depth edge detection at low-res texel spacing (t3ssel8r Imgur qwhbHQq style)
    vec2 snapUv = (floor(baseUv * uLowResSize) + 0.5) / uLowResSize;
    vec2 px = vec2(1.0) / uLowResSize;

    float dC = linearizeDepth(texture(uLowResDepth, snapUv).r);
    float dL = linearizeDepth(texture(uLowResDepth, snapUv - vec2(px.x, 0.0)).r);
    float dR = linearizeDepth(texture(uLowResDepth, snapUv + vec2(px.x, 0.0)).r);
    float dD = linearizeDepth(texture(uLowResDepth, snapUv - vec2(0.0, px.y)).r);
    float dU = linearizeDepth(texture(uLowResDepth, snapUv + vec2(0.0, px.y)).r);

    // Silhouette dark rim where a foreground pixel sits in front of a significantly deeper neighbor
    float depthThresh = (uIsOrtho == 1) ? 1.15 : max(0.65, dC * 0.065);
    float silMax = max(max(dL - dC, dR - dC), max(dD - dC, dU - dC));
    float silhouette = smoothstep(depthThresh, depthThresh * 1.9, silMax);

    // Subtle bright bevel highlight on top/left facing ridges (classic pixel-art readability boost!)
    float topRidge = smoothstep(depthThresh * 0.45, depthThresh * 1.2, (dU - dC) + (dL - dC) * 0.5);

    col = mix(col, col * vec3(0.42, 0.50, 0.58), silhouette * 0.62);
    col += vec3(0.08, 0.10, 0.06) * topRidge * (1.0 - silhouette) * 0.45;
  }

  // Output crisp sRGB (low-res color pass already shaded in sRGB-tuned pixel palette)
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
