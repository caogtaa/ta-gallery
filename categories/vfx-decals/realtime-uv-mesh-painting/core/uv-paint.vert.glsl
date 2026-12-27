precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float aIsland;

out vec3 vLocalPos;
out vec3 vLocalNormal;
out vec2 vUv;
out float vIsland;

void main() {
  vLocalPos = position;
  vLocalNormal = normalize(normal);
  vUv = uv;
  vIsland = aIsland;
  // Rasterize each 3D triangle directly into its UV atlas texels in [-1, 1]^2!
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
