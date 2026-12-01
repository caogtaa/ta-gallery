#version 300 es
// ============================================================================
// TA Gallery — Persistent Grass Trampling Trail Field Update (Ping-Pong RT)
//
// Encoding:
//   - Primary (`uUseFloatTrail > 0.5`, RGBA16F):
//       RG = signed world bendDir [-1..1] (exact 0.0 neutral, zero quantization stall!)
//       B  = crush [0..1] (exponential decay exp(-rate*dt) works smoothly down to 1e-4)
//   - Fallback (`uUseFloatTrail < 0.5`, RGBA8):
//       RG = bendDir*0.5+0.5, B = crush [0..1] with CPU-accumulated linear step (>= 1.5/255)
//       to avoid the 60/120 FPS RGBA8 exponential-decay quantization stall!
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uPrevTrail;
uniform float uWorldSize;     // Meadow extent covered by trail RT (44.0 m)
uniform float uDecayParam;    // Float mode: exp(-rate*dt); RGBA8 mode: accumulated linear decrement
uniform float uUseFloatTrail; // 1.0 = RGBA16F signed (preferred), 0.0 = RGBA8 fallback
uniform vec4 uColliderA;      // (worldX, worldZ, radius, active)
uniform vec4 uColliderB;      // (worldX, worldZ, radius, active)
uniform float uClearTrail;    // 1.0 on init/reset -> outputs exact neutral trail

out vec4 fragColor;

vec4 encodeTrail(vec2 dir, float crush) {
  if (uUseFloatTrail > 0.5) {
    return vec4(dir, clamp(crush, 0.0, 1.0), 1.0);
  }
  return vec4(dir * 0.5 + 0.5, clamp(crush, 0.0, 1.0), 1.0);
}

void stampCollider(vec2 worldXZ, vec4 col, inout vec2 weightedVec, inout float crush) {
  if (col.w < 0.5) return;
  vec2 delta = worldXZ - col.xy;
  float dist = length(delta);
  float r = max(col.z, 0.25);
  float inf = 1.0 - smoothstep(r * 0.28, r * 1.45, dist);
  if (inf > 0.001) {
    vec2 pushDir = (dist > 1e-4) ? (delta / dist) : vec2(1.0, 0.0);
    // Weight-proportional blend prevents stale weak trails from overpowering fresh impacts
    float blendW = clamp((inf / max(crush + inf, 1e-4)) * 1.35, 0.0, 1.0);
    weightedVec = mix(weightedVec, pushDir * max(crush, inf), blendW);
    crush = max(crush, inf);
  }
}

void main() {
  if (uClearTrail > 0.5) {
    fragColor = encodeTrail(vec2(0.0), 0.0);
    return;
  }

  vec4 prev = texture(uPrevTrail, vUv);
  float crush = prev.b;
  vec2 bendDir = vec2(0.0);

  if (uUseFloatTrail > 0.5) {
    crush *= uDecayParam;
    bendDir = (crush > 0.002) ? prev.rg : vec2(0.0);
  } else {
    crush = max(0.0, crush - uDecayParam);
    // Gate direction decode on crush > 0.005 so RGBA8 128/255 (+0.00392) never biases calm grass!
    bendDir = (crush > 0.005) ? (prev.rg * 2.0 - 1.0) : vec2(0.0);
  }

  if (crush <= 0.002) {
    crush = 0.0;
    bendDir = vec2(0.0);
  }

  vec2 weightedVec = bendDir * crush;
  vec2 worldXZ = (vUv - 0.5) * uWorldSize;
  stampCollider(worldXZ, uColliderA, weightedVec, crush);
  stampCollider(worldXZ, uColliderB, weightedVec, crush);

  float vLen = length(weightedVec);
  vec2 normDir = (vLen > 1e-4) ? (weightedVec / vLen) : vec2(0.0);
  fragColor = encodeTrail(normDir, crush);
}
