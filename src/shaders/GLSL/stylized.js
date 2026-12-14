// Shaders estilizados integrados en Made3D (GLSL ES 3.00).
// Todos aprovechan src/shaders/GLSL/prelude.js (instancing, GPU skinning, morphs, sRGB).

const SHADOW_HELPER = `
#ifdef USE_SHADOW
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowBias;
uniform float uShadowRadius;
uniform float uShadowStrength;
uniform float uShadowNear;
uniform float uShadowFar;
uniform int uShadowLight;
float m3dShadowAt(vec3 wp, float ndl) {
  vec4 sc = uShadowMatrix * vec4(wp, 1.0);
  if (sc.w <= 1e-5) return 1.0;
  vec3 p = sc.xyz / sc.w;
  p = p * 0.5 + 0.5;
  if (p.z > 1.0 || p.z < 0.0 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 1.0;
  vec2 texel = 1.0 / max(vec2(textureSize(uShadowMap, 0)), vec2(1.0));
  float texScale = clamp(1024.0 * texel.x, 0.35, 3.0);
  float r = max(0.0, uShadowRadius);
  float bias = uShadowBias * (0.45 + (1.0 - ndl) * 3.55) * texScale * (1.0 + r * 0.35);
  float refZ = clamp(p.z - bias, 0.0, 1.0);
  if (r <= 0.001) {
    return texture(uShadowMap, vec3(p.xy, refZ));
  }
  vec2 stepUv = texel * r;
  float sum = 0.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2(-stepUv.x, -stepUv.y), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2(      0.0, -stepUv.y), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2( stepUv.x, -stepUv.y), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2(-stepUv.x,       0.0), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(p.xy,                              refZ)) * 4.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2( stepUv.x,       0.0), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2(-stepUv.x,  stepUv.y), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2(      0.0,  stepUv.y), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(p.xy + vec2( stepUv.x,  stepUv.y), refZ)) * 1.0;
  return sum / 16.0;
}

float m3dPointShadowAt(vec3 wp, float ndl, vec3 lightPos) {
  vec3 v = wp - lightPos;
  vec3 av = abs(v);
  float major = max(av.x, max(av.y, av.z));
  float nearP = max(0.05, uShadowNear);
  float farP = max(nearP + 0.1, uShadowFar);
  if (major <= nearP || major >= farP) return 1.0;

  float face = 0.0;
  float ndcX = 0.0;
  float ndcY = 0.0;
  if (av.x >= av.y && av.x >= av.z) {
    if (v.x >= 0.0) { face = 0.0; ndcX = v.z / major; ndcY = v.y / major; }
    else            { face = 1.0; ndcX = -v.z / major; ndcY = v.y / major; }
  } else if (av.y >= av.x && av.y >= av.z) {
    if (v.y >= 0.0) { face = 2.0; ndcX = v.x / major; ndcY = v.z / major; }
    else            { face = 3.0; ndcX = v.x / major; ndcY = -v.z / major; }
  } else {
    if (v.z >= 0.0) { face = 4.0; ndcX = -v.x / major; ndcY = v.y / major; }
    else            { face = 5.0; ndcX = v.x / major; ndcY = v.y / major; }
  }

  float col = mod(face, 3.0);
  float row = floor(face / 3.0);
  vec2 texSize = max(vec2(textureSize(uShadowMap, 0)), vec2(1.0));
  vec2 texel = 1.0 / texSize;
  float x0 = floor(col * texSize.x / 3.0);
  float x1 = floor((col + 1.0) * texSize.x / 3.0);
  float y0 = floor(row * texSize.y / 2.0);
  float y1 = floor((row + 1.0) * texSize.y / 2.0);
  vec2 tileScale = vec2(max(1.0, x1 - x0), max(1.0, y1 - y0)) * texel;
  vec2 tileOrig = vec2(x0, y0) * texel;
  vec2 tileUv = vec2(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5);
  vec2 uvMin = tileOrig + 0.5 * texel;
  vec2 uvMax = vec2(x1, y1) * texel - 0.5 * texel;
  vec2 uv = clamp(tileOrig + clamp(tileUv, 0.0, 1.0) * tileScale, uvMin, uvMax);

  float depth = farP / (farP - nearP) - (farP * nearP) / ((farP - nearP) * major);
  float texScale = clamp(1024.0 * texel.x, 0.35, 3.0);
  float r = max(0.0, uShadowRadius);
  float bias = uShadowBias * (0.45 + (1.0 - ndl) * 3.55) * texScale * (1.0 + r * 0.35);
  float refZ = clamp(depth - bias, 0.0, 1.0);
  if (r <= 0.001) {
    return texture(uShadowMap, vec3(uv, refZ));
  }
  vec2 stepUv = texel * r;
  float sum = 0.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2(-stepUv.x, -stepUv.y), uvMin, uvMax), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2(      0.0, -stepUv.y), uvMin, uvMax), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2( stepUv.x, -stepUv.y), uvMin, uvMax), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2(-stepUv.x,       0.0), uvMin, uvMax), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(uv,                                                  refZ)) * 4.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2( stepUv.x,       0.0), uvMin, uvMax), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2(-stepUv.x,  stepUv.y), uvMin, uvMax), refZ)) * 1.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2(      0.0,  stepUv.y), uvMin, uvMax), refZ)) * 2.0;
  sum += texture(uShadowMap, vec3(clamp(uv + vec2( stepUv.x,  stepUv.y), uvMin, uvMax), refZ)) * 1.0;
  return sum / 16.0;
}
#endif`;

