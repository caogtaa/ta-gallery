precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform float uPartBase;
uniform int uUseTeapotParts;

out vec3 vViewNormal;
out float vPartId;

void main() {
  vViewNormal = normalize(normalMatrix * normal);

  float part = uPartBase;
  if (uUseTeapotParts == 1) {
    // Segment Utah Teapot into lid (1.0), spout/handle (0.5), and vessel body (0.0)
    // TeapotGeometry translated so base sits at y = 0, radius ~ 1.18
    float radial = length(position.xz);
    if (position.y > 1.56) {
      part = 1.0;
    } else if (radial > 1.18) {
      part = 0.5;
    } else {
      part = 0.0;
    }
  }
  vPartId = part;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
