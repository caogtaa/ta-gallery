precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;
in float aSplatIdx;

uniform sampler2D uTexPosOp;
uniform sampler2D uTexCovA;
uniform sampler2D uTexCovB;
uniform sampler2D uTexColorNormZ;
uniform int uTexWidth;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uViewport;
uniform vec3 uCamPos;
uniform float uSplatScale;
uniform float uShrinkView;

out vec2 vLocal;
out vec3 vWorldPos;
out vec3 vNormalW;
out vec3 vBaseColor;
out float vOpacity;

void main() {
  int idx = int(aSplatIdx + 0.5);
  ivec2 tc = ivec2(idx % uTexWidth, idx / uTexWidth);

  vec4 posOp = texelFetch(uTexPosOp, tc, 0);
  if (posOp.w < 0.015) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vLocal = vec2(9.0);
    vOpacity = 0.0;
    return;
  }

  vec3 centerW = posOp.xyz;
  vec4 viewPos = viewMatrix * vec4(centerW, 1.0);
  if (viewPos.z > -0.15) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vLocal = vec2(9.0);
    vOpacity = 0.0;
    return;
  }

  vec4 covA = texelFetch(uTexCovA, tc, 0);
  vec4 covB = texelFetch(uTexCovB, tc, 0);
  vec4 colNz = texelFetch(uTexColorNormZ, tc, 0);

  // Shrink kernel cleanly in Diagnostic Mode 5 to expose individual real trained 3D Gaussian ellipsoids
  float sMul = uSplatScale * mix(1.0, 0.36, uShrinkView);
  float s2 = sMul * sMul;

  mat3 Vrk = mat3(
    covA.x, covA.y, covA.z,
    covA.y, covB.x, covB.y,
    covA.z, covB.y, covB.z
  ) * s2;

  // Textbook Zwicker 2001 / Kerbl 2023 EWA 3D-to-2D Jacobian screen-space covariance projection
  float fx = 0.5 * uViewport.x * projectionMatrix[0][0];
  float fy = 0.5 * uViewport.y * projectionMatrix[1][1];
  float tanFovX = 1.0 / max(projectionMatrix[0][0], 1e-4);
  float tanFovY = 1.0 / max(projectionMatrix[1][1], 1e-4);
  float limX = 1.3 * tanFovX;
  float limY = 1.3 * tanFovY;
  float invZ = 1.0 / (-viewPos.z);
  float tx = clamp(viewPos.x * invZ, -limX, limX) * (-viewPos.z);
  float ty = clamp(viewPos.y * invZ, -limY, limY) * (-viewPos.z);
  float tz = viewPos.z; // negative in right-handed OpenGL camera space

  // J maps view-space delta -> screen-space pixels (GLSL column-major constructor!)
  mat3 J = mat3(
    fx / (-tz), 0.0, 0.0,
    0.0, fy / (-tz), 0.0,
    fx * tx / (tz * tz), fy * ty / (tz * tz), 0.0
  );
  mat3 W = mat3(viewMatrix);
  mat3 T = J * W;
  mat3 cov2dMat = T * Vrk * transpose(T);

  // Zwicker low-pass antialiasing filter (+0.3 px^2 variance) eliminates sub-pixel flicker
  float c00 = cov2dMat[0][0] + 0.3;
  float c01 = cov2dMat[0][1];
  float c11 = cov2dMat[1][1] + 0.3;

  float mid = 0.5 * (c00 + c11);
  float det = max(c00 * c11 - c01 * c01, 1e-6);
  float rad = sqrt(max(0.01, mid * mid - det));
  float l1 = mid + rad;
  float l2 = max(mid - rad, 0.1);

  vec2 e1 = abs(c01) > 1e-5 ? normalize(vec2(c01, l1 - c00)) : (c00 >= c11 ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vec2 e2 = vec2(-e1.y, e1.x);

  // 2.83 sigma ellipse bound (~exp(-4) = 0.018 smooth invisible feather)
  float sigmaBound = 2.828427;
  float r1 = min(sqrt(l1) * sigmaBound, max(uViewport.x, uViewport.y) * 0.5);
  float r2 = min(sqrt(l2) * sigmaBound, max(uViewport.x, uViewport.y) * 0.5);

  vec4 clip = projectionMatrix * viewPos;
  vec2 corner = uv * 2.0 - 1.0;
  vec2 pxOff = e1 * (corner.x * r1) + e2 * (corner.y * r2);
  clip.xy += (pxOff * 2.0 / max(uViewport, vec2(1.0))) * clip.w;

  // Shortest covariance axis normal oriented toward the camera ray
  vec3 nW = normalize(vec3(covA.w, covB.w, colNz.w));
  vec3 viewDir = normalize(uCamPos - centerW);
  if (dot(nW, viewDir) < 0.0) {
    nW = -nW;
  }

  vLocal = corner * sigmaBound;
  vWorldPos = centerW;
  vNormalW = nW;
  vBaseColor = colNz.rgb;
  vOpacity = posOp.w;
  gl_Position = clip;
}
