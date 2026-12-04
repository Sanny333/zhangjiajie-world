/**
 * A single wind field, shared by everything that grows.
 *
 * Both variants displace vertices in the vertex shader rather than on the
 * CPU, so a quarter of a million trees sway for free. The phase comes from
 * the instance's world position, which keeps neighbouring plants in step the
 * way a real gust does.
 */

import * as THREE from 'three';

export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1 },
};

const COMMON = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform float uSway;
uniform float uPhaseScale;

vec3 windOrigin() {
  #ifdef USE_INSTANCING
    return vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  #else
    return vec3(modelMatrix[3][0], modelMatrix[3][1], modelMatrix[3][2]);
  #endif
}

// Sway offset for a point h metres up a plant rooted at origin.
vec3 windSway(vec3 origin, float h) {
  vec2 ph = origin.xz * uPhaseScale;
  float gust = 0.65 + 0.35 * sin(uTime * 0.21 + ph.x * 0.12 + ph.y * 0.09);
  float s1 = sin(uTime * 1.15 + ph.x + ph.y * 0.7);
  float s2 = sin(uTime * 2.37 + ph.x * 1.9 - ph.y * 1.3);
  float amp = uSway * uWind * gust * h * h;
  return vec3(amp * (s1 * 0.8 + s2 * 0.2), 0.0, amp * (s1 * 0.35 - s2 * 0.3));
}
`;

/** Height-weighted sway for plants with no foliage attribute. */
export function applyWind(material, amount, phaseScale = 0.08) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.uniforms.uSway = { value: amount };
    shader.uniforms.uPhaseScale = { value: phaseScale };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed += windSway(windOrigin(), max(transformed.y, 0.0));`
      );
  };
  material.customProgramCacheKey = () => `wind-${amount}-${phaseScale}`;
  return material;
}

/**
 * Sway plus leaf flutter, for geometry carrying a `foliage` attribute
 * (0 on wood, 1 on leaf cards). Branches bend; leaves also shiver.
 */
export function applyFoliageWind(material, { sway = 0.07, flutter = 0.022, phaseScale = 0.07 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.uniforms.uSway = { value: sway };
    shader.uniforms.uPhaseScale = { value: phaseScale };
    shader.uniforms.uFlutter = { value: flutter };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float foliage;
        uniform float uFlutter;
        ${COMMON}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec3 wo = windOrigin();
          transformed += windSway(wo, max(transformed.y, 0.0));
          // Leaf cards shiver on their own, out of phase across the canopy.
          float fl = foliage * uFlutter * uWind;
          float ph = wo.x * 0.6 + wo.z * 0.43 + transformed.x * 7.3 + transformed.z * 5.1;
          transformed.x += fl * sin(uTime * 5.1 + ph);
          transformed.y += fl * 0.6 * sin(uTime * 6.3 + ph * 1.7);
          transformed.z += fl * cos(uTime * 4.7 + ph * 0.8);
        }`
      );
  };
  material.customProgramCacheKey = () => `foliage-wind-${sway}-${flutter}-${phaseScale}`;
  return material;
}

/** Advances the shared clock. Call once per frame. */
export function updateWind(dt, gustiness = 1) {
  windUniforms.uTime.value += dt;
  windUniforms.uWind.value = gustiness;
}

export { THREE };
