precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;
in float aSplatIdx;

uniform sampler2D uTexPosOp;
uniform sampler2D uTexCovA;
uniform sampler2D uTexCovB;
uniform int uTexWidth;

uniform mat4 uLightView;
uniform mat4 uLightProj;
uniform float uShadowMapSize;
uniform float uSplatScale;

out vec2 vLocal;
out float vOpacity;

void main() {
  int idx = int(aSplatIdx + 0.5);
  ivec2 tc = ivec2(idx % uTexWidth, idx / uTexWidth);

  vec4 posOp = texelFetch(uTexPosOp, tc, 0);
  if (posOp.w < 0.08) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vLocal = vec2(9.0);
    vOpacity = 0.0;
    return;
  }

  vec4 covA = texelFetch(uTexCovA, tc, 0);
  vec4 covB = texelFetch(uTexCovB, tc, 0);

  // Symmetric 3D world covariance matrix scaled by uSplatScale^2
  float s2 = uSplatScale * uSplatScale;
  mat3 Vrk = mat3(
    covA.x, covA.y, covA.z,
    covA.y, covB.x, covB.y,
    covA.z, covB.y, covB.z
  ) * s2;

  // Orthographic light-space EWA projection: cov2d = (W_light * Vrk * W_light^T) scaled to shadow texels
  mat3 W = mat3(uLightView);
  mat3 covLight = W * Vrk * transpose(W);

  float sx = 0.5 * uShadowMapSize * uLightProj[0][0];
  float sy = 0.5 * uShadowMapSize * uLightProj[1][1];
  float c00 = covLight[0][0] * sx * sx + 0.35;
  float c01 = covLight[0][1] * sx * sy;
  float c11 = covLight[1][1] * sy * sy + 0.35;

  float mid = 0.5 * (c00 + c11);
  float det = max(c00 * c11 - c01 * c01, 1e-6);
  float rad = sqrt(max(0.01, mid * mid - det));
  float l1 = mid + rad;
  float l2 = max(mid - rad, 0.1);

  vec2 e1 = abs(c01) > 1e-5 ? normalize(vec2(c01, l1 - c00)) : (c00 >= c11 ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vec2 e2 = vec2(-e1.y, e1.x);

  float r1 = min(sqrt(2.0 * l1) * 1.85, 64.0);
  float r2 = min(sqrt(2.0 * l2) * 1.85, 64.0);

  vec4 clip = uLightProj * (uLightView * vec4(posOp.xyz, 1.0));
  vec2 corner = uv * 2.0 - 1.0;
  vec2 pxOff = e1 * (corner.x * r1) + e2 * (corner.y * r2);
  clip.xy += (pxOff * 2.0 / uShadowMapSize) * clip.w;

  vLocal = corner * 2.6;
  vOpacity = posOp.w;
  gl_Position = clip;
}