const FOG_HELPER = `
#ifdef USE_FOG
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
vec3 m3dApplyFog(vec3 col, vec3 wp) {
  float d = length(uCameraPos - wp);
  float fd = d * uFogDensity;
  float f = uFogDensity > 0.0 ? 1.0 - exp(-(fd * fd)) : smoothstep(uFogNear, max(uFogNear + 1e-4, uFogFar), d);
  return mix(col, m3dInput(uFogColor), f);
}
#endif`;

// 1) TOON / ANIME (Cel-shading con bandas, sombra tintada, rim light y contorno tinta)
export const TOON_VERT = `
out vec2 vUv;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out float vModelSign;
uniform mat3 uUvMatrix;
void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vColor = aColor;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`;

export const TOON_FRAG = `
in vec2 vUv;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in float vModelSign;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uAmbient;
uniform vec3 uDirColor[4];
uniform vec3 uDirDir[4];
uniform int uDirCount;
uniform vec3 uPointPos[4];
uniform vec3 uPointColor[4];
uniform float uPointDist[4];
uniform float uPointDecay[4];
uniform int uPointCount;
uniform vec3 uSpotPos[4];
uniform vec3 uSpotDir[4];
uniform vec3 uSpotColor[4];
uniform float uSpotDist[4];
uniform float uSpotDecay[4];
uniform float uSpotCosOuter[4];
uniform float uSpotCosInner[4];
uniform int uSpotCount;
uniform float uShininess;
uniform float uSpecular;
uniform float uSteps;
uniform float uSmoothness;
uniform vec3 uShadowColor;
uniform float uShadowTint;
uniform vec3 uRimColor;
uniform float uRimPower;
uniform float uRimStrength;
uniform vec3 uInkColor;
uniform float uInkWidth;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
${SHADOW_HELPER}
${FOG_HELPER}

float m3dToonBand(float raw, float steps, float sm) {
  float s = max(1.0, floor(steps + 0.5));
  float scaled = clamp(raw, 0.0, 1.0) * s;
  float idx = floor(scaled);
  float frac = scaled - idx;
  float w = clamp(sm, 0.002, 0.45);
  float stepped = (idx + smoothstep(0.5 - w, 0.5 + w, frac)) / s;
  return clamp(stepped, 0.0, 1.0);
}

void main() {
  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float nl = dot(vNormal, vNormal);
  vec3 n = nl > 1e-10 ? vNormal * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) n = -n;

  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);

  vec3 directLight = vec3(0.0);
  float maxBand = 0.0;
  vec3 specLight = vec3(0.0);

  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) break;
    float ndl = max(dot(n, -uDirDir[i]), 0.0);
    float att = 1.0;
    #ifdef USE_SHADOW
    if (i == uShadowLight) att = mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    float band = m3dToonBand(ndl * att, uSteps, uSmoothness);
    maxBand = max(maxBand, band);
    directLight += uDirColor[i] * band;
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = -uDirDir[i] + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      float nh = max(dot(n, h), 0.0);
      float sp = smoothstep(0.45, 0.52, pow(nh, uShininess));
      specLight += uDirColor[i] * sp * uSpecular * att;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) break;
    vec3 d = uPointPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float att = 1.0 / max(pow(max(dist, 1e-4), uPointDecay[i]), 0.01);
    if (uPointDist[i] > 0.0) {
      float pr = dist / uPointDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    float ndl = max(dot(n, ldir), 0.0);
    float sh = 1.0;
    #ifdef USE_SHADOW
    if (8 + i == uShadowLight) sh = mix(1.0, m3dPointShadowAt(vWorldPos, ndl, uPointPos[i]), uShadowStrength);
    #endif
    float band = m3dToonBand(ndl * clamp(att, 0.0, 1.0) * sh, uSteps, uSmoothness);
    maxBand = max(maxBand, band);
    directLight += uPointColor[i] * band * clamp(att, 0.0, 1.5);
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      float nh = max(dot(n, h), 0.0);
      float sp = smoothstep(0.45, 0.52, pow(nh, uShininess));
      specLight += uPointColor[i] * sp * uSpecular * clamp(att, 0.0, 1.5) * sh;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uSpotCount) break;
    vec3 d = uSpotPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float theta = dot(-ldir, normalize(uSpotDir[i]));
    float spotFactor = smoothstep(uSpotCosOuter[i], uSpotCosInner[i], theta);
    if (spotFactor <= 0.0) continue;
    float att = 1.0 / max(pow(max(dist, 1e-4), uSpotDecay[i]), 0.01);
    if (uSpotDist[i] > 0.0) {
      float pr = dist / uSpotDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    att *= spotFactor;
    float ndl = max(dot(n, ldir), 0.0);
    float sh = 1.0;
    #ifdef USE_SHADOW
    if (4 + i == uShadowLight) sh = mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    float band = m3dToonBand(ndl * clamp(att, 0.0, 1.0) * sh, uSteps, uSmoothness);
    maxBand = max(maxBand, band);
    directLight += uSpotColor[i] * band * clamp(att, 0.0, 1.5);
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      float nh = max(dot(n, h), 0.0);
      float sp = smoothstep(0.45, 0.52, pow(nh, uShininess));
      specLight += uSpotColor[i] * sp * uSpecular * clamp(att, 0.0, 1.5) * sh;
    }
  }

  vec3 litCol = base.rgb * (uAmbient + directLight);
  vec3 shadowCol = base.rgb * m3dInput(uShadowColor);
  float inShadow = 1.0 - smoothstep(0.05, 0.55, maxBand);
  vec3 outc = mix(litCol, mix(litCol, shadowCol, clamp(uShadowTint, 0.0, 1.0)), inShadow);
  outc += specLight * 0.65;

  float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
  float fresnel = 1.0 - ndv;
  if (uRimStrength > 0.001) {
    float rim = smoothstep(0.45, 0.62, pow(fresnel, max(0.3, uRimPower))) * (0.35 + 0.65 * maxBand);
    outc += m3dInput(uRimColor) * rim * uRimStrength;
  }

  if (uInkWidth > 0.001) {
    float edgeT = clamp(1.0 - uInkWidth, 0.05, 0.98);
    float inkMask = smoothstep(edgeT - 0.03, edgeT + 0.02, fresnel);
    outc = mix(outc, m3dInput(uInkColor), inkMask);
  }

  #ifdef USE_NEUTRAL
  outc = base.rgb;
  #endif

  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = base.a;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = base.a;
  #else
  float outAlpha = base.a;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;

// 2) HOLOGRAM (Holograma Sci-Fi con scanlines animadas, Fresnel y glitch)
export const HOLOGRAM_VERT = `
out vec2 vUv;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out float vGlitch;
out float vModelSign;
uniform mat3 uUvMatrix;
uniform float uGlitchStrength;

