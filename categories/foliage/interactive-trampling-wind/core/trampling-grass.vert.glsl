#version 300 es
// ============================================================================
// TA Gallery — Interactive Trampling & Wind Grass Vertex Shader
// NaN-safe shortest-arc direction blending, unit-height Bezier normals,
// window-edge trail fade (prevents border smear), and arc-length-preserving bend!
// ============================================================================
precision highp float;

in vec2 aBladeCoord;     // x = side (-1..+1), y = height parameter t (0..1)
in vec4 aInstancePosYaw; // xyz = root worldPos, w = yaw
in vec4 aInstanceParams; // x = height, y = width, z = baseLean, w = tint

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uTrailMap;

uniform vec3 uCameraPos;
uniform float uTime;
uniform float uWorldSize;
uniform float uWindStrength;
uniform float uUseFloatTrail; // 1.0 = RGBA16F signed, 0.0 = RGBA8 [0..1]
uniform int uInteractMode;    // 0 = Persistent Trail RT, 1 = Zero-RT Analytic Spheres
uniform vec4 uColliderA;      // (worldX, worldZ, radius, active)
uniform vec4 uColliderB;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out float vHeightT;
out float vTint;
out float vCrush;
out vec2 vTrailBend;

// Shortest-arc 2D direction interpolation: immune to antiparallel mix(a, -a, 0.5) == 0 NaN!
vec2 blendDir2DSafe(vec2 a, vec2 b, float t) {
  float ang = atan(a.x * b.y - a.y * b.x, clamp(dot(a, b), -1.0, 1.0));
  float s = sin(ang * t);
  float c = cos(ang * t);
  return vec2(a.x * c - a.y * s, a.x * s + a.y * c);
}

void evalAnalyticCollider(vec2 rootXZ, vec4 col, inout vec2 weightedDir, inout float crushAcc) {
  if (col.w < 0.5) return;
  vec2 d = rootXZ - col.xy;
  float dist = length(d);
  float r = max(col.z, 0.25);
  float inf = 1.0 - smoothstep(r * 0.28, r * 1.45, dist);
  if (inf > 0.001) {
    vec2 push = (dist > 1e-4) ? (d / dist) : vec2(1.0, 0.0);
    weightedDir += push * inf;
    crushAcc = max(crushAcc, inf);
  }
}

