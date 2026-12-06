#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uPrevOverlay;
uniform vec2 uOverlayExtent; // (halfWidth, halfHeight) in world meters around origin
uniform vec4 uHullPose;      // (x, z, cosYaw, sinYaw) of recessed open-hull boat
uniform vec2 uHullHalfSize;  // (halfLength, halfBeam) for exact elliptical/capsule dry-hull clip
uniform vec4 uCutterPose;    // (x, z, dirX, dirZ) of moving patrol cutter leaving wake foam
uniform float uDt;

out vec4 fragColor;

// Signed distance to a tapered boat hull footprint in local space (X = length, Z = beam)
float sdBoatHull(vec2 p, vec2 halfSize) {
  // Taper bow (+X) smoothly into a pointed prow, keep stern (-X) squared-off
  float bowTaper = mix(0.92, 0.14, smoothstep(-0.15 * halfSize.x, halfSize.x, p.x));
  vec2 q = vec2(p.x / halfSize.x, p.y / max(0.08, halfSize.y * bowTaper));
  return length(q) - 1.0;
}

void main() {
  // World XZ covered by the localized Wave Overlay buffer (Ceto OverlayManager pattern)
  vec2 worldXZ = (vUv * 2.0 - 1.0) * uOverlayExtent;
  vec4 prev = texture(uPrevOverlay, vUv);

  // Decay persistent foam trail (G) and local wake offset (A, neutral = 0.5)
  float foamTrail = prev.g * exp(-uDt * 0.65);
  float wakeHeight = mix(0.5, prev.a, exp(-uDt * 1.6));

  // 1. Recessed Open-Hull Research Boat -> Dry-Hull Clip Mask (B) + Sheltered Wave Damping (R) + Hull Ring Foam (G)
  vec2 relHull = worldXZ - uHullPose.xy;
  vec2 localHull = vec2(
    relHull.x * uHullPose.z + relHull.y * uHullPose.w,
    -relHull.x * uHullPose.w + relHull.y * uHullPose.z
  );
  float dHull = sdBoatHull(localHull, uHullHalfSize);
  // Crisp interior clip mask slightly inside outer gunwale so hull wall overlaps cleanly with zero seam
  float clipMask = 1.0 - smoothstep(-0.12, -0.02, dHull);
  // Smoothly damp waves right around the boat hull so the dry rim stays calm and readable
  float hullDamp = 1.0 - smoothstep(-0.05, 0.85, dHull);
  float hullRimFoam = exp(-pow((dHull - 0.06) / 0.14, 2.0)) * 0.62;

  // 2. Moving Patrol Cutter -> Dynamic V-Wake Foam & Kelvin Ridge (Ceto Dynamic Foam/Height Overlay)
  vec2 relCut = worldXZ - uCutterPose.xy;
  vec2 fwd = normalize(uCutterPose.zw + vec2(1e-5, 0.0));
  vec2 right = vec2(-fwd.y, fwd.x);
  float along = dot(relCut, fwd);
  float across = dot(relCut, right);

  // Stern foam plume + Kelvin V-wake arms trailing behind the cutter
  float sternMask = smoothstep(0.65, -0.25, along) * smoothstep(-4.8, -0.4, along);
  float wakeWidth = 0.55 + max(0.0, -along) * 0.42;
  float vArm = exp(-pow((abs(across) - wakeWidth * 0.62) / (0.28 + max(0.0, -along) * 0.08), 2.0));
  float centerPlume = exp(-pow(across / 0.55, 2.0)) * smoothstep(-3.2, 0.0, along);
  float cutterFoam = clamp((vArm * 0.85 + centerPlume * 0.9) * sternMask, 0.0, 1.0);

  // Bow ridge (+offset) and stern trough (-offset)
  float bowWave = exp(-dot(vec2((along - 1.2) * 0.7, across * 0.9), vec2((along - 1.2) * 0.7, across * 0.9))) * 0.34;
  float sternTrough = exp(-dot(vec2((along + 1.0) * 0.6, across * 0.95), vec2((along + 1.0) * 0.6, across * 0.95))) * 0.28;
  float cutterDamp = smoothstep(1.8, 0.3, length(relCut)) * 0.55;

  float outDamp = clamp(max(hullDamp, cutterDamp), 0.0, 1.0);
  float outFoam = clamp(max(foamTrail, max(hullRimFoam, cutterFoam)), 0.0, 1.0);
  float outClip = clamp(clipMask, 0.0, 1.0);
  float outWake = clamp(wakeHeight + (bowWave - sternTrough) * uDt * 5.0, 0.0, 1.0);

  fragColor = vec4(outDamp, outFoam, outClip, outWake);
}