float m3dHash1(float p) {
  return fract(sin(p * 127.1) * 43758.5453123);
}

void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vColor = aColor;

  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  float tBucket = floor(uTime * 14.0);
  float pulse = step(0.82, m3dHash1(tBucket));
  float band = step(0.68, sin(wp.y * 11.0 + uTime * 22.0));
  float g = pulse * band * uGlitchStrength;
  wp.x += (m3dHash1(tBucket + floor(wp.y * 8.0)) - 0.5) * 0.14 * g;
  wp.z += (m3dHash1(tBucket * 1.7 + floor(wp.y * 6.0)) - 0.5) * 0.08 * g;

  vGlitch = g;
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`;

export const HOLOGRAM_FRAG = `
in vec2 vUv;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in float vGlitch;
in float vModelSign;
uniform vec3 uColor;
uniform vec3 uStripeColor;
uniform float uOpacity;
uniform float uFresnelPower;
uniform float uScanlineDensity;
uniform float uScanlineSpeed;
uniform float uGlitchStrength;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
${FOG_HELPER}

void main() {
  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float nl = dot(vNormal, vNormal);
  vec3 n = nl > 1e-10 ? vNormal * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) n = -n;

  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);

  float ndv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, max(0.3, uFresnelPower));

  float scan = 0.5 + 0.5 * sin(vWorldPos.y * uScanlineDensity - uTime * uScanlineSpeed * 6.2831853);
  scan = pow(scan, 2.2);
  float sweep = smoothstep(0.65, 1.0, sin(vWorldPos.y * 2.2 - uTime * 2.1));
  float flicker = 0.92 + 0.08 * sin(uTime * 37.0 + vWorldPos.y * 5.0);

  vec3 stripe = m3dInput(uStripeColor);
  vec3 holoCol = mix(base.rgb, stripe, clamp(fresnel * 0.75 + sweep * 0.5 + vGlitch * 0.6, 0.0, 1.0));
  float energy = (0.28 + 0.72 * fresnel) * (0.45 + 0.55 * scan + 0.45 * sweep) * flicker;
  vec3 outc = holoCol * (0.75 + energy * 1.15);
  float holoAlpha = clamp(0.22 + 0.78 * fresnel + 0.3 * scan + 0.25 * sweep, 0.04, 1.0);
  float alpha = clamp(base.a * holoAlpha, 0.0, 1.0);

  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = alpha;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = alpha;
  #else
  float outAlpha = alpha;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;

