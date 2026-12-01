#version 300 es
// ============================================================================
// TA Gallery — Zero-Discard Instanced Bezier Grass Blades Vertex Shader
// Reference: Ghost of Tsushima (GDC 2021) / Zelda: BotW Procedural Grass
//
// Features:
//   - Arc-length-preserving Quadratic Bezier blade bend (never stretches in wind!)
//   - Analytical Bezier tangent -> true surface normal + rounded cross-section curvature
//   - View-space edge-on thickening (prevents razor-thin blade aliasing collapse)
//   - Dual-frequency rolling wind gust waves with silver wind-crest sheen output
// ============================================================================
precision highp float;

in vec2 aBladeCoord;     // x = side (-1..+1), y = height parameter t (0=root .. 1=tip)
in vec4 aInstancePosYaw; // xyz = root worldPos, w = base yaw radians
in vec4 aInstanceParams; // x = height, y = baseWidth, z = baseLean, w = colorTint [0..1]

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCameraPos;
uniform float uTime;
uniform float uWindStrength;   // Default 0.75
uniform float uBladeCurvature; // Default 0.55
uniform float uViewThickening; // 1.0 = ON, 0.0 = OFF (exposes edge-on needle collapse)

out vec3 vWorldPos;
out vec3 vWorldNormal;
out float vHeightT;
out float vTint;
out float vWindCrest;

vec2 blendDir2DSafe(vec2 a, vec2 b, float t) {
  float ang = atan(a.x * b.y - a.y * b.x, clamp(dot(a, b), -1.0, 1.0));
  float s = sin(ang * t);
  float c = cos(ang * t);
  return vec2(a.x * c - a.y * s, a.x * s + a.y * c);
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

  // Distance height fade near outer meadow edge so grass merges seamlessly into far hillside
  float camDist = length(uCameraPos.xz - rootPos.xz);
  float farScale = 1.0 - smoothstep(26.0, 38.0, camDist);
  if (farScale <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vWorldPos = rootPos;
    vWorldNormal = vec3(0.0, 1.0, 0.0);
    vHeightT = t;
    vTint = tint;
    vWindCrest = 0.0;
    return;
  }
  bladeH *= farScale;
  bladeW *= farScale;

  // Rolling macro gust wave + high-frequency secondary flutter
  vec2 windDir = normalize(vec2(0.82, 0.57));
  vec2 perpDir = vec2(-windDir.y, windDir.x);
  float gustPhase = dot(rootPos.xz, windDir) * 0.30 - uTime * 2.25;
  float macroGust = sin(gustPhase) * 0.5 + 0.5;
  float ripple = sin(dot(rootPos.xz, perpDir) * 0.62 - uTime * 3.6 + tint * 6.2831) * 0.28;
  float flutter = sin(uTime * 6.5 + rootPos.x * 2.1 + rootPos.z * 1.7) * 0.12;

  float windMag = (macroGust * 0.85 + ripple + flutter) * uWindStrength;
  float windCrest = clamp(macroGust * uWindStrength, 0.0, 1.2);

  // Local blade yaw aligned smoothly via shortest-arc rotation (immune to antiparallel NaN!)
  vec2 baseFwd = vec2(cos(yaw), sin(yaw));
  vec2 bendDir = blendDir2DSafe(baseFwd, windDir, clamp(uWindStrength * 0.52, 0.0, 0.75));
  vec2 bladeRightXZ = vec2(-bendDir.y, bendDir.x);

  // Arc-length-preserving pitch angle & unit-height tangent
  float bendAngle = clamp(baseLean * uBladeCurvature + windMag * 0.72, 0.05, 1.28);
  float sinA = sin(bendAngle);
  float cosA = cos(bendAngle);

  vec2 p1u = vec2(sinA * 0.32, max(cosA * 0.62, 0.42));
  vec2 p2u = vec2(sinA, cosA);

  float omt = 1.0 - t;
  vec2 bezPos = (2.0 * omt * t * p1u + (t * t) * p2u) * bladeH;
  vec2 bezTan = 2.0 * omt * p1u + 2.0 * t * (p2u - p1u);
  vec2 bezNorm2D = normalize(vec2(-bezTan.y, bezTan.x));

  // Tapered width profile from root (1.0) to sharp pointed tip (0.0)
  float taper = (t >= 0.999) ? 0.0 : (1.0 - pow(max(t, 1e-4), 1.35));

  // View-space edge-on thickening (zero-delta NaN safe)
  vec2 camDelta = uCameraPos.xz - rootPos.xz;
  float camDeltaLen = length(camDelta);
  vec2 toCamXZ = (camDeltaLen > 1e-4) ? (camDelta / camDeltaLen) : vec2(1.0, 0.0);
  float edgeOn = 1.0 - abs(dot(bendDir, toCamXZ));
  float thicken = 1.0 + edgeOn * 1.45 * uViewThickening;
  float halfWidth = bladeW * 0.5 * taper * thicken;

  // Assemble world position
  vec3 spineOffset = vec3(bendDir.x * bezPos.x, bezPos.y, bendDir.y * bezPos.x);
  vec3 rightVec = vec3(bladeRightXZ.x, 0.0, bladeRightXZ.y);
  vec3 wp = rootPos + spineOffset + rightVec * (side * halfWidth);

  // Analytical world normal + rounded cross-section curvature across blade width (±30°)
  vec3 baseNormal = normalize(vec3(bendDir.x * bezNorm2D.x, bezNorm2D.y, bendDir.y * bezNorm2D.x));
  vec3 curvedNormal = normalize(baseNormal + rightVec * (side * 0.52));

  vWorldPos = wp;
  vWorldNormal = curvedNormal;
  vHeightT = t;
  vTint = tint;
  vWindCrest = windCrest;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
