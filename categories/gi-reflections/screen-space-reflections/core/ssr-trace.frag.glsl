#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uLitColorTex;
uniform sampler2D uNormalRoughTex;
uniform sampler2D uAlbedoTex;
uniform sampler2D uDepthTex;
uniform samplerCube uEnvCube;

// 5-level Power-of-Two Min-Z Hi-Z Linear Depth Pyramid (512x256 -> 32x16, zero WebGL2 feedback loops)
uniform sampler2D uHiZ0;
uniform sampler2D uHiZ1;
uniform sampler2D uHiZ2;
uniform sampler2D uHiZ3;
uniform sampler2D uHiZ4;

uniform mat4 uProjMatrix;
uniform mat4 uInvProjMatrix;
uniform mat4 uInvViewMatrix;
uniform vec2 uHiZBaseSize; // (512, 256)
uniform vec2 uFullTexelSize;
uniform float uNear;
uniform float uFar;

uniform vec3 uProbePos;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uMaxCubeMip;

uniform int uTraceMode;     // 1 = Hi-Z Accelerated Cell-Skipping, 0 = Uniform Linear Raymarch
uniform int uMaxSteps;      // 16..56
uniform float uThickness;   // Depth slab thickness in meters (0.15..1.5)
uniform float uMaxRoughness;// Fade SSR out smoothly above this roughness
uniform float uSsrStrength;
uniform int uDebugView;     // 0 = Composite, 1 = SSR Hit Reflection Only, 2 = Ray Step Count Heatmap

out vec4 fragColor;

float linearizeRawDepth(float rawZ) {
  float ndcZ = rawZ * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - ndcZ * (uFar - uNear), 1e-5);
}

vec3 reconstructViewPos(vec2 uv, float rawZ) {
  vec4 clip = vec4(uv * 2.0 - 1.0, rawZ * 2.0 - 1.0, 1.0);
  vec4 view = uInvProjMatrix * clip;
  return view.xyz / view.w;
}

float sampleHiZ(vec2 uv, int mip) {
  vec2 cuv = clamp(uv, vec2(0.001), vec2(0.999));
  if (mip <= 0) return texture(uHiZ0, cuv).r;
  if (mip == 1) return texture(uHiZ1, cuv).r;
  if (mip == 2) return texture(uHiZ2, cuv).r;
  if (mip == 3) return texture(uHiZ3, cuv).r;
  return texture(uHiZ4, cuv).r;
}

vec3 boxProjectDirection(vec3 worldPos, vec3 reflDir, vec3 probePos, vec3 boxMin, vec3 boxMax) {
  vec3 safeDir = vec3(
    abs(reflDir.x) < 1e-4 ? (reflDir.x >= 0.0 ? 1e-4 : -1e-4) : reflDir.x,
    abs(reflDir.y) < 1e-4 ? (reflDir.y >= 0.0 ? 1e-4 : -1e-4) : reflDir.y,
    abs(reflDir.z) < 1e-4 ? (reflDir.z >= 0.0 ? 1e-4 : -1e-4) : reflDir.z
  );
  vec3 firstPlane  = (boxMax - worldPos) / safeDir;
  vec3 secondPlane = (boxMin - worldPos) / safeDir;
  vec3 furthest = max(firstPlane, secondPlane);
  float dist = min(min(furthest.x, furthest.y), furthest.z);
  if (dist <= 0.0) return reflDir;
  return (worldPos + reflDir * dist) - probePos;
}

vec3 safeNormalize(vec3 v) {
  float len2 = dot(v, v);
  return (len2 > 1e-8) ? v * inversesqrt(len2) : vec3(0.0, 0.0, 1.0);
}

vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
  return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Interleaved Gradient Noise (Jimenez 2014) for subtle sub-step dithering without structured banding
float ign(vec2 pixel) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(pixel, magic.xy)));
}