// 3) MATCAP (Material Capture: soporta textura o estudio procedural en GLSL)
export const MATCAP_VERT = `
out vec2 vUv;
out vec3 vViewNormal;
out vec4 vColor;
out vec3 vWorldPos;
out float vModelSign;
uniform mat3 uUvMatrix;
void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vec3 worldNormal = NORMAL_MATRIX * m3dNormal;
  vViewNormal = mat3(uView) * worldNormal;
  vColor = aColor;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`;

export const MATCAP_FRAG = `
in vec2 vUv;
in vec3 vViewNormal;
in vec4 vColor;
in vec3 vWorldPos;
in float vModelSign;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uRimColor;
uniform float uGlossiness;
uniform float uMetalness;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
#ifdef USE_MATCAP
uniform sampler2D uMatcap;
#endif
${FOG_HELPER}

void main() {
  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float vl = dot(vViewNormal, vViewNormal);
  vec3 vn = vl > 1e-10 ? vViewNormal * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) vn = -vn;

  vec3 mc;
  #ifdef USE_MATCAP
  vec2 muv = clamp(vn.xy * 0.49 + 0.5, 0.01, 0.99);
  mc = texture(uMatcap, muv).rgb;
  #else
  // MatCap de estudio procedural: luz principal cálida + rebote inferior + fresnel + especular
  vec3 keyDir = normalize(vec3(0.42, 0.68, 0.60));
  vec3 fillDir = normalize(vec3(-0.65, -0.35, 0.45));
  float key = clamp(dot(vn, keyDir), 0.0, 1.0);
  float fill = clamp(dot(vn, fillDir), 0.0, 1.0);
  float hemi = vn.y * 0.5 + 0.5;
  float fresnel = pow(1.0 - clamp(abs(vn.z), 0.0, 1.0), 2.4);

  vec3 studio = mix(vec3(0.16, 0.17, 0.24), vec3(0.95, 0.93, 0.90), 0.28 + 0.72 * pow(key, 0.85));
  studio += vec3(0.20, 0.26, 0.38) * fill * 0.55;
  studio *= mix(0.75, 1.08, hemi);

  vec3 h = normalize(keyDir + vec3(0.0, 0.0, 1.0));
  float specPow = mix(10.0, 140.0, clamp(uGlossiness, 0.0, 1.0));
  float spec = pow(max(dot(vn, h), 0.0), specPow) * mix(0.25, 1.25, clamp(uGlossiness, 0.0, 1.0));

  float metalCurve = smoothstep(-0.3, 0.85, vn.y + sin(vn.x * 3.1) * 0.15);
  vec3 metalLook = mix(vec3(0.12, 0.14, 0.18), vec3(1.05, 1.04, 1.02), metalCurve);

  mc = mix(studio, metalLook, clamp(uMetalness, 0.0, 1.0));
  mc += vec3(1.0, 0.98, 0.94) * spec;
  mc += m3dInput(uRimColor) * fresnel * 0.45;
  #endif

  vec3 outc = base.rgb * mc;
  #ifdef USE_NEUTRAL
  outc = base.rgb;
  #endif
  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = 1.0;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = clamp(base.a / max(uAlphaCutoff, 0.01), 0.0, 1.0);
  #else
  float outAlpha = base.a;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;

// 4) FRESNEL / IRIDESCENCE (Campo de energía / cristal iridiscente animado)
export const FRESNEL_VERT = `
out vec2 vUv;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out float vModelSign;
uniform mat3 uUvMatrix;
void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vColor = aColor;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`;

export const FRESNEL_FRAG = `
in vec2 vUv;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in float vModelSign;
uniform vec3 uColor;
uniform vec3 uRimColor;
uniform float uOpacity;
uniform float uFresnelPower;
uniform float uFresnelIntensity;
uniform float uIridescence;
uniform float uPulseSpeed;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
${FOG_HELPER}

