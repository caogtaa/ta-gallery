precision highp float;
precision highp int;

in vec3 vViewNormal;
in float vPartId;

out vec4 fragColor;

void main() {
  vec3 n = normalize(vViewNormal);
  // Flip back-facing normals cleanly if any thin rim shows through
  if (!gl_FrontFacing) {
    n = -n;
  }
  // RG: packed view-space normal XY in [0,1], B: semantic part ID, A: solid silhouette mask (4x MSAA resolved)
  fragColor = vec4(n.xy * 0.5 + 0.5, clamp(vPartId, 0.0, 1.0), 1.0);
}
