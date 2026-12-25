#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec2 aRibbonUV;       // x = t in [0, 1], y = side in {-1, +1}
in vec4 aRootPosLen;     // xyz = root pos (local), w = length ratio
in vec4 aRootNormSeed;   // xyz = surface normal (local), w = random seed [0, 1]
in vec4 aGuideIdx;       // g0, g1, g2, gClump
in vec4 aGuideW;         // w0, w1, clumpPull, tuftAo
in vec4 aColorMask;      // r = main, g = accent/cream/spots, b = pink/detail, a = eye/feature AO

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 cameraPosition;

uniform sampler2D uGuideTex; // RGBA32F, 256 wide, 5 rows per guide band
uniform vec2 uViewportPx;
uniform float uClumpAmount;
uniform float uWidthScale;
uniform float uDitherMode;

out float vT;
out float vSide;
out float vCoverage;
out float vViewZ;
out float vSeed;
out float vTuftAo;
out vec4 vColorMask;
out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec3 vWorldTan;

vec3 fetchGuideNode(int gIdx, int node) {
  int col = gIdx & 255;
  int row = (gIdx >> 8) * 5 + node;
  return texelFetch(uGuideTex, ivec2(col, row), 0).rgb;
}

void catmullRom(vec3 p0, vec3 p1, vec3 p2, vec3 p3, float u, out vec3 pos, out vec3 deriv) {
  float u2 = u * u;
  float u3 = u2 * u;
  pos = 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * u +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
  );
  deriv = 0.5 * (
    (-p0 + p2) +
    2.0 * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u +
    3.0 * (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u2
  );
}