vec3 m3dRainbow(float t) {
  return 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
}

void main() {
  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float nl = dot(vNormal, vNormal);
  vec3 n = nl > 1e-10 ? vNormal * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) n = -n;

  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);

  float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, max(0.25, uFresnelPower));
  float pulse = 0.86 + 0.14 * sin(uTime * uPulseSpeed * 3.0 + vWorldPos.y * 3.5);

  vec3 rimBase = m3dInput(uRimColor);
  vec3 irid = m3dRainbow(fresnel * 1.1 + uTime * 0.12 + dot(n, vec3(0.3, 0.6, 0.2)) * 0.35);
  vec3 rimCol = mix(rimBase, irid, clamp(uIridescence, 0.0, 1.0));

  float coreShade = 0.35 + 0.65 * ndv;
  vec3 outc = base.rgb * coreShade + rimCol * fresnel * uFresnelIntensity * pulse;
  float alpha = base.a < 0.999 ? clamp(base.a * mix(0.28, 1.35, fresnel), 0.0, 1.0) : base.a;

  #ifdef USE_NEUTRAL
  outc = base.rgb;
  alpha = base.a;
  #endif

  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = alpha;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = alpha;
  #else
  float outAlpha = alpha;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;

// 5) DISSOLVE (Desintegración procedural 3D con borde incandescente + iluminación/sombras)
export const DISSOLVE_VERT = `
out vec2 vUv;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out vec3 vLocalPos;
out float vModelSign;
uniform mat3 uUvMatrix;
void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vColor = aColor;
  vLocalPos = m3dPos;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`;

