#version 300 es
// ============================================================================
// TA Gallery — Instanced Hemi-Octahedral Impostor Billboard Vertex Shader
// Renders an entire forest of distant trees as 2-triangle screen-oriented quads
// with exact view-direction transformation into each tree's local octahedral frame.
// ============================================================================
precision highp float;

in vec2 aQuadCorner;      // [-1..+1] x [-1..+1]
in vec4 aInstCenterScale; // xyz = world bounding sphere center, w = bounding radius * treeScale
in vec4 aInstYawFade;     // x = treeYawRad, y = fadeAlpha [0..1], z = unused, w = windPhase

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCameraPos;
uniform float uTime;

out vec2 vCellUv;
out vec3 vLocalViewDir;
out float vTreeYaw;
out float vFadeAlpha;
out vec3 vWorldPos;

void main() {
  vec3 centerWS = aInstCenterScale.xyz;
  float radius = aInstCenterScale.w;
  float yaw = aInstYawFade.x;
  float fade = aInstYawFade.y;
  float windPhase = aInstYawFade.w;

  // Hide culled / zero-fade impostors cleanly off-clip
  if (fade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vCellUv = vec2(0.0);
    vLocalViewDir = vec3(0.0, 1.0, 0.0);
    vTreeYaw = yaw;
    vFadeAlpha = 0.0;
    vWorldPos = centerWS;
    return;
  }

  // Vector from tree center toward camera (matches orthographic baker camera direction!)
  vec3 toCam = uCameraPos - centerWS;
  float camDist = max(length(toCam), 1e-4);
  vec3 viewDirWS = toCam / camDist;

  // Construct billboard basis identical to orthographic baker's lookAt(center, center + dir, up)
  vec3 worldUp = (abs(viewDirWS.y) > 0.995) ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  vec3 rightWS = normalize(cross(worldUp, viewDirWS));
  vec3 upWS = cross(viewDirWS, rightWS);

  // Subtle top-sway wind motion on distant billboard top vertices
  float topMask = aQuadCorner.y * 0.5 + 0.5;
  float sway = sin(uTime * 1.4 + windPhase) * 0.14 * topMask;

  vec3 wp = centerWS + (rightWS * (aQuadCorner.x * radius + sway) + upWS * (aQuadCorner.y * radius));

  // Rotate world view direction into tree-local space (-yaw around Y) for octahedral lookup
  float c = cos(-yaw);
  float s = sin(-yaw);
  vec3 localViewDir = normalize(vec3(
    c * viewDirWS.x + s * viewDirWS.z,
    max(viewDirWS.y, 0.0),
    -s * viewDirWS.x + c * viewDirWS.z
  ));

  vCellUv = aQuadCorner * 0.5 + 0.5;
  vLocalViewDir = localViewDir;
  vTreeYaw = yaw;
  vFadeAlpha = fade;
  vWorldPos = wp;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