void main() {
  float t = aRibbonUV.x;
  float side = aRibbonUV.y;
  vec3 rootPos = aRootPosLen.xyz;

  // Early Back-Hemisphere & Off-Screen Frustum Culling BEFORE any texelFetch!
  // Eliminates ~45% of strands in medium shot and ~75%+ during macro close-ups.
  vec4 worldRoot = modelMatrix * vec4(rootPos, 1.0);
  mat3 normalMat = mat3(modelMatrix);
  vec3 wNorm = normalize(normalMat * aRootNormSeed.xyz);
  vec3 viewToRoot = normalize(cameraPosition - worldRoot.xyz);
  if (dot(wNorm, viewToRoot) < -0.36) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vCoverage = 0.0;
    return;
  }

  vec4 rootClip = projectionMatrix * viewMatrix * worldRoot;
  if (rootClip.w > 0.0) {
    vec2 ndc = rootClip.xy / rootClip.w;
    if (abs(ndc.x) > 1.42 || abs(ndc.y) > 1.42) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vCoverage = 0.0;
      return;
    }
  }

  int g0 = int(aGuideIdx.x + 0.5);
  int g1 = int(aGuideIdx.y + 0.5);
  int g2 = int(aGuideIdx.z + 0.5);
  int gC = int(aGuideIdx.w + 0.5);

  float w0 = aGuideW.x;
  float w1 = aGuideW.y;
  float w2 = max(0.0, 1.0 - w0 - w1);

  // Determine active spline segment among 5 control nodes (0..4)
  float fSeg = clamp(t * 4.0, 0.0, 3.9999);
  int seg = int(floor(fSeg));
  float u = fSeg - float(seg);
  int k0 = max(seg - 1, 0);
  int k1 = seg;
  int k2 = min(seg + 1, 4);
  int k3 = min(seg + 2, 4);

  // Fetch root nodes once & avoid duplicate texelFetches when k0/k1 == 0 or k3 == k2
  vec3 r0 = fetchGuideNode(g0, 0);
  vec3 r1 = fetchGuideNode(g1, 0);
  vec3 r2 = fetchGuideNode(g2, 0);

  vec3 d0 = k0 == 0
    ? vec3(0.0)
    : (w0 * (fetchGuideNode(g0, k0) - r0) + w1 * (fetchGuideNode(g1, k0) - r1) + w2 * (fetchGuideNode(g2, k0) - r2));
  vec3 d1 = k1 == 0
    ? vec3(0.0)
    : (w0 * (fetchGuideNode(g0, k1) - r0) + w1 * (fetchGuideNode(g1, k1) - r1) + w2 * (fetchGuideNode(g2, k1) - r2));
  vec3 d2 = w0 * (fetchGuideNode(g0, k2) - r0) + w1 * (fetchGuideNode(g1, k2) - r1) + w2 * (fetchGuideNode(g2, k2) - r2);
  vec3 d3 = k3 == k2
    ? d2
    : (w0 * (fetchGuideNode(g0, k3) - r0) + w1 * (fetchGuideNode(g1, k3) - r1) + w2 * (fetchGuideNode(g2, k3) - r2));

  vec3 dispPos, dispDeriv;
  catmullRom(d0, d1, d2, d3, u, dispPos, dispDeriv);

  float lenRatio = aRootPosLen.w;
  vec3 rawPos = rootPos + dispPos * lenRatio;
  float clumpW = clamp(uClumpAmount * aGuideW.z * smoothstep(0.10, 0.92, t) * 0.72, 0.0, 0.72);

  vec3 clumpPull = vec3(0.0);
  vec3 clumpDeriv = dispDeriv * lenRatio;
  if (clumpW > 0.002) {
    vec3 c1 = fetchGuideNode(gC, k1);
    vec3 c0 = k0 == k1 ? c1 : fetchGuideNode(gC, k0);
    vec3 c2 = fetchGuideNode(gC, k2);
    vec3 c3 = k3 == k2 ? c2 : fetchGuideNode(gC, k3);
    vec3 clumpPos;
    catmullRom(c0, c1, c2, c3, u, clumpPos, clumpDeriv);
    vec3 toClump = clumpPos - rawPos;
    float toClumpLen = length(toClump);
    clumpPull = toClump * (min(toClumpLen, 0.068) / max(toClumpLen, 1e-4));
  }

  // Low-frequency single-arch procedural curl for silky organic flyaway softness
  float seed = aRootNormSeed.w;
  float a1 = seed * 6.2831853;
  float a2 = fract(seed * 13.37) * 6.2831853;
  float a3 = fract(seed * 29.71) * 6.2831853;
  float curlAmp = 0.020 * t * t * (1.0 - clumpW * 0.42);
  vec3 curlVec = vec3(
    sin(a1 + t * 2.1),
    cos(a2 + t * 1.9),
    sin(a3 - t * 2.2)
  ) * curlAmp;

  vec3 localPos = rawPos + clumpPull * clumpW + curlVec;
  vec3 localTan = normalize(mix(dispDeriv * lenRatio, clumpDeriv, clumpW * 0.45) + aRootNormSeed.xyz * 0.02);

  // Transform to world space
  vec3 wPos = (modelMatrix * vec4(localPos, 1.0)).xyz;
  vec3 wTan = normalize(normalMat * localTan);

  // Camera-facing ribbon expansion with sub-pixel minimum width AA compensation
  vec3 viewDir = normalize(cameraPosition - wPos);
  vec3 sideVec = cross(viewDir, wTan);
  float sideLen = length(sideVec);
  sideVec = sideLen > 1e-4 ? (sideVec / sideLen) : normalize(cross(wNorm, wTan));

  vec4 centerClip = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
  float baseHalfWidth = 0.0033 * uWidthScale * mix(1.0, 0.11, pow(t, 1.15));
  float pxPerWorld = uViewportPx.y * 0.5 * projectionMatrix[1][1] / max(centerClip.w, 0.05);
  float desiredPxHalf = baseHalfWidth * pxPerWorld;
  float minPxHalf = uDitherMode > 0.5 ? 0.72 : 1.24;
  float clampedPxHalf = max(desiredPxHalf, minPxHalf);
  float finalHalfWidth = clampedPxHalf / max(pxPerWorld, 1.0);

  wPos += sideVec * (side * finalHalfWidth);

  vec4 viewPos = viewMatrix * vec4(wPos, 1.0);
  gl_Position = projectionMatrix * viewPos;

  vT = t;
  vSide = side;
  vCoverage = clamp(desiredPxHalf / max(clampedPxHalf, 1e-4), 0.0, 1.0);
  vViewZ = -viewPos.z;
  vSeed = seed;
  vTuftAo = aGuideW.w;
  vColorMask = aColorMask;
  vWorldPos = wPos;
  vWorldNorm = wNorm;
  vWorldTan = wTan;
}