export const DISSOLVE_FRAG = `
in vec2 vUv;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in vec3 vLocalPos;
in float vModelSign;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uAmbient;
uniform vec3 uDirColor[4];
uniform vec3 uDirDir[4];
uniform int uDirCount;
uniform vec3 uPointPos[4];
uniform vec3 uPointColor[4];
uniform float uPointDist[4];
uniform float uPointDecay[4];
uniform int uPointCount;
uniform vec3 uSpotPos[4];
uniform vec3 uSpotDir[4];
uniform vec3 uSpotColor[4];
uniform float uSpotDist[4];
uniform float uSpotDecay[4];
uniform float uSpotCosOuter[4];
uniform float uSpotCosInner[4];
uniform int uSpotCount;
uniform float uShininess;
uniform float uSpecular;
uniform float uProgress;
uniform float uAutoAnimate;
uniform float uSpeed;
uniform vec3 uEdgeColor;
uniform float uEdgeWidth;
uniform float uNoiseScale;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
${SHADOW_HELPER}
${FOG_HELPER}

float m3dHash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float m3dNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(m3dHash3(i + vec3(0.0, 0.0, 0.0)), m3dHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(m3dHash3(i + vec3(0.0, 1.0, 0.0)), m3dHash3(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(m3dHash3(i + vec3(0.0, 0.0, 1.0)), m3dHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(m3dHash3(i + vec3(0.0, 1.0, 1.0)), m3dHash3(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

void main() {
  vec3 p = vLocalPos * max(0.1, uNoiseScale);
  float nVal = 0.68 * m3dNoise3(p) + 0.32 * m3dNoise3(p * 2.13 + vec3(4.2, 1.7, 8.9));
  float thresh = uAutoAnimate > 0.5
    ? (0.5 - 0.5 * cos(uTime * uSpeed * 2.2)) * 1.04
    : clamp(uProgress, 0.0, 1.0) * 1.04;
  if (nVal < thresh) discard;

  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float nl = dot(vNormal, vNormal);
  vec3 n = nl > 1e-10 ? vNormal * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) n = -n;

  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);

  vec3 diffLight = uAmbient;
  vec3 specLight = vec3(0.0);

  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) break;
    float ndl = max(dot(n, -uDirDir[i]), 0.0);
    float att = 1.0;
    #ifdef USE_SHADOW
    if (i == uShadowLight) att = mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    diffLight += uDirColor[i] * ndl * att;
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = -uDirDir[i] + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uDirColor[i] * pow(max(dot(n, h), 0.0), uShininess) * uSpecular * att;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) break;
    vec3 d = uPointPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float att = 1.0 / max(pow(max(dist, 1e-4), uPointDecay[i]), 0.01);
    if (uPointDist[i] > 0.0) {
      float pr = dist / uPointDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    float ndl = max(dot(n, ldir), 0.0);
    #ifdef USE_SHADOW
    if (8 + i == uShadowLight) att *= mix(1.0, m3dPointShadowAt(vWorldPos, ndl, uPointPos[i]), uShadowStrength);
    #endif
    diffLight += uPointColor[i] * ndl * att;
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uPointColor[i] * pow(max(dot(n, h), 0.0), uShininess) * uSpecular * att;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uSpotCount) break;
    vec3 d = uSpotPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float theta = dot(-ldir, normalize(uSpotDir[i]));
    float spotFactor = smoothstep(uSpotCosOuter[i], uSpotCosInner[i], theta);
    if (spotFactor <= 0.0) continue;
    float att = 1.0 / max(pow(max(dist, 1e-4), uSpotDecay[i]), 0.01);
    if (uSpotDist[i] > 0.0) {
      float pr = dist / uSpotDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    att *= spotFactor;
    float ndl = max(dot(n, ldir), 0.0);
    #ifdef USE_SHADOW
    if (4 + i == uShadowLight) att *= mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    diffLight += uSpotColor[i] * ndl * att;
    if (uShininess > 0.5 && ndl > 0.0) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uSpotColor[i] * pow(max(dot(n, h), 0.0), uShininess) * uSpecular * att;
    }
  }

  vec3 outc = base.rgb * diffLight + specLight;
  float edgeBand = 1.0 - smoothstep(thresh, thresh + max(0.005, uEdgeWidth), nVal);
  if (thresh > 0.001) {
    outc = mix(outc, m3dInput(uEdgeColor) * 2.4, edgeBand);
  }

  #ifdef USE_NEUTRAL
  outc = base.rgb;
  #endif

  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = 1.0;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = clamp(base.a / max(uAlphaCutoff, 0.01), 0.0, 1.0);
  #else
  float outAlpha = base.a;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;

// 6) MIRROR (Reflejos en tiempo real: plano y entorno 360 grados)
export const MIRROR_VERT = `
out vec2 vUv;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out vec4 vMirrorClip;
out float vModelSign;
uniform mat3 uUvMatrix;
uniform mat4 uMirrorMatrix;
void main() {
  #ifdef USE_MAP_UV1
  vec2 rawUv = aUv1;
  #else
  vec2 rawUv = aUv;
  #endif
  vUv = (uUvMatrix * vec3(rawUv, 1.0)).xy;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vColor = aColor;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(m3dPos, 1.0);
  vWorldPos = wp.xyz;
  vMirrorClip = uMirrorMatrix * wp;
  gl_Position = uProjection * uView * wp;
}`;

export const MIRROR_FRAG = `
in vec2 vUv;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in vec4 vMirrorClip;
in float vModelSign;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uAmbient;
uniform vec3 uDirColor[4];
uniform vec3 uDirDir[4];
uniform int uDirCount;
uniform vec3 uPointPos[4];
uniform vec3 uPointColor[4];
uniform float uPointDist[4];
uniform float uPointDecay[4];
uniform int uPointCount;
uniform vec3 uSpotPos[4];
uniform vec3 uSpotDir[4];
uniform vec3 uSpotColor[4];
uniform float uSpotDist[4];
uniform float uSpotDecay[4];
uniform float uSpotCosOuter[4];
uniform float uSpotCosInner[4];
uniform int uSpotCount;
uniform float uShininess;
uniform float uSpecular;
uniform float uReflectivity;
uniform float uRoughness;
uniform float uFresnel;
uniform float uMirrorMode;
uniform float uDistortion;
uniform vec4 uMirrorBounds;
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
#ifdef USE_REFLECTIONMAP
uniform sampler2D uReflectionMap;
#endif
${SHADOW_HELPER}
${FOG_HELPER}

