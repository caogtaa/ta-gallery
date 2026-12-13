#version 300 es
#if !defined(GROUND) && !defined(FLOWERS) && !defined(GRASS)
#define GRASS 1
#endif
precision highp float;
uniform mat4 projectionMatrix, viewMatrix;
uniform float uViewportHeight, uMip, uBias, uWind, uTime, uHeight, uTilt;
uniform int uVariant, uSeason;
uniform highp sampler2D uPaint;
uniform vec4 uLod;
uniform vec2 uThinning;
in vec3 position;
#ifdef GRASS
in highp uint aBladeId;
uniform highp sampler2D uBlades;
flat out int vChannel;
flat out vec4 vPaint;
flat out float vSize;
out vec2 vUv;
#elif defined(FLOWERS)
in vec4 aRoot;
in vec3 aColor;
out vec3 vFlower;
#else
out vec2 vUv;
#endif
out vec4 vParams; // mip, autumn mix, thinning, eye distance

void main() {
#ifdef GRASS
  int i = int(aBladeId) * 2;
  int stride = textureSize(uBlades, 0).x;
  ivec2 coord = ivec2(i % stride, i / stride);
  vec4 aRoot = texelFetch(uBlades, coord, 0);
  vec4 shape = texelFetch(uBlades, coord + ivec2(1, 0), 0);
#endif
#ifdef GROUND
  vec3 root = position;
#else
  vec3 root = aRoot.xyz;
#endif
  vec4 eye = viewMatrix * vec4(root, 1.);
  float dist = length(eye.xyz);
  float lod = uLod.w * smoothstep(uLod.y, uLod.z, dist);
  vec2 uv = root.xz / 18. + vec2(.31,.64);
  // Filter at least six screen pixels. Widen the brush in the distance
  // so high-DPI displays also lose small patches near the horizon.
  float pixelsPerMeter = .5 * uViewportHeight * projectionMatrix[1][1] / max(.1, -eye.z);
  float brush = max(6. / pixelsPerMeter, .68 * smoothstep(6., 38., dist));
  float footprint = float(textureSize(uPaint, 0).x) / 18. * brush;
  float mip = uMip * clamp(log2(footprint) + uBias, 0., 8.);
  float band = .47*root.x - root.z + 1.8*sin(root.x*.53 + root.z*.32);
  float autumn = uSeason == 0 ? smoothstep(6., 10., band) : float(uSeason - 1);
  vParams = vec4(mip, autumn, lod, dist);
#ifdef GRASS
  float rank = float(aBladeId) * uLod.x;
  float cutoff = mix(1. + uThinning.y, uThinning.x, lod);
  float growth = rank < uThinning.x ? 1. : smoothstep(0., uThinning.y, cutoff - rank);
  float gust = sin(dot(root.xz, vec2(1.4,.7)) - uTime*2.4 + shape.y*.5);
  float angle = radians(uTilt) * shape.y + .085 * uWind * gust;
  vec2 axis = vec2(cos(angle), sin(angle));
  vec2 offset = vec2(position.x, (position.y - .23)*shape.w);
  float size = aRoot.w * uHeight * growth * (1. + .32*lod);
  vSize = size;
  // The card stays parallel to the image plane, including when looking down.
  // Lift the pivot slightly above the slope so overhead views retain coverage.
  eye.xyz += viewMatrix[1].xyz * (.075 * size);
  eye.xy += mat2(axis, -axis.y, axis.x) * offset * size;
  vUv = vec2(position.x * shape.z + .5, position.y);
  vChannel = uVariant == 0 ? int(shape.x) : uVariant - 1;
  vPaint = textureLod(uPaint, uv, mip);
#elif defined(FLOWERS)
  vec3 p = position * aRoot.w * .54;
  p.x += .07*uWind*sin(root.x - uTime*2.4)*position.y;
  eye += viewMatrix * vec4(p, 0.);
  vFlower = aColor;
#else
  vUv = uv;
#endif
  gl_Position = projectionMatrix * eye;
}