void main() {
  vec3 rootPos = aInstancePosYaw.xyz;
  float yaw = aInstancePosYaw.w;
  float bladeH = aInstanceParams.x;
  float bladeW = aInstanceParams.y;
  float baseLean = aInstanceParams.z;
  float tint = aInstanceParams.w;

  float side = aBladeCoord.x;
  float t = clamp(aBladeCoord.y, 0.0, 1.0);

  float camDist = length(uCameraPos.xz - rootPos.xz);
  float distFade = 1.0 - smoothstep(26.0, 38.0, camDist);
  if (distFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vWorldPos = rootPos;
    vWorldNormal = vec3(0.0, 1.0, 0.0);
    vHeightT = t;
    vTint = tint;
    vCrush = 0.0;
    vTrailBend = vec2(0.0);
    return;
  }
  bladeH *= distFade;
  bladeW *= distFade;

  // 1. Sample interaction crush & crush-weighted bend vector (with sliding-window border fade!)
  vec2 weightedDir = vec2(0.0);
  float crush = 0.0;

  if (uInteractMode == 0) {
    vec2 trailUv = (rootPos.xz / uWorldSize) + 0.5;
    vec2 edgeDist = min(trailUv, vec2(1.0) - trailUv);
    float inWin = smoothstep(0.0, 0.06, min(edgeDist.x, edgeDist.y));
    if (inWin > 0.001) {
      vec4 trail = textureLod(uTrailMap, clamp(trailUv, vec2(0.0), vec2(1.0)), 0.0);
      crush = trail.b * inWin;
      vec2 rawDir = (uUseFloatTrail > 0.5)
        ? ((crush > 0.002) ? trail.rg : vec2(0.0))
        : ((crush > 0.005) ? (trail.rg * 2.0 - 1.0) : vec2(0.0));
      weightedDir = rawDir * crush;
    }
    evalAnalyticCollider(rootPos.xz, uColliderA, weightedDir, crush);
    evalAnalyticCollider(rootPos.xz, uColliderB, weightedDir, crush);
  } else {
    evalAnalyticCollider(rootPos.xz, uColliderA, weightedDir, crush);
    evalAnalyticCollider(rootPos.xz, uColliderB, weightedDir, crush);
  }

  float tLen = length(weightedDir);
  vec2 trampleDir = (tLen > 1e-4) ? (weightedDir / tLen) : vec2(0.0);

  // 2. Ambient rolling wind wave (damped cleanly when grass is trampled flat!)
  vec2 windDir = normalize(vec2(0.82, 0.57));
  float gust = sin(dot(rootPos.xz, windDir) * 0.30 - uTime * 2.25) * 0.5 + 0.5;
  float flutter = sin(uTime * 5.8 + rootPos.x * 2.0 + rootPos.z * 1.6) * 0.14;
  float windMag = (gust * 0.85 + flutter) * uWindStrength * (1.0 - crush * 0.85);

  // 3. Shortest-arc direction blend (immune to antiparallel wind/footstep NaN spikes!)
  vec2 baseFwd = vec2(cos(yaw), sin(yaw));
  vec2 windBendDir = blendDir2DSafe(baseFwd, windDir, clamp(uWindStrength * 0.5, 0.0, 0.72));
  vec2 bendDir = (crush > 0.01 && tLen > 1e-4)
    ? blendDir2DSafe(windBendDir, trampleDir, smoothstep(0.02, 0.35, crush))
    : windBendDir;
  // Right-Handed WebGL2 right vector (in Unity Left-Handed CW blade mesh, flip to (bendDir.y, -bendDir.x)!)
  vec2 bladeRightXZ = vec2(-bendDir.y, bendDir.x);

  // 4. Strictly arc-length-preserving pitch angle & unit-height tangent (zero-bladeH NaN-safe!)
  float windAngle = baseLean * 0.52 + windMag * 0.68;
  float crushAngle = 1.42 * smoothstep(0.0, 0.92, crush);
  float bendAngle = clamp(max(windAngle, crushAngle), 0.05, 1.44);
  float sinA = sin(bendAngle);
  float cosA = cos(bendAngle);

  vec2 p1u = vec2(sinA * 0.38, max(cosA * 0.60, 0.12));
  vec2 p2u = vec2(sinA, max(cosA, 0.06));
  float omt = 1.0 - t;
  vec2 bezPos = (2.0 * omt * t * p1u + (t * t) * p2u) * bladeH;
  vec2 bezTan = 2.0 * omt * p1u + 2.0 * t * (p2u - p1u);
  vec2 bezNorm2D = normalize(vec2(-bezTan.y, bezTan.x));

  float taper = (t >= 0.999) ? 0.0 : (1.0 - pow(max(t, 1e-4), 1.35));
  vec2 camDelta = uCameraPos.xz - rootPos.xz;
  float camDeltaLen = length(camDelta);
  vec2 toCamXZ = (camDeltaLen > 1e-4) ? (camDelta / camDeltaLen) : vec2(1.0, 0.0);
  float thicken = 1.0 + (1.0 - abs(dot(bendDir, toCamXZ))) * 1.4;
  float halfWidth = bladeW * 0.5 * taper * thicken;

  vec3 spineOffset = vec3(bendDir.x * bezPos.x, bezPos.y, bendDir.y * bezPos.x);
  vec3 rightVec = vec3(bladeRightXZ.x, 0.0, bladeRightXZ.y);
  vec3 wp = rootPos + spineOffset + rightVec * (side * halfWidth);

  vec3 baseNormal = normalize(vec3(bendDir.x * bezNorm2D.x, bezNorm2D.y, bendDir.y * bezNorm2D.x));
  vec3 curvedNormal = normalize(baseNormal + rightVec * (side * 0.5));

  vWorldPos = wp;
  vWorldNormal = curvedNormal;
  vHeightT = t;
  vTint = tint;
  vCrush = crush;
  vTrailBend = trampleDir;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
