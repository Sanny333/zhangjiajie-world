/**
 * Sky dome, sun, and the global lighting rig.
 *
 * The palette is a hazy Wulingyuan dawn: warm pale gold at the horizon,
 * soft slate-teal overhead, and a low sun that rakes across the stone columns.
 */

import * as THREE from 'three';

export const PALETTE = {
  zenith: 0x3d6ea8,
  horizon: 0xf4dcb8,
  ground: 0xb6b2a6,
  sun: 0xfff2d6,
  fog: 0xc6d4d7,
  cloud: 0xfbf2ea,
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;

uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uCloud;
uniform float uTime;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = p * 2.07 + vec2(13.1, 7.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;

  // Vertical gradient, biased so the warm band hugs the horizon.
  float t = clamp(h, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(t, 0.48));
  col = mix(col, uGround, clamp(-h * 2.6, 0.0, 1.0));

  float sd = max(dot(d, uSunDir), 0.0);

  // Layered cloud deck, projected onto a plane far overhead.
  if (h > 0.004) {
    vec2 uv = d.xz / max(h, 0.004);
    float c1 = fbm(uv * 0.035 + vec2(uTime * 0.0035, uTime * 0.0016));
    float c2 = fbm(uv * 0.085 - vec2(uTime * 0.0061, uTime * 0.0029));
    float c = c1 * 0.68 + c2 * 0.32;
    float cover = smoothstep(0.50, 0.92, c) * smoothstep(0.0, 0.26, h);
    vec3 cloudCol = uCloud + uSun * pow(sd, 5.0) * 0.55;
    // Shade the underside of the thicker clumps.
    cloudCol = mix(cloudCol * 0.78, cloudCol, smoothstep(0.5, 0.95, c));
    col = mix(col, cloudCol, cover * 0.8);
  }

  // Sun: tight disc, inner halo, and a broad atmospheric bloom.
  col += uSun * pow(sd, 1400.0) * 9.0;
  col += uSun * pow(sd, 14.0) * 0.30;
  col += uSun * pow(sd, 2.4) * 0.14;

  // A faint opposing lavender cast keeps the sky from reading flat.
  col += vec3(0.05, 0.03, 0.08) * (1.0 - sd) * smoothstep(-0.1, 0.5, h);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createSky(scene) {
  const sunDir = new THREE.Vector3(0.44, 0.285, -0.85).normalize();

  const uniforms = {
    uZenith: { value: new THREE.Color(PALETTE.zenith) },
    uHorizon: { value: new THREE.Color(PALETTE.horizon) },
    uGround: { value: new THREE.Color(PALETTE.ground) },
    uSun: { value: new THREE.Color(PALETTE.sun) },
    uCloud: { value: new THREE.Color(PALETTE.cloud) },
    uSunDir: { value: sunDir.clone() },
    uTime: { value: 0 },
  };

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(4000, 48, 32),
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: true,
    })
  );
  mesh.name = 'sky';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  scene.add(mesh);

  // --- lighting rig -------------------------------------------------
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.65);
  sun.position.copy(sunDir).multiplyScalar(900);
  sun.name = 'sun';
  scene.add(sun);
  scene.add(sun.target);

  // Bounce light from the valley floor, cool sky above.
  const hemi = new THREE.HemisphereLight(0xb6d4ea, 0x5f5944, 1.05);
  hemi.name = 'hemi';
  scene.add(hemi);

  // A cool fill from the anti-sun side so shaded rock keeps some colour.
  const fill = new THREE.DirectionalLight(0x9fc4e8, 0.6);
  fill.position.set(-sunDir.x * 600, 260, -sunDir.z * 600);
  fill.name = 'fill';
  scene.add(fill);

  const ambient = new THREE.AmbientLight(0xd4e2ea, 0.5);
  scene.add(ambient);

  scene.fog = new THREE.FogExp2(new THREE.Color(PALETTE.fog), 0.00085);
  scene.background = null;

  return {
    mesh,
    sun,
    hemi,
    fill,
    ambient,
    sunDir,
    uniforms,
    update(dt, camera) {
      uniforms.uTime.value += dt;
      mesh.position.copy(camera.position);
      sun.position.copy(camera.position).addScaledVector(sunDir, 900);
      sun.target.position.copy(camera.position);
      sun.target.updateMatrixWorld();
    },
  };
}