#ifdef USE_REFLECTIONMAP
vec3 m3dSampleMirrorAtlas(vec3 dir) {
  vec3 av = abs(dir);
  float major = max(av.x, max(av.y, av.z));
  major = max(major, 1e-5);
  float face = 0.0;
  float ndcX = 0.0;
  float ndcY = 0.0;
  if (av.x >= av.y && av.x >= av.z) {
    if (dir.x >= 0.0) { face = 0.0; ndcX = dir.z / major; ndcY = dir.y / major; }
    else              { face = 1.0; ndcX = -dir.z / major; ndcY = dir.y / major; }
  } else if (av.y >= av.x && av.y >= av.z) {
    if (dir.y >= 0.0) { face = 2.0; ndcX = dir.x / major; ndcY = dir.z / major; }
    else              { face = 3.0; ndcX = dir.x / major; ndcY = -dir.z / major; }
  } else {
    if (dir.z >= 0.0) { face = 4.0; ndcX = -dir.x / major; ndcY = dir.y / major; }
    else              { face = 5.0; ndcX = dir.x / major; ndcY = dir.y / major; }
  }

  float col = mod(face, 3.0);
  float row = floor(face / 3.0);
  vec2 texSize = max(vec2(textureSize(uReflectionMap, 0)), vec2(1.0));
  vec2 texel = 1.0 / texSize;
  float x0 = floor(col * texSize.x / 3.0);
  float x1 = floor((col + 1.0) * texSize.x / 3.0);
  float y0 = floor(row * texSize.y / 2.0);
  float y1 = floor((row + 1.0) * texSize.y / 2.0);
  vec2 tileScale = vec2(max(1.0, x1 - x0), max(1.0, y1 - y0)) * texel;
  vec2 tileOrig = vec2(x0, y0) * texel;
  vec2 tileUv = vec2(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5);
  vec2 uvMin = tileOrig + 0.75 * texel;
  vec2 uvMax = vec2(x1, y1) * texel - 0.75 * texel;
  vec2 uv = clamp(tileOrig + clamp(tileUv, 0.0, 1.0) * tileScale, uvMin, uvMax);
  return texture(uReflectionMap, uv).rgb;
}

vec3 m3dSampleCubeReflection(vec3 reflDir, vec3 n, float rough) {
  if (rough <= 0.008) return m3dSampleMirrorAtlas(reflDir);
  vec3 upAxis = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(upAxis, reflDir));
  vec3 t2 = cross(reflDir, t1);
  float spread = rough * 0.24;
  vec3 acc = m3dSampleMirrorAtlas(reflDir) * 2.0;
  acc += m3dSampleMirrorAtlas(normalize(reflDir + t1 * spread));
  acc += m3dSampleMirrorAtlas(normalize(reflDir - t1 * spread));
  acc += m3dSampleMirrorAtlas(normalize(reflDir + t2 * spread));
  acc += m3dSampleMirrorAtlas(normalize(reflDir - t2 * spread));
  return acc / 6.0;
}

vec3 m3dSamplePlanarReflection(vec4 clipPos, float rough, vec2 waveOff) {
  float invW = 1.0 / max(abs(clipPos.w), 1e-4);
  vec2 ndc = clipPos.xy * invW;
  vec2 texSize = max(vec2(textureSize(uReflectionMap, 0)), vec2(1.0));
  vec2 margin = 0.75 / texSize;
  vec2 uv = clamp(ndc * 0.5 + 0.5 + waveOff, margin, 1.0 - margin);
  if (rough <= 0.008) return texture(uReflectionMap, uv).rgb;
  vec2 blurOff = vec2(rough * 0.045);
  vec3 acc = texture(uReflectionMap, uv).rgb * 2.0;
  acc += texture(uReflectionMap, clamp(uv + vec2(blurOff.x, 0.0), margin, 1.0 - margin)).rgb;
  acc += texture(uReflectionMap, clamp(uv - vec2(blurOff.x, 0.0), margin, 1.0 - margin)).rgb;
  acc += texture(uReflectionMap, clamp(uv + vec2(0.0, blurOff.y), margin, 1.0 - margin)).rgb;
  acc += texture(uReflectionMap, clamp(uv - vec2(0.0, blurOff.y), margin, 1.0 - margin)).rgb;
  return acc / 6.0;
}
#endif