vec3 heatmap(float t) {
  // Blue (few steps) -> Cyan -> Green -> Yellow -> Red (max steps)
  vec3 c0 = vec3(0.08, 0.25, 0.85);
  vec3 c1 = vec3(0.05, 0.85, 0.65);
  vec3 c2 = vec3(0.95, 0.85, 0.12);
  vec3 c3 = vec3(0.95, 0.14, 0.12);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, clamp((t - 0.66) / 0.34, 0.0, 1.0));
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float rawDepth = texture(uDepthTex, vUv).r;
  vec4 litData = texture(uLitColorTex, vUv);
  vec3 baseLit = litData.rgb;
  float metalness = litData.a;

  if (rawDepth >= 0.9999) {
    vec3 mapped = acesLite(baseLit);
    fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec4 nr = texture(uNormalRoughTex, vUv);
  vec3 Nv = safeNormalize(nr.rgb);
  float rough = clamp(nr.a, 0.04, 0.98);
  vec3 albedo = texture(uAlbedoTex, vUv).rgb;

  vec3 viewPos = reconstructViewPos(vUv, rawDepth);
  vec3 Vv = normalize(-viewPos);
  vec3 Rv = reflect(-Vv, Nv);

  // World-space vectors for Box-Projected Cubemap Fallback
  vec3 worldPos = (uInvViewMatrix * vec4(viewPos, 1.0)).xyz;
  vec3 worldRefl = normalize(mat3(uInvViewMatrix) * Rv);
  vec3 boxDir = boxProjectDirection(worldPos, worldRefl, uProbePos, uBoxMin, uBoxMax);
  float cubeMip = rough * (1.7 - 0.7 * rough) * uMaxCubeMip;
  vec3 fallbackRefl = textureLod(uEnvCube, boxDir, cubeMip).rgb;

  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  float NoV = max(dot(Nv, Vv), 1e-4);
  vec3 F = fresnelSchlickRoughness(NoV, F0, rough);

  // Skip tracing on very rough matte walls or rays pointing straight back behind the camera
  float roughFade = 1.0 - smoothstep(uMaxRoughness * 0.55, uMaxRoughness, rough);
  float camFacingFade = 1.0 - smoothstep(0.35, 0.85, Rv.z);

  bool hit = false;
  vec2 hitUv = vec2(0.0);
  float hitFraction = 0.0;
  int stepsUsed = 0;

  if (roughFade > 0.01 && camFacingFade > 0.01) {
    // Normal-biased ray start prevents immediate self-intersection on grazing floors
    float startBias = 0.04 + 0.015 * (-viewPos.z);
    vec3 P0 = viewPos + Nv * startBias;

    float maxDist = 18.0;
    // Clip ray end strictly in front of camera near plane so clip-space projection never inverts!
    if (Rv.z > 1e-4) {
      float tNear = ((-uNear - 0.08) - P0.z) / Rv.z;
      maxDist = min(maxDist, max(tNear, 0.05));
    }
    vec3 P1 = P0 + Rv * maxDist;

    vec4 H0 = uProjMatrix * vec4(P0, 1.0);
    vec4 H1 = uProjMatrix * vec4(P1, 1.0);
    float invW0 = 1.0 / max(H0.w, 1e-4);
    float invW1 = 1.0 / max(H1.w, 1e-4);
    vec2 uv0 = (H0.xy * invW0) * 0.5 + 0.5;
    vec2 uv1 = (H1.xy * invW1) * 0.5 + 0.5;

    vec2 dUv = uv1 - uv0;
    float screenLen = length(dUv);

    if (screenLen > 1e-4) {
      // Clamp segment end to screen boundary [0..1] so we never waste ray steps offscreen
      float tMax = 1.0;
      if (dUv.x > 1e-6)  tMax = min(tMax, (1.0 - uv0.x) / dUv.x);
      if (dUv.x < -1e-6) tMax = min(tMax, (0.0 - uv0.x) / dUv.x);
      if (dUv.y > 1e-6)  tMax = min(tMax, (1.0 - uv0.y) / dUv.y);
      if (dUv.y < -1e-6) tMax = min(tMax, (0.0 - uv0.y) / dUv.y);
      tMax = clamp(tMax, 0.0, 1.0);

      float jitter = ign(gl_FragCoord.xy);
      int maxS = clamp(uMaxSteps, 8, 64);

      if (uTraceMode == 0) {
        // --- Mode 0: Uniform Screen-Space Linear Raymarch + 4-step Binary Refinement ---
        float dt = tMax / float(maxS);
        float t = dt * (0.25 + 0.75 * jitter);
        float tPrev = 0.0;

        for (int i = 0; i < 64; ++i) {
          if (i >= maxS || t > tMax) break;
          stepsUsed = i + 1;
          vec2 curUv = uv0 + dUv * t;
          if (curUv.x < 0.0 || curUv.x > 1.0 || curUv.y < 0.0 || curUv.y > 1.0) break;

          float rayZ = 1.0 / mix(invW0, invW1, t);
          float sceneZ = linearizeRawDepth(texture(uDepthTex, curUv).r);
          float dz = rayZ - sceneZ;

          if (dz > 0.015 && dz < uThickness) {
            // 4-step binary search between tPrev and t for crisp sub-pixel contact
            float lo = tPrev;
            float hi = t;
            for (int b = 0; b < 4; ++b) {
              float mid = 0.5 * (lo + hi);
              vec2 mUv = uv0 + dUv * mid;
              float mRayZ = 1.0 / mix(invW0, invW1, mid);
              float mSceneZ = linearizeRawDepth(texture(uDepthTex, mUv).r);
              if (mRayZ > mSceneZ) hi = mid;
              else lo = mid;
            }
            hit = true;
            hitUv = uv0 + dUv * hi;
            hitFraction = hi / max(tMax, 1e-4);
            break;
          }
          tPrev = t;
          t += dt;
        }
      } else {
        // --- Mode 1: Hi-Z Min-Z Depth Pyramid Accelerated Cell-Skipping Traversal ---
        // Starts at coarse mip 2, climbs up to mip 4 across empty space, descends to mip 0 near geometry.
        int mip = 2;
        float t = min(0.004 + 0.004 * jitter, tMax * 0.15);
        float tPrev = 0.0;

        for (int i = 0; i < 64; ++i) {
          if (i >= maxS || t >= tMax) break;
          stepsUsed = i + 1;

          vec2 curUv = uv0 + dUv * t;
          if (curUv.x < 0.001 || curUv.x > 0.999 || curUv.y < 0.001 || curUv.y > 0.999) break;

          float scale = exp2(float(mip));
          vec2 cellCount = max(floor(uHiZBaseSize / scale), vec2(1.0));
          vec2 cell = floor(curUv * cellCount);

          // Exact intersection with current Hi-Z cell exit boundary along ray direction
          float nextX = (dUv.x >= 0.0 ? (cell.x + 1.0) : cell.x) / cellCount.x;
          float nextY = (dUv.y >= 0.0 ? (cell.y + 1.0) : cell.y) / cellCount.y;
          float tx = (abs(dUv.x) > 1e-6) ? (nextX - uv0.x) / dUv.x : 1e6;
          float ty = (abs(dUv.y) > 1e-6) ? (nextY - uv0.y) / dUv.y : 1e6;
          // Convert UV-space cell step & boundary epsilon to ray parameter t via 1 / screenLen
          float invScreenLen = 1.0 / max(screenLen, 1e-4);
          float cellStepT = (1.0 / max(cellCount.x, cellCount.y)) * invScreenLen;
          float tEps = 1e-4 * invScreenLen;
          float tNext = max(min(tx, ty) + tEps, t + cellStepT * 0.25);
          tNext = min(tNext, tMax);

          float rayZ0 = 1.0 / mix(invW0, invW1, t);
          float rayZ1 = 1.0 / mix(invW0, invW1, tNext);
          float rayMaxZ = max(rayZ0, rayZ1);

          if (mip > 0) {
            float cellMinZ = sampleHiZ(curUv, mip);
            if (rayMaxZ < cellMinZ - 0.01) {
              // Ray is strictly in front of ALL geometry inside this 2^mip cell -> skip entire cell & climb up!
              tPrev = t;
              t = tNext;
              mip = min(mip + 1, 4);
            } else {
              // Potential occlusion inside this cell -> zoom down into finer child mip without skipping
              mip -= 1;
            }
          } else {
            // Full-resolution intersection test against exact hardware depth buffer
            float sceneZ = linearizeRawDepth(texture(uDepthTex, curUv).r);
            float dz = rayZ0 - sceneZ;
            if (dz > 0.015 && dz < uThickness) {
              // Clamp binary-search bracket to the local mip-0 cell span so coarse jumps never widen the bracket
              float lo = max(tPrev, t - cellStepT * 1.5);
              float hi = t;
              for (int b = 0; b < 4; ++b) {
                float mid = 0.5 * (lo + hi);
                vec2 mUv = uv0 + dUv * mid;
                float mRayZ = 1.0 / mix(invW0, invW1, mid);
                float mSceneZ = linearizeRawDepth(texture(uDepthTex, mUv).r);
                float mDz = mRayZ - mSceneZ;
                if (mDz > 0.0 && mDz < uThickness) hi = mid;
                else lo = mid;
              }
              vec2 refinedUv = uv0 + dUv * hi;
              float refinedRayZ = 1.0 / mix(invW0, invW1, hi);
              float refinedSceneZ = linearizeRawDepth(texture(uDepthTex, refinedUv).r);
              float refinedDz = refinedRayZ - refinedSceneZ;
              if (refinedDz > 0.0 && refinedDz < uThickness * 1.15) {
                hit = true;
                hitUv = refinedUv;
                hitFraction = hi / max(tMax, 1e-4);
                break;
              }
              tPrev = t;
              t = tNext;
            } else if (rayMaxZ < sampleHiZ(curUv, 0) - 0.01) {
              tPrev = t;
              t = tNext;
              mip = 1;
            } else {
              // Passed behind thin foreground occluder (> thickness): advance across mip-0 cell
              tPrev = t;
              t = tNext;
            }
          }
        }
      }
    }
  }

  // Optional Ray Step Count Heatmap (proves Hi-Z cell skipping uses far fewer steps than Linear!)
  if (uDebugView == 2) {
    float normSteps = float(stepsUsed) / float(max(uMaxSteps, 1));
    vec3 heat = (roughFade <= 0.01) ? vec3(0.05, 0.06, 0.09) : heatmap(normSteps);
    fragColor = vec4(heat, 1.0);
    return;
  }

  // Evaluate SSR hit radiance with subtle roughness-scaled 5-tap blur + smooth screen-edge fade
  vec3 ssrColor = fallbackRefl;
  float ssrConfidence = 0.0;

  if (hit) {
    vec2 edgeDist = min(hitUv, 1.0 - hitUv);
    float edgeFade = smoothstep(0.0, 0.085, min(edgeDist.x, edgeDist.y));
    float distFade = 1.0 - smoothstep(0.82, 1.0, hitFraction);
    ssrConfidence = edgeFade * distFade * roughFade * camFacingFade;

    float blurRadius = rough * rough * 10.0 * (0.35 + 0.65 * hitFraction);
    if (blurRadius > 0.6) {
      vec2 off = uFullTexelSize * blurRadius;
      vec3 c0 = texture(uLitColorTex, hitUv).rgb;
      vec3 c1 = texture(uLitColorTex, clamp(hitUv + vec2( off.x,  off.y), 0.002, 0.998)).rgb;
      vec3 c2 = texture(uLitColorTex, clamp(hitUv + vec2(-off.x,  off.y), 0.002, 0.998)).rgb;
      vec3 c3 = texture(uLitColorTex, clamp(hitUv + vec2( off.x, -off.y), 0.002, 0.998)).rgb;
      vec3 c4 = texture(uLitColorTex, clamp(hitUv + vec2(-off.x, -off.y), 0.002, 0.998)).rgb;
      ssrColor = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;
    } else {
      ssrColor = texture(uLitColorTex, hitUv).rgb;
    }
  }

  vec3 envRefl = mix(fallbackRefl, ssrColor, ssrConfidence) * uSsrStrength;

  if (uDebugView == 1) {
    // Inspect pure SSR reflection layer (shows dynamic glowing orange orb + torus knot mirrored cleanly!)
    vec3 dbg = acesLite(ssrColor * ssrConfidence * F * uSsrStrength);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec3 colorLinear = baseLit + envRefl * F;

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(colorLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