void main() {
  vec4 base = vec4(m3dInput(uColor), uOpacity);
  #ifdef USE_MAP
  base *= texture(uMap, vUv);
  #endif
  #ifdef USE_COLOR
  base.rgb *= m3dInput(vColor.rgb);
  base.a *= vColor.a;
  #endif
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (base.a >= uAlphaCutoff || base.a <= 0.002) discard;
  #else
  if (base.a < uAlphaCutoff) discard;
  #endif
  #endif

  float nl = dot(vNormal, vNormal);
  vec3 n = nl > 1e-10 ? vNormal * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) n = -n;

  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);
  vec3 reflDir = normalize(reflect(-viewDir, n));

  float rough = clamp(uRoughness, 0.0, 0.5);
  vec2 waveOff = vec2(
    sin(vWorldPos.y * 14.0 + uTime * 2.1 + vWorldPos.x * 7.0),
    cos(vWorldPos.x * 13.0 - uTime * 1.8 + vWorldPos.z * 9.0)
  ) * (uDistortion * 0.03);
  if (uDistortion > 0.0001) {
    reflDir = normalize(reflDir + vec3(waveOff.x, waveOff.y, -waveOff.x) * 2.2);
  }

  vec3 reflCol;
  #ifdef USE_REFLECTIONMAP
  if (uMirrorMode < 0.5) {
    reflCol = m3dSamplePlanarReflection(vMirrorClip, rough, waveOff);
  } else {
    vec3 sampleDir = reflDir;
    if (uMirrorBounds.w > 0.001) {
      vec3 rel = vWorldPos - uMirrorBounds.xyz;
      float rEnv = max(uMirrorBounds.w, length(rel) + 0.05);
      float b = dot(rel, reflDir);
      float c = dot(rel, rel) - rEnv * rEnv;
      float disc = max(b * b - c, 0.0);
      float tHit = max(-b + sqrt(disc), 0.001);
      sampleDir = normalize(rel + reflDir * tHit);
    }
    reflCol = m3dSampleCubeReflection(sampleDir, n, rough);
  }
  #else
  float skyT = smoothstep(-0.25, 0.65, reflDir.y);
  reflCol = mix(vec3(0.08, 0.10, 0.14), vec3(0.55, 0.68, 0.85), skyT);
  #endif

  vec3 diffLight = uAmbient;
  vec3 specLight = vec3(0.0);
  float specShin = max(16.0, mix(uShininess > 1.0 ? uShininess : 96.0, 16.0, rough * 1.6));
  float specGain = uSpecular * (1.0 - rough * 1.1);

  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) break;
    float ndl = max(dot(n, -uDirDir[i]), 0.0);
    float att = 1.0;
    #ifdef USE_SHADOW
    if (i == uShadowLight) att = mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    diffLight += uDirColor[i] * ndl * att;
    if (ndl > 0.0 && specGain > 0.001) {
      vec3 hv = -uDirDir[i] + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uDirColor[i] * pow(max(dot(n, h), 0.0), specShin) * specGain * 0.45 * att;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) break;
    vec3 d = uPointPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float att = 1.0 / max(pow(max(dist, 1e-4), uPointDecay[i]), 0.01);
    if (uPointDist[i] > 0.0) {
      float pr = dist / uPointDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    float ndl = max(dot(n, ldir), 0.0);
    #ifdef USE_SHADOW
    if (8 + i == uShadowLight) att *= mix(1.0, m3dPointShadowAt(vWorldPos, ndl, uPointPos[i]), uShadowStrength);
    #endif
    diffLight += uPointColor[i] * ndl * att;
    if (ndl > 0.0 && specGain > 0.001) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uPointColor[i] * pow(max(dot(n, h), 0.0), specShin) * specGain * 0.45 * att;
    }
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uSpotCount) break;
    vec3 d = uSpotPos[i] - vWorldPos;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float theta = dot(-ldir, normalize(uSpotDir[i]));
    float spotFactor = smoothstep(uSpotCosOuter[i], uSpotCosInner[i], theta);
    if (spotFactor <= 0.0) continue;
    float att = 1.0 / max(pow(max(dist, 1e-4), uSpotDecay[i]), 0.01);
    if (uSpotDist[i] > 0.0) {
      float pr = dist / uSpotDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    att *= spotFactor;
    float ndl = max(dot(n, ldir), 0.0);
    #ifdef USE_SHADOW
    if (4 + i == uShadowLight) att *= mix(1.0, m3dShadowAt(vWorldPos, ndl), uShadowStrength);
    #endif
    diffLight += uSpotColor[i] * ndl * att;
    if (ndl > 0.0 && specGain > 0.001) {
      vec3 hv = ldir + viewDir;
      float hl = dot(hv, hv);
      vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
      specLight += uSpotColor[i] * pow(max(dot(n, h), 0.0), specShin) * specGain * 0.45 * att;
    }
  }

  float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
  float baseRefl = clamp(uReflectivity, 0.0, 1.0);
  float fresnelTerm = pow(1.0 - ndv, 4.0) * clamp(uFresnel, 0.0, 1.0);
  float reflMix = clamp(baseRefl + (1.0 - baseRefl) * fresnelTerm, 0.0, 1.0);
  vec3 tintedRefl = reflCol * base.rgb;
  vec3 diffuseCol = base.rgb * diffLight;
  vec3 outc = mix(diffuseCol, tintedRefl, reflMix) + specLight * (1.0 - baseRefl * 0.45);

  #ifdef USE_NEUTRAL
  outc = mix(base.rgb, tintedRefl, reflMix);
  #endif

  #ifdef USE_FOG
  outc = m3dApplyFog(outc, vWorldPos);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = base.a;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = base.a;
  #else
  float outAlpha = base.a;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`;
