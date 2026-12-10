import { SHADER_NODE_DEFS, cloneShaderGraph } from './ShaderNodeRegistry.js';

function hexToSrgbArray(hex) {
  let s = String(hex || '#ffffff').trim();
  if (s.startsWith('#')) s = s.slice(1);
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  const n = parseInt(s, 16);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function fmtFloat(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.0';
  const s = n.toFixed(4);
  return s.includes('.') ? s : `${s}.0`;
}

function safeId(raw, idx) {
  const clean = String(raw || `n${idx}`).replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[a-zA-Z_]/.test(clean) ? clean : `n_${clean}`;
}

class ParamAllocator {
  constructor() {
    this.values = new Float32Array(64);
    this.count = 0;
    this.bindings = []; // [{ key, startSlot, kind }]
  }

  allocFloat(value, bindingMeta = null) {
    const v = Number.isFinite(+value) ? +value : 0;
    if (this.count >= 64) {
      return { slot: -1, literal: v };
    }
    const slot = this.count++;
    this.values[slot] = v;
    if (bindingMeta) {
      this.bindings.push({ ...bindingMeta, startSlot: slot, length: 1 });
    }
    return { slot, literal: v };
  }

  allocColor(hex, bindingMeta = null) {
    const rgb = hexToSrgbArray(hex);
    if (this.count + 3 > 64) {
      return { slots: [-1, -1, -1], literal: rgb };
    }
    const s0 = this.count;
    this.values[s0] = rgb[0];
    this.values[s0 + 1] = rgb[1];
    this.values[s0 + 2] = rgb[2];
    this.count += 3;
    if (bindingMeta) {
      this.bindings.push({ ...bindingMeta, startSlot: s0, length: 3 });
    }
    return { slots: [s0, s0 + 1, s0 + 2], literal: rgb };
  }

  allocVec3(arr, bindingMeta = null) {
    const v = Array.isArray(arr) ? arr : [0, 0, 0];
    const x = Number.isFinite(+v[0]) ? +v[0] : 0;
    const y = Number.isFinite(+v[1]) ? +v[1] : 0;
    const z = Number.isFinite(+v[2]) ? +v[2] : 0;
    if (this.count + 3 > 64) {
      return { slots: [-1, -1, -1], literal: [x, y, z] };
    }
    const s0 = this.count;
    this.values[s0] = x;
    this.values[s0 + 1] = y;
    this.values[s0 + 2] = z;
    this.count += 3;
    if (bindingMeta) {
      this.bindings.push({ ...bindingMeta, startSlot: s0, length: 3 });
    }
    return { slots: [s0, s0 + 1, s0 + 2], literal: [x, y, z] };
  }
}

function slotExprGlsl(slot, literal) {
  if (slot < 0) return fmtFloat(literal);
  const vec = slot >> 2;
  const comp = ['x', 'y', 'z', 'w'][slot & 3];
  return `uNodeParams[${vec}].${comp}`;
}

function slotExprWgsl(slot, literal) {
  if (slot < 0) return fmtFloat(literal);
  const vec = slot >> 2;
  const comp = ['x', 'y', 'z', 'w'][slot & 3];
  return `uMat.nodeParams[${vec}].${comp}`;
}

function colorExprGlsl(allocRes, isFragment = true) {
  const { slots, literal } = allocRes;
  const raw = `vec3(${slotExprGlsl(slots[0], literal[0])}, ${slotExprGlsl(slots[1], literal[1])}, ${slotExprGlsl(slots[2], literal[2])})`;
  return isFragment ? `m3dInput(${raw})` : raw;
}

function colorExprWgsl(allocRes) {
  const { slots, literal } = allocRes;
  return `m3dInput(vec3<f32>(${slotExprWgsl(slots[0], literal[0])}, ${slotExprWgsl(slots[1], literal[1])}, ${slotExprWgsl(slots[2], literal[2])}))`;
}

function vec3ExprGlsl(allocRes) {
  const { slots, literal } = allocRes;
  return `vec3(${slotExprGlsl(slots[0], literal[0])}, ${slotExprGlsl(slots[1], literal[1])}, ${slotExprGlsl(slots[2], literal[2])})`;
}

function vec3ExprWgsl(allocRes) {
  const { slots, literal } = allocRes;
  return `vec3<f32>(${slotExprWgsl(slots[0], literal[0])}, ${slotExprWgsl(slots[1], literal[1])}, ${slotExprWgsl(slots[2], literal[2])})`;
}

function convertValueGlsl(expr, fromType, toType) {
  if (!expr || fromType === toType) return expr;
  if (fromType === 'float' && (toType === 'color' || toType === 'vector')) {
    return `vec3(${expr})`;
  }
  if ((fromType === 'color' || fromType === 'vector') && toType === 'float') {
    return fromType === 'color'
      ? `dot(${expr}, vec3(0.2126, 0.7152, 0.0722))`
      : `(((${expr}).x + (${expr}).y + (${expr}).z) * 0.3333333)`;
  }
  return expr;
}

function convertValueWgsl(expr, fromType, toType) {
  if (!expr || fromType === toType) return expr;
  if (fromType === 'float' && (toType === 'color' || toType === 'vector')) {
    return `vec3<f32>(${expr})`;
  }
  if ((fromType === 'color' || fromType === 'vector') && toType === 'float') {
    return fromType === 'color'
      ? `dot(${expr}, vec3<f32>(0.2126, 0.7152, 0.0722))`
      : `(((${expr}).x + (${expr}).y + (${expr}).z) * 0.3333333)`;
  }
  return expr;
}

const GLSL_SHARED_HELPERS = `
float m3dHash31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

vec3 m3dHash33(vec3 p3) {
  p3 = fract((p3 + vec3(17.31, 41.17, 73.53)) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float m3dValueNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(m3dHash31(i + vec3(0, 0, 0)), m3dHash31(i + vec3(1, 0, 0)), f.x),
        mix(m3dHash31(i + vec3(0, 1, 0)), m3dHash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(m3dHash31(i + vec3(0, 0, 1)), m3dHash31(i + vec3(1, 0, 1)), f.x),
        mix(m3dHash31(i + vec3(0, 1, 1)), m3dHash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

float m3dFbm3(vec3 p, float detail) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  int oct = clamp(int(floor(detail + 0.5)), 1, 5);
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    sum += amp * m3dValueNoise3(p);
    norm += amp;
    p *= 2.03;
    amp *= 0.5;
  }
  return norm > 0.0 ? sum / norm : sum;
}

struct M3dVoronoiOut {
  float dist;
  float edge;
  vec3 color;
};

M3dVoronoiOut m3dVoronoi3(vec3 p, float randomness) {
  vec3 n = floor(p);
  vec3 f = fract(p);
  float md = 32.0;
  float md2 = 32.0;
  vec3 cellCol = vec3(0.5);
  float rnd = clamp(randomness, 0.0, 1.0);
  for (int k = -1; k <= 1; k++) {
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec3 g = vec3(float(i), float(j), float(k));
        vec3 o = m3dHash33(n + g);
        vec3 r = g + mix(vec3(0.5), o, rnd) - f;
        float d = dot(r, r);
        if (d < md) {
          md2 = md;
          md = d;
          cellCol = o;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
  }
  float f1 = sqrt(max(md, 0.0));
  float f2 = sqrt(max(md2, 0.0));
  return M3dVoronoiOut(f1, max(f2 - f1, 0.0), cellCol);
}

vec3 m3dMapVector(vec3 v, vec3 loc, vec3 rotDeg, vec3 scl) {
  vec3 p = v * scl;
  vec3 r = rotDeg * 0.0174532925;
  float cx = cos(r.x), sx = sin(r.x);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  float cy = cos(r.y), sy = sin(r.y);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  float cz = cos(r.z), sz = sin(r.z);
  p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  return p + loc;
}
`;

const WGSL_SHARED_HELPERS = `
fn m3dHash31(p_in: vec3<f32>) -> f32 {
  var p = fract(p_in * 0.3183099 + 0.1);
  p = p * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

fn m3dHash33(p_in: vec3<f32>) -> vec3<f32> {
  var p3 = fract((p_in + vec3<f32>(17.31, 41.17, 73.53)) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

fn m3dValueNoise3(x: vec3<f32>) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(m3dHash31(i + vec3<f32>(0.0, 0.0, 0.0)), m3dHash31(i + vec3<f32>(1.0, 0.0, 0.0)), f.x),
        mix(m3dHash31(i + vec3<f32>(0.0, 1.0, 0.0)), m3dHash31(i + vec3<f32>(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(m3dHash31(i + vec3<f32>(0.0, 0.0, 1.0)), m3dHash31(i + vec3<f32>(1.0, 0.0, 1.0)), f.x),
        mix(m3dHash31(i + vec3<f32>(0.0, 1.0, 1.0)), m3dHash31(i + vec3<f32>(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

fn m3dFbm3(p_in: vec3<f32>, detail: f32) -> f32 {
  var p = p_in;
  var sum: f32 = 0.0;
  var amp: f32 = 0.5;
  var norm: f32 = 0.0;
  let oct = clamp(i32(floor(detail + 0.5)), 1, 5);
  for (var i: i32 = 0; i < 5; i = i + 1) {
    if (i >= oct) { break; }
    sum = sum + amp * m3dValueNoise3(p);
    norm = norm + amp;
    p = p * 2.03;
    amp = amp * 0.5;
  }
  return select(sum, sum / norm, norm > 0.0);
}

struct M3dVoronoiOut {
  dist: f32,
  edge: f32,
  color: vec3<f32>,
};

fn m3dVoronoi3(p: vec3<f32>, randomness: f32) -> M3dVoronoiOut {
  let n = floor(p);
  let f = fract(p);
  var md: f32 = 32.0;
  var md2: f32 = 32.0;
  var cellCol = vec3<f32>(0.5);
  let rnd = clamp(randomness, 0.0, 1.0);
  for (var k: i32 = -1; k <= 1; k = k + 1) {
    for (var j: i32 = -1; j <= 1; j = j + 1) {
      for (var i: i32 = -1; i <= 1; i = i + 1) {
        let g = vec3<f32>(f32(i), f32(j), f32(k));
        let o = m3dHash33(n + g);
        let r = g + mix(vec3<f32>(0.5), o, rnd) - f;
        let d = dot(r, r);
        if (d < md) {
          md2 = md;
          md = d;
          cellCol = o;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
  }
  let f1 = sqrt(max(md, 0.0));
  let f2 = sqrt(max(md2, 0.0));
  return M3dVoronoiOut(f1, max(f2 - f1, 0.0), cellCol);
}

fn m3dMapVector(v: vec3<f32>, loc: vec3<f32>, rotDeg: vec3<f32>, scl: vec3<f32>) -> vec3<f32> {
  var p = v * scl;
  let r = rotDeg * 0.0174532925;
  let cx = cos(r.x); let sx = sin(r.x);
  p = vec3<f32>(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  let cy = cos(r.y); let sy = sin(r.y);
  p = vec3<f32>(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  let cz = cos(r.z); let sz = sin(r.z);
  p = vec3<f32>(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  return p + loc;
}
`;

const GLSL_FRAGMENT_LIGHTING = `
const float M3D_PI = 3.14159265359;

struct M3dShaderOut {
  vec3 rgb;
  float alpha;
};

vec3 m3dSampleEnv(vec3 dir, float mip) {
  vec3 d = normalize(dir);
  float u = atan(d.z, d.x) * 0.15915494309 + 0.5;
  float v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830988618;
  return textureLod(uEnvMap, vec2(u, v), mip).rgb * max(uEnvGain, 1.0);
}

vec3 m3dEvalSH(vec3 n) {
  vec3 c = uEnvSH[0];
  c += uEnvSH[1] * n.y + uEnvSH[2] * n.z + uEnvSH[3] * n.x;
  c += uEnvSH[4] * (n.x * n.z)
     + uEnvSH[5] * (n.z * n.y)
     + uEnvSH[6] * (3.0 * n.y * n.y - 1.0)
     + uEnvSH[7] * (n.x * n.y)
     + uEnvSH[8] * (n.x * n.x - n.z * n.z);
  return max(c, vec3(0.0));
}

vec2 m3dEnvBRDFApprox(float rough, float ndv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}

#ifdef USE_SHADOW
float shadowAt(vec3 wp, float ndl) {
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
  if (r <= 0.001) return texture(uShadowMap, vec3(p.xy, refZ));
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

float pointShadowAt(vec3 wp, float ndl, vec3 lightPos) {
  vec3 v = wp - lightPos;
  vec3 av = abs(v);
  float major = max(av.x, max(av.y, av.z));
  float nearP = max(0.05, uShadowNear);
  float farP = max(nearP + 0.1, uShadowFar);
  if (major <= nearP || major >= farP) return 1.0;
  float face = 0.0, ndcX = 0.0, ndcY = 0.0;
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
  if (r <= 0.001) return texture(uShadowMap, vec3(uv, refZ));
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
#endif

vec3 m3dBumpNormal(vec3 wp, vec3 n, float h, float strength) {
  vec3 dPosX = dFdx(wp);
  vec3 dPosY = dFdy(wp);
  vec3 r1 = cross(dPosY, n);
  vec3 r2 = cross(n, dPosX);
  float det = dot(dPosX, r1);
  if (abs(det) < 1e-10) return n;
  float dHx = dFdx(h);
  float dHy = dFdy(h);
  float s = sign(det) * strength;
  vec3 surfGrad = s * (dHx * r1 + dHy * r2);
  return normalize(abs(det) * n - surfGrad);
}

M3dShaderOut m3dEvalPrincipled(
  vec3 baseCol, float metallic, float roughIn,
  vec3 emissiveCol, float emissionStrength, float alpha,
  vec3 nIn, vec3 wp, vec3 viewDir
) {
  vec3 n = dot(nIn, nIn) > 1e-10 ? normalize(nIn) : vec3(0.0, 1.0, 0.0);
  #ifdef USE_NEUTRAL
  float rough = clamp(roughIn, 0.04, 1.0);
  float metal = clamp(metallic, 0.0, 1.0);
  float ndv = max(dot(n, viewDir), 1e-4);
  vec3 keyDir = normalize(vec3(0.55, 0.78, 0.45));
  vec3 fillDir = normalize(vec3(-0.6, 0.25, -0.5));
  float ndlKey = max(dot(n, keyDir), 0.0);
  float ndlFill = max(dot(n, fillDir), 0.0);
  float hemi = 0.58 + 0.42 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 studioLight = vec3(hemi * 0.68 + ndlKey * 0.46 + ndlFill * 0.16);
  vec3 diffCol = baseCol * mix(1.0, 0.45, metal) * studioLight;
  vec3 hv = normalize(keyDir + viewDir);
  float ndh = max(dot(n, hv), 0.0);
  float specPow = mix(128.0, 6.0, rough * rough);
  float fresnel = pow(clamp(1.0 - ndv, 0.0, 1.0), 4.0);
  vec3 specCol = mix(vec3(0.04), baseCol, metal);
  vec3 reflDir = reflect(-viewDir, n);
  vec3 studioSky = mix(vec3(0.18, 0.20, 0.24), vec3(0.78, 0.86, 0.96), clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 specTerm = specCol * (pow(ndh, specPow) * (1.25 - rough * 0.75) + studioSky * (0.28 + 0.55 * fresnel) * (1.0 - rough * 0.65));
  return M3dShaderOut(diffCol + specTerm + emissiveCol * max(emissionStrength, 0.0), clamp(alpha, 0.0, 1.0));
  #else
  float rough = clamp(roughIn, 0.04, 1.0);
  float metal = clamp(metallic, 0.0, 1.0);
  vec3 F0 = mix(vec3(0.04), baseCol, metal);
  float ndv = max(dot(n, viewDir), 1e-4);
  float a = rough * rough;
  float a2 = a * a;
  float kDirect = (rough + 1.0) * (rough + 1.0) * 0.125;
  float g1V = ndv / (ndv * (1.0 - kDirect) + kDirect);
  vec3 directLo = vec3(0.0);

  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) break;
    vec3 ldir = -uDirDir[i];
    float ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) continue;
    float att = 1.0;
    #ifdef USE_SHADOW
    if (i == uShadowLight) att = mix(1.0, shadowAt(wp, ndl), uShadowStrength);
    #endif
    vec3 hv = ldir + viewDir;
    float hl = dot(hv, hv);
    vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
    float ndh = max(dot(n, h), 0.0);
    float vdh = max(dot(viewDir, h), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / max(M3D_PI * denom * denom, 1e-6);
    float g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    float G = g1V * g1L;
    vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
    vec3 radiance = uDirColor[i] * M3D_PI * att;
    directLo += (kD * baseCol / M3D_PI + spec) * radiance * ndl;
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) break;
    vec3 d = uPointPos[i] - wp;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) continue;
    float att = 1.0 / max(pow(max(dist, 1e-4), uPointDecay[i]), 0.01);
    if (uPointDist[i] > 0.0) {
      float pr = dist / uPointDist[i];
      float pr2 = pr * pr;
      att *= clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    #ifdef USE_SHADOW
    if (8 + i == uShadowLight) att *= mix(1.0, pointShadowAt(wp, ndl, uPointPos[i]), uShadowStrength);
    #endif
    vec3 hv = ldir + viewDir;
    float hl = dot(hv, hv);
    vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
    float ndh = max(dot(n, h), 0.0);
    float vdh = max(dot(viewDir, h), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / max(M3D_PI * denom * denom, 1e-6);
    float g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    float G = g1V * g1L;
    vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
    vec3 radiance = uPointColor[i] * M3D_PI * att;
    directLo += (kD * baseCol / M3D_PI + spec) * radiance * ndl;
  }

  for (int i = 0; i < 4; i++) {
    if (i >= uSpotCount) break;
    vec3 d = uSpotPos[i] - wp;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) continue;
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
    #ifdef USE_SHADOW
    if (4 + i == uShadowLight) att *= mix(1.0, shadowAt(wp, ndl), uShadowStrength);
    #endif
    vec3 hv = ldir + viewDir;
    float hl = dot(hv, hv);
    vec3 h = hl > 1e-8 ? hv * inversesqrt(hl) : n;
    float ndh = max(dot(n, h), 0.0);
    float vdh = max(dot(viewDir, h), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / max(M3D_PI * denom * denom, 1e-6);
    float g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    float G = g1V * g1L;
    vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
    vec3 radiance = uSpotColor[i] * M3D_PI * att;
    directLo += (kD * baseCol / M3D_PI + spec) * radiance * ndl;
  }

  vec3 ambientTerm = baseCol * (1.0 - metal * 0.65) * uAmbient;
  vec3 reflDir = reflect(-viewDir, n);
  vec3 prefEnv = m3dSampleEnv(reflDir, rough * max(uEnvMaxMip, 0.0));
  vec3 irrEnv = m3dEvalSH(n);
  vec3 iblTerm = vec3(0.0);
  if (uEnvHasMap > 0.5 && uEnvIntensity > 0.0) {
    vec3 F_ibl = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(clamp(1.0 - ndv, 0.0, 1.0), 5.0);
    vec3 kD_ibl = (vec3(1.0) - F_ibl) * (1.0 - metal);
    vec2 brdf = m3dEnvBRDFApprox(rough, ndv);
    vec3 diffIBL = kD_ibl * baseCol * irrEnv;
    vec3 specIBL = prefEnv * max(F_ibl * brdf.x + brdf.y, vec3(0.0));
    iblTerm = (diffIBL + specIBL) * uEnvIntensity;
  } else if (uDirCount + uPointCount + uSpotCount > 0 || dot(uAmbient, vec3(1.0)) > 0.001) {
    vec3 F_ibl = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(clamp(1.0 - ndv, 0.0, 1.0), 5.0);
    vec2 brdf = m3dEnvBRDFApprox(rough, ndv);
    vec3 fallbackEnv = mix(vec3(0.09, 0.10, 0.13), vec3(0.36, 0.43, 0.54), clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0));
    iblTerm = fallbackEnv * max(F_ibl * brdf.x + brdf.y, vec3(0.0)) * (0.35 + 0.65 * metal);
  }
  return M3dShaderOut(directLo + ambientTerm + iblTerm + emissiveCol * max(emissionStrength, 0.0), clamp(alpha, 0.0, 1.0));
  #endif
}

M3dShaderOut m3dEvalToon(
  vec3 baseCol, vec3 shadowCol, float bandsIn, vec3 rimCol, float rimStrength,
  vec3 nIn, vec3 wp, vec3 viewDir
) {
  vec3 n = dot(nIn, nIn) > 1e-10 ? normalize(nIn) : vec3(0.0, 1.0, 0.0);
  #ifdef USE_NEUTRAL
  float bands = max(floor(bandsIn + 0.5), 1.0);
  vec3 keyDir = normalize(vec3(0.55, 0.78, 0.45));
  float ndl = max(dot(n, keyDir), 0.0);
  float q = clamp(floor(clamp(ndl, 0.0, 1.0) * bands + 0.25) / bands, 0.0, 1.0);
  vec3 litCol = mix(shadowCol * baseCol, baseCol, q);
  float fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.0);
  litCol += rimCol * fres * max(rimStrength, 0.0);
  return M3dShaderOut(litCol, 1.0);
  #else
  float bands = max(floor(bandsIn + 0.5), 1.0);
  float lightAccum = 0.0;
  vec3 lightTint = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) break;
    vec3 ldir = -uDirDir[i];
    float ndl = max(dot(n, ldir), 0.0);
    float att = 1.0;
    #ifdef USE_SHADOW
    if (i == uShadowLight) att = mix(1.0, shadowAt(wp, ndl), uShadowStrength);
    #endif
    float w = ndl * att;
    lightAccum += w;
    lightTint += uDirColor[i] * w;
  }
  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) break;
    vec3 d = uPointPos[i] - wp;
    float dist = length(d);
    vec3 ldir = d / max(dist, 1e-4);
    float ndl = max(dot(n, ldir), 0.0);
    float att = 1.0 / max(pow(max(dist, 1e-4), uPointDecay[i]), 0.01);
    if (uPointDist[i] > 0.0) {
      float pr = dist / uPointDist[i];
      att *= clamp(1.0 - pr * pr * pr * pr, 0.0, 1.0);
    }
    float w = ndl * att;
    lightAccum += w;
    lightTint += uPointColor[i] * w;
  }
  float q = clamp(floor(clamp(lightAccum, 0.0, 1.0) * bands + 0.25) / bands, 0.0, 1.0);
  vec3 litCol = mix(shadowCol * baseCol, baseCol * max(lightTint + uAmbient, vec3(0.35)), q);
  float fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.0);
  litCol += rimCol * fres * max(rimStrength, 0.0);
  return M3dShaderOut(litCol, 1.0);
  #endif
}
`;

const WGSL_FRAGMENT_LIGHTING = `
struct M3dShaderOut {
  rgb: vec3<f32>,
  alpha: f32,
};

fn m3dBumpNormal(wp: vec3<f32>, n: vec3<f32>, h: f32, strength: f32) -> vec3<f32> {
  let dPosX = dpdx(wp);
  let dPosY = dpdy(wp);
  let dHx = dpdx(h);
  let dHy = dpdy(h);
  let r1 = cross(dPosY, n);
  let r2 = cross(n, dPosX);
  let det = dot(dPosX, r1);
  let s = sign(det) * strength;
  let surfGrad = s * (dHx * r1 + dHy * r2);
  let perturbed = abs(det) * n - surfGrad;
  let pLenSq = dot(perturbed, perturbed);
  let safePerturbed = select(n, perturbed * inverseSqrt(max(pLenSq, 1e-20)), pLenSq > 1e-20);
  return select(n, safePerturbed, abs(det) >= 1e-10);
}

fn m3dEvalPrincipled(
  baseCol: vec3<f32>, metallic: f32, roughIn: f32,
  emissiveCol: vec3<f32>, emissionStrength: f32, alpha: f32,
  nIn: vec3<f32>, wp: vec3<f32>, viewDir: vec3<f32>
) -> M3dShaderOut {
  let nl = dot(nIn, nIn);
  let n = select(vec3<f32>(0.0, 1.0, 0.0), nIn * inverseSqrt(nl), nl > 1e-10);
#ifdef USE_NEUTRAL
  let rough = clamp(roughIn, 0.04, 1.0);
  let metal = clamp(metallic, 0.0, 1.0);
  let ndv = max(dot(n, viewDir), 1e-4);
  let keyDir = normalize(vec3<f32>(0.55, 0.78, 0.45));
  let fillDir = normalize(vec3<f32>(-0.6, 0.25, -0.5));
  let ndlKey = max(dot(n, keyDir), 0.0);
  let ndlFill = max(dot(n, fillDir), 0.0);
  let hemi = 0.58 + 0.42 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  let studioLight = vec3<f32>(hemi * 0.68 + ndlKey * 0.46 + ndlFill * 0.16);
  let diffCol = baseCol * mix(1.0, 0.45, metal) * studioLight;
  let hv = normalize(keyDir + viewDir);
  let ndh = max(dot(n, hv), 0.0);
  let specPow = mix(128.0, 6.0, rough * rough);
  let fresnel = pow(clamp(1.0 - ndv, 0.0, 1.0), 4.0);
  let specCol = mix(vec3<f32>(0.04), baseCol, metal);
  let reflDir = reflect(-viewDir, n);
  let studioSky = mix(vec3<f32>(0.18, 0.20, 0.24), vec3<f32>(0.78, 0.86, 0.96), clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0));
  let specTerm = specCol * (pow(ndh, specPow) * (1.25 - rough * 0.75) + studioSky * (0.28 + 0.55 * fresnel) * (1.0 - rough * 0.65));
  return M3dShaderOut(diffCol + specTerm + emissiveCol * max(emissionStrength, 0.0), clamp(alpha, 0.0, 1.0));
#else
  let PI: f32 = 3.14159265359;
  let rough = clamp(roughIn, 0.04, 1.0);
  let metal = clamp(metallic, 0.0, 1.0);
  let F0 = mix(vec3<f32>(0.04), baseCol, metal);
  let ndv = max(dot(n, viewDir), 1e-4);
  let a = rough * rough;
  let a2 = a * a;
  let kDirect = (rough + 1.0) * (rough + 1.0) * 0.125;
  let g1V = ndv / (ndv * (1.0 - kDirect) + kDirect);

  let ambient = uGlobals.ambient_dirCount.xyz;
  let dirCount = i32(uGlobals.ambient_dirCount.w + 0.5);
  let pointCount = i32(uGlobals.fogParams.z + 0.5);
  let spotCount = i32(uGlobals.spotMeta.x + 0.5);
  let shadowLight = i32(round(uGlobals.fogParams.w));
  let shadowStrength = uGlobals.shadowParams.z;
  let envInt = uGlobals.envParams.x;
  let envHas = uGlobals.envParams.y;
  let envMaxMip = uGlobals.envParams.z;

  var directLo = vec3<f32>(0.0);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (i >= dirCount) { break; }
    let ldir = -uGlobals.dirDir[i].xyz;
    let ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) { continue; }
    var att: f32 = 1.0;
#ifdef USE_SHADOW
    if (i == shadowLight) { att = mix(1.0, m3dShadowAt(wp, ndl), shadowStrength); }
#endif
    let hv = ldir + viewDir;
    let hl = dot(hv, hv);
    let h = select(n, hv * inverseSqrt(hl), hl > 1e-8);
    let ndh = max(dot(n, h), 0.0);
    let vdh = max(dot(viewDir, h), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / max(PI * denom * denom, 1e-6);
    let g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    let G = g1V * g1L;
    let F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    let kD = (vec3<f32>(1.0) - F) * (1.0 - metal);
    let radiance = uGlobals.dirColor[i].xyz * PI * att;
    directLo = directLo + (kD * baseCol / PI + spec) * radiance * ndl;
  }

  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (i >= pointCount) { break; }
    let d = uGlobals.pointPos[i].xyz - wp;
    let dist = length(d);
    let ldir = d / max(dist, 1e-4);
    let ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) { continue; }
    var att = 1.0 / max(pow(max(dist, 1e-4), uGlobals.pointColor[i].w), 0.01);
    let pDist = uGlobals.pointPos[i].w;
    if (pDist > 0.0) {
      let pr = dist / pDist;
      let pr2 = pr * pr;
      att = att * clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
#ifdef USE_SHADOW
    if (8 + i == shadowLight) { att = att * mix(1.0, m3dPointShadowAt(wp, ndl, uGlobals.pointPos[i].xyz), shadowStrength); }
#endif
    let hv = ldir + viewDir;
    let hl = dot(hv, hv);
    let h = select(n, hv * inverseSqrt(hl), hl > 1e-8);
    let ndh = max(dot(n, h), 0.0);
    let vdh = max(dot(viewDir, h), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / max(PI * denom * denom, 1e-6);
    let g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    let G = g1V * g1L;
    let F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    let kD = (vec3<f32>(1.0) - F) * (1.0 - metal);
    let radiance = uGlobals.pointColor[i].xyz * PI * att;
    directLo = directLo + (kD * baseCol / PI + spec) * radiance * ndl;
  }

  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (i >= spotCount) { break; }
    let d = uGlobals.spotPos[i].xyz - wp;
    let dist = length(d);
    let ldir = d / max(dist, 1e-4);
    let ndl = max(dot(n, ldir), 0.0);
    if (ndl <= 0.0) { continue; }
    let theta = dot(-ldir, normalize(uGlobals.spotDir[i].xyz));
    let spotFactor = smoothstep(uGlobals.spotColor[i].w, uGlobals.spotCone[i].x, theta);
    if (spotFactor <= 0.0) { continue; }
    var att = 1.0 / max(pow(max(dist, 1e-4), uGlobals.spotDir[i].w), 0.01);
    let sDist = uGlobals.spotPos[i].w;
    if (sDist > 0.0) {
      let pr = dist / sDist;
      let pr2 = pr * pr;
      att = att * clamp(1.0 - pr2 * pr2, 0.0, 1.0);
    }
    att = att * spotFactor;
#ifdef USE_SHADOW
    if (4 + i == shadowLight) { att = att * mix(1.0, m3dShadowAt(wp, ndl), shadowStrength); }
#endif
    let hv = ldir + viewDir;
    let hl = dot(hv, hv);
    let h = select(n, hv * inverseSqrt(hl), hl > 1e-8);
    let ndh = max(dot(n, h), 0.0);
    let vdh = max(dot(viewDir, h), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / max(PI * denom * denom, 1e-6);
    let g1L = ndl / (ndl * (1.0 - kDirect) + kDirect);
    let G = g1V * g1L;
    let F = F0 + (1.0 - F0) * pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
    let kD = (vec3<f32>(1.0) - F) * (1.0 - metal);
    let radiance = uGlobals.spotColor[i].xyz * PI * att;
    directLo = directLo + (kD * baseCol / PI + spec) * radiance * ndl;
  }

  let ambientTerm = baseCol * (1.0 - metal * 0.65) * ambient;
  let reflDir = reflect(-viewDir, n);
  let prefEnv = m3dSampleEnv(reflDir, rough * max(envMaxMip, 0.0));
  let irrEnv = m3dEvalSH(n);
  var iblTerm = vec3<f32>(0.0);
  if (envHas > 0.5 && envInt > 0.0) {
    let F_ibl = F0 + (max(vec3<f32>(1.0 - rough), F0) - F0) * pow(clamp(1.0 - ndv, 0.0, 1.0), 5.0);
    let kD_ibl = (vec3<f32>(1.0) - F_ibl) * (1.0 - metal);
    let brdf = m3dEnvBRDFApprox(rough, ndv);
    let diffIBL = kD_ibl * baseCol * irrEnv;
    let specIBL = prefEnv * max(F_ibl * brdf.x + brdf.y, vec3<f32>(0.0));
    iblTerm = (diffIBL + specIBL) * envInt;
  } else if (dirCount + pointCount + spotCount > 0 || dot(ambient, vec3<f32>(1.0)) > 0.001) {
    let F_ibl = F0 + (max(vec3<f32>(1.0 - rough), F0) - F0) * pow(clamp(1.0 - ndv, 0.0, 1.0), 5.0);
    let brdf = m3dEnvBRDFApprox(rough, ndv);
    let fallbackEnv = mix(vec3<f32>(0.09, 0.10, 0.13), vec3<f32>(0.36, 0.43, 0.54), clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0));
    iblTerm = fallbackEnv * max(F_ibl * brdf.x + brdf.y, vec3<f32>(0.0)) * (0.35 + 0.65 * metal);
  }
  return M3dShaderOut(directLo + ambientTerm + iblTerm + emissiveCol * max(emissionStrength, 0.0), clamp(alpha, 0.0, 1.0));
#endif
}

fn m3dEvalToon(
  baseCol: vec3<f32>, shadowCol: vec3<f32>, bandsIn: f32, rimCol: vec3<f32>, rimStrength: f32,
  nIn: vec3<f32>, wp: vec3<f32>, viewDir: vec3<f32>
) -> M3dShaderOut {
  let nl = dot(nIn, nIn);
  let n = select(vec3<f32>(0.0, 1.0, 0.0), nIn * inverseSqrt(nl), nl > 1e-10);
#ifdef USE_NEUTRAL
  let bands = max(floor(bandsIn + 0.5), 1.0);
  let keyDir = normalize(vec3<f32>(0.55, 0.78, 0.45));
  let ndl = max(dot(n, keyDir), 0.0);
  let q = clamp(floor(clamp(ndl, 0.0, 1.0) * bands + 0.25) / bands, 0.0, 1.0);
  var litCol = mix(shadowCol * baseCol, baseCol, q);
  let fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.0);
  litCol = litCol + rimCol * fres * max(rimStrength, 0.0);
  return M3dShaderOut(litCol, 1.0);
#else
  let bands = max(floor(bandsIn + 0.5), 1.0);
  let ambient = uGlobals.ambient_dirCount.xyz;
  let dirCount = i32(uGlobals.ambient_dirCount.w + 0.5);
  let pointCount = i32(uGlobals.fogParams.z + 0.5);
  let shadowLight = i32(round(uGlobals.fogParams.w));
  let shadowStrength = uGlobals.shadowParams.z;
  var lightAccum: f32 = 0.0;
  var lightTint = vec3<f32>(0.0);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (i >= dirCount) { break; }
    let ldir = -uGlobals.dirDir[i].xyz;
    let ndl = max(dot(n, ldir), 0.0);
    var att: f32 = 1.0;
#ifdef USE_SHADOW
    if (i == shadowLight) { att = mix(1.0, m3dShadowAt(wp, ndl), shadowStrength); }
#endif
    let w = ndl * att;
    lightAccum = lightAccum + w;
    lightTint = lightTint + uGlobals.dirColor[i].xyz * w;
  }
  for (var i: i32 = 0; i < 4; i = i + 1) {
    if (i >= pointCount) { break; }
    let d = uGlobals.pointPos[i].xyz - wp;
    let dist = length(d);
    let ldir = d / max(dist, 1e-4);
    let ndl = max(dot(n, ldir), 0.0);
    var att = 1.0 / max(pow(max(dist, 1e-4), uGlobals.pointColor[i].w), 0.01);
    let pDist = uGlobals.pointPos[i].w;
    if (pDist > 0.0) {
      let pr = dist / pDist;
      att = att * clamp(1.0 - pr * pr * pr * pr, 0.0, 1.0);
    }
    let w = ndl * att;
    lightAccum = lightAccum + w;
    lightTint = lightTint + uGlobals.pointColor[i].xyz * w;
  }
  let q = clamp(floor(clamp(lightAccum, 0.0, 1.0) * bands + 0.25) / bands, 0.0, 1.0);
  var litCol = mix(shadowCol * baseCol, baseCol * max(lightTint + ambient, vec3<f32>(0.35)), q);
  let fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.0);
  litCol = litCol + rimCol * fres * max(rimStrength, 0.0);
  return M3dShaderOut(litCol, 1.0);
#endif
}
`;

export function packGraphUniformParams(rawGraph, bindings = []) {
  const graph = cloneShaderGraph(rawGraph);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Float32Array(64);
  for (const b of bindings) {
    const node = nodeMap.get(b.nodeId);
    if (!node) continue;
    if (b.kind === 'input') {
      const val = node.inputValues?.[b.key];
      if (b.valueType === 'color') {
        const rgb = hexToSrgbArray(val);
        out[b.startSlot] = rgb[0];
        out[b.startSlot + 1] = rgb[1];
        out[b.startSlot + 2] = rgb[2];
      } else if (b.valueType === 'vector') {
        const v = Array.isArray(val) ? val : [0, 0, 0];
        out[b.startSlot] = Number.isFinite(+v[0]) ? +v[0] : 0;
        out[b.startSlot + 1] = Number.isFinite(+v[1]) ? +v[1] : 0;
        out[b.startSlot + 2] = Number.isFinite(+v[2]) ? +v[2] : 0;
      } else {
        out[b.startSlot] = Number.isFinite(+val) ? +val : 0;
      }
    } else if (b.kind === 'param') {
      const val = node.params?.[b.key];
      if (b.valueType === 'color') {
        const rgb = hexToSrgbArray(val);
        out[b.startSlot] = rgb[0];
        out[b.startSlot + 1] = rgb[1];
        out[b.startSlot + 2] = rgb[2];
      } else {
        out[b.startSlot] = Number.isFinite(+val) ? +val : 0;
      }
    } else if (b.kind === 'ramp_stop') {
      const stops = Array.isArray(node.params?.stops)
        ? [...node.params.stops].sort((a, b2) => (a.pos ?? 0) - (b2.pos ?? 0))
        : [];
      const stop = stops[b.stopIndex];
      if (stop && b.startSlot >= 0 && b.startSlot + 3 < out.length) {
        out[b.startSlot] = Math.max(0, Math.min(1, Number(stop.pos) || 0));
        const rgb = hexToSrgbArray(stop.color);
        out[b.startSlot + 1] = rgb[0];
        out[b.startSlot + 2] = rgb[1];
        out[b.startSlot + 3] = rgb[2];
      }
    } else if (b.kind === 'ramp_stop_pos') {
      const stops = Array.isArray(node.params?.stops)
        ? [...node.params.stops].sort((a, b2) => (a.pos ?? 0) - (b2.pos ?? 0))
        : [];
      const stop = stops[b.stopIndex];
      if (stop && b.startSlot >= 0 && b.startSlot < out.length) {
        out[b.startSlot] = Math.max(0, Math.min(1, Number(stop.pos) || 0));
      }
    }
  }
  return out;
}

export function compileShaderGraph(rawGraph) {
  const graph = cloneShaderGraph(rawGraph);
  const warnings = [];
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const incomingByNode = new Map();
  for (const l of graph.links) {
    if (!nodeMap.has(l.fromNode) || !nodeMap.has(l.toNode)) continue;
    let map = incomingByNode.get(l.toNode);
    if (!map) { map = new Map(); incomingByNode.set(l.toNode, map); }
    map.set(l.toSocket, l);
  }

  const outNode = graph.nodes.find((n) => n.type === 'material_output');
  const allocator = new ParamAllocator();

  // Pre-allocate uniform parameter slots deterministically by node order so both vertex & fragment share indices
  const sortedNodes = [...graph.nodes].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const nodeParamSlots = new Map();

  for (const node of sortedNodes) {
    const def = SHADER_NODE_DEFS[node.type];
    if (!def) continue;
    const slotInfo = { inputs: {}, params: {}, stops: [] };
    const nodeIncoming = incomingByNode.get(node.id);
    for (const inp of def.inputs || []) {
      if (nodeIncoming?.has(inp.id)) continue;
      const val = node.inputValues?.[inp.id] ?? inp.default;
      if (val === undefined) continue;
      if (inp.type === 'color') {
        slotInfo.inputs[inp.id] = allocator.allocColor(val, { nodeId: node.id, kind: 'input', key: inp.id, valueType: 'color' });
      } else if (inp.type === 'vector') {
        slotInfo.inputs[inp.id] = allocator.allocVec3(val, { nodeId: node.id, kind: 'input', key: inp.id, valueType: 'vector' });
      } else if (inp.type === 'float') {
        slotInfo.inputs[inp.id] = allocator.allocFloat(val, { nodeId: node.id, kind: 'input', key: inp.id, valueType: 'float' });
      }
    }
    for (const p of def.params || []) {
      if (p.type === 'float') {
        const val = node.params?.[p.id] ?? p.default;
        slotInfo.params[p.id] = allocator.allocFloat(val, { nodeId: node.id, kind: 'param', key: p.id, valueType: 'float' });
      } else if (p.type === 'color') {
        const val = node.params?.[p.id] ?? p.default;
        slotInfo.params[p.id] = allocator.allocColor(val, { nodeId: node.id, kind: 'param', key: p.id, valueType: 'color' });
      } else if (p.type === 'color_ramp') {
        const rawStops = Array.isArray(node.params?.stops) && node.params.stops.length ? node.params.stops : p.default;
        const sortedStops = [...rawStops].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0));
        sortedStops.forEach((st, idx) => {
          const posAlloc = allocator.allocFloat(Math.max(0, Math.min(1, Number(st.pos) || 0)));
          const colAlloc = allocator.allocColor(st.color || '#ffffff');
          if (posAlloc.slot >= 0 && colAlloc.slots[0] === posAlloc.slot + 1) {
            allocator.bindings.push({ nodeId: node.id, kind: 'ramp_stop', stopIndex: idx, startSlot: posAlloc.slot, length: 4 });
          } else {
            if (posAlloc.slot >= 0) {
              allocator.bindings.push({ nodeId: node.id, kind: 'ramp_stop_pos', stopIndex: idx, startSlot: posAlloc.slot, length: 1 });
            }
          }
          slotInfo.stops.push({ posAlloc, colAlloc, pos: Number(st.pos) || 0, color: st.color || '#ffffff' });
        });
      }
    }
    nodeParamSlots.set(node.id, slotInfo);
  }

  let usesLighting = false;
  let usesAlpha = false;
  let hasCycle = false;
  let usesImageTex = false;

  const createStageEmitter = (stage, lang) => {
    const isGlsl = lang === 'glsl';
    const isFrag = stage === 'fragment';
    const lines = [];
    const emittedNodes = new Map();
    const visiting = new Set();

    const slotE = (a) => (isGlsl ? slotExprGlsl(a.slot, a.literal) : slotExprWgsl(a.slot, a.literal));
    const colE = (a) => (isGlsl ? colorExprGlsl(a, isFrag) : colorExprWgsl(a));
    const vecE = (a) => (isGlsl ? vec3ExprGlsl(a) : vec3ExprWgsl(a));
    const conv = (expr, fT, tT) => (isGlsl ? convertValueGlsl(expr, fT, tT) : convertValueWgsl(expr, fT, tT));

    const v3Zero = isGlsl ? 'vec3(0.0)' : 'vec3<f32>(0.0)';
    const v3One = isGlsl ? 'vec3(1.0)' : 'vec3<f32>(1.0)';
    const worldPosExpr = isFrag
      ? (isGlsl ? 'vWorldPos' : 'in.vWorldPos')
      : (isGlsl ? '(MODEL_MATRIX * vec4(m3dPos, 1.0)).xyz' : '(v.modelMatrix * vec4<f32>(v.pos, 1.0)).xyz');
    const objPosExpr = isFrag
      ? (isGlsl ? 'vObjectPos' : 'in.vObjectPos')
      : (isGlsl ? 'm3dPos' : 'v.pos');
    const uvExpr = isFrag
      ? (isGlsl ? 'vec3(vUv0, 0.0)' : 'vec3<f32>(in.vUv0, 0.0)')
      : (isGlsl ? 'vec3(aUv, 0.0)' : 'vec3<f32>(v.uv, 0.0)');
    const uv2Expr = isFrag
      ? (isGlsl ? 'vUv0' : 'in.vUv0')
      : (isGlsl ? 'aUv' : 'v.uv');
    const normExpr = isFrag
      ? (isGlsl ? 'nBase' : 'nBase')
      : (isGlsl ? 'normalize(NORMAL_MATRIX * m3dNormal)' : 'normalize(v.normalMatrix * v.normal)');
    const viewDirExpr = isFrag
      ? 'viewDir'
      : (isGlsl ? `normalize(uCameraPos - ${worldPosExpr})` : `normalize(uGlobals.cameraPos_time.xyz - ${worldPosExpr})`);
    const timeExpr = isGlsl ? 'uTime' : 'uGlobals.cameraPos_time.w';

    const decl = (type, name, expr) => {
      if (isGlsl) lines.push(`  ${type} ${name} = ${expr};`);
      else lines.push(`  let ${name} = ${expr};`);
    };

    const resolveInput = (node, socketId, fallbackOverride = null) => {
      const def = SHADER_NODE_DEFS[node.type];
      const inpDef = def.inputs.find((i) => i.id === socketId);
      const link = incomingByNode.get(node.id)?.get(socketId);
      if (link) {
        const srcNode = nodeMap.get(link.fromNode);
        const srcDef = srcNode ? SHADER_NODE_DEFS[srcNode.type] : null;
        const srcOutDef = srcDef?.outputs.find((o) => o.id === link.fromSocket);
        if (srcNode && srcOutDef) {
          const outputs = emitNode(srcNode);
          if (outputs && outputs[link.fromSocket]) {
            return conv(outputs[link.fromSocket], srcOutDef.type, inpDef.type);
          }
        }
      }
      if (fallbackOverride) return fallbackOverride;
      const slots = nodeParamSlots.get(node.id);
      const slot = slots?.inputs?.[socketId];
      if (inpDef.type === 'color') {
        return slot ? colE(slot) : (isGlsl ? 'vec3(1.0)' : 'vec3<f32>(1.0)');
      }
      if (inpDef.type === 'vector') {
        if (slot) return vecE(slot);
        return v3Zero;
      }
      if (inpDef.type === 'float') {
        return slot ? slotE(slot) : '0.0';
      }
      // Unconnected shader input fallback
      return isGlsl ? 'M3dShaderOut(vec3(0.0), 1.0)' : 'M3dShaderOut(vec3<f32>(0.0), 1.0)';
    };

    const emitNode = (node) => {
      if (emittedNodes.has(node.id)) return emittedNodes.get(node.id);
      if (visiting.has(node.id)) {
        hasCycle = true;
        return null;
      }
      visiting.add(node.id);

      const pfx = `${stage === 'vertex' ? 'v' : 'f'}_${safeId(node.id, emittedNodes.size)}`;
      const slots = nodeParamSlots.get(node.id);
      const out = {};

      switch (node.type) {
        case 'tex_coord': {
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_uv`, uvExpr);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_pos`, worldPosExpr);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_obj`, objPosExpr);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_nor`, normExpr);
          out.uv = `${pfx}_uv`;
          out.position = `${pfx}_pos`;
          out.objectPos = `${pfx}_obj`;
          out.normal = `${pfx}_nor`;
          break;
        }
        case 'fresnel': {
          const power = resolveInput(node, 'power');
          const nor = resolveInput(node, 'normal', normExpr);
          const expr = isGlsl
            ? `pow(1.0 - clamp(dot(normalize(${nor}), ${viewDirExpr}), 0.0, 1.0), max(${power}, 0.05))`
            : `pow(1.0 - clamp(dot(normalize(${nor}), ${viewDirExpr}), 0.0, 1.0), max(${power}, 0.05))`;
          decl(isGlsl ? 'float' : 'f32', `${pfx}_fac`, expr);
          out.fac = `${pfx}_fac`;
          break;
        }
        case 'time': {
          const spd = slotE(slots.params.speed);
          decl(isGlsl ? 'float' : 'f32', `${pfx}_val`, `${timeExpr} * ${spd}`);
          decl(isGlsl ? 'float' : 'f32', `${pfx}_sin`, `sin(${pfx}_val) * 0.5 + 0.5`);
          out.value = `${pfx}_val`;
          out.sine = `${pfx}_sin`;
          break;
        }
        case 'value': {
          decl(isGlsl ? 'float' : 'f32', `${pfx}_val`, slotE(slots.params.value));
          out.value = `${pfx}_val`;
          break;
        }
        case 'color_const': {
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, colE(slots.params.color));
          out.color = `${pfx}_col`;
          break;
        }
        case 'vector_const': {
          const x = slotE(slots.params.x);
          const y = slotE(slots.params.y);
          const z = slotE(slots.params.z);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_vec`, isGlsl ? `vec3(${x}, ${y}, ${z})` : `vec3<f32>(${x}, ${y}, ${z})`);
          out.vector = `${pfx}_vec`;
          break;
        }
        case 'separate_xyz': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_in`, vec);
          out.x = `${pfx}_in.x`;
          out.y = `${pfx}_in.y`;
          out.z = `${pfx}_in.z`;
          break;
        }
        case 'combine_xyz': {
          const x = resolveInput(node, 'x');
          const y = resolveInput(node, 'y');
          const z = resolveInput(node, 'z');
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_vec`, isGlsl ? `vec3(${x}, ${y}, ${z})` : `vec3<f32>(${x}, ${y}, ${z})`);
          out.vector = `${pfx}_vec`;
          break;
        }
        case 'mapping': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          const loc = resolveInput(node, 'location');
          const rot = resolveInput(node, 'rotation');
          const scl = resolveInput(node, 'scale');
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_vec`, `m3dMapVector(${vec}, ${loc}, ${rot}, ${scl})`);
          out.vector = `${pfx}_vec`;
          break;
        }
        case 'math': {
          const a = resolveInput(node, 'a');
          const b = resolveInput(node, 'b');
          const op = node.params?.operation || 'mul';
          let expr;
          switch (op) {
            case 'add': expr = `(${a} + ${b})`; break;
            case 'sub': expr = `(${a} - ${b})`; break;
            case 'mul': expr = `(${a} * ${b})`; break;
            case 'div': expr = `(${a} / (abs(${b}) < 1e-5 ? 1e-5 : ${b}))`; break;
            case 'sin': expr = `sin(${a})`; break;
            case 'cos': expr = `cos(${a})`; break;
            case 'pow': expr = `pow(max(${a}, 0.0), ${b})`; break;
            case 'abs': expr = `abs(${a})`; break;
            case 'clamp': expr = `clamp(${a}, 0.0, 1.0)`; break;
            case 'step': expr = `step(${a}, ${b})`; break;
            case 'smoothstep': expr = `smoothstep(0.0, max(${b}, 1e-4), ${a})`; break;
            case 'fract': expr = `fract(${a})`; break;
            case 'pingpong': expr = `(max(abs(${b}), 1e-4) - abs(fract(${a} / max(2.0 * abs(${b}), 1e-4)) * max(2.0 * abs(${b}), 1e-4) - max(abs(${b}), 1e-4)))`; break;
            default: expr = `(${a} * ${b})`; break;
          }
          if (!isGlsl && op === 'div') {
            expr = `(${a} / select(${b}, 1e-5, abs(${b}) < 1e-5))`;
          }
          decl(isGlsl ? 'float' : 'f32', `${pfx}_val`, expr);
          out.value = `${pfx}_val`;
          break;
        }
        case 'mix_rgb': {
          const fac = resolveInput(node, 'fac');
          const cA = resolveInput(node, 'colorA');
          const cB = resolveInput(node, 'colorB');
          const mode = node.params?.blendMode || 'mix';
          decl(isGlsl ? 'float' : 'f32', `${pfx}_f`, `clamp(${fac}, 0.0, 1.0)`);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_a`, cA);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_b`, cB);
          let blended;
          if (mode === 'multiply') {
            blended = `mix(${pfx}_a, ${pfx}_a * ${pfx}_b, ${pfx}_f)`;
          } else if (mode === 'add') {
            blended = `(${pfx}_a + ${pfx}_b * ${pfx}_f)`;
          } else if (mode === 'screen') {
            blended = `mix(${pfx}_a, ${v3One} - (${v3One} - ${pfx}_a) * (${v3One} - ${pfx}_b), ${pfx}_f)`;
          } else if (mode === 'overlay') {
            const ov = isGlsl
              ? `mix(2.0 * ${pfx}_a * ${pfx}_b, vec3(1.0) - 2.0 * (vec3(1.0) - ${pfx}_a) * (vec3(1.0) - ${pfx}_b), step(vec3(0.5), ${pfx}_a))`
              : `mix(2.0 * ${pfx}_a * ${pfx}_b, vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - ${pfx}_a) * (vec3<f32>(1.0) - ${pfx}_b), step(vec3<f32>(0.5), ${pfx}_a))`;
            blended = `mix(${pfx}_a, ${ov}, ${pfx}_f)`;
          } else {
            blended = `mix(${pfx}_a, ${pfx}_b, ${pfx}_f)`;
          }
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, blended);
          out.color = `${pfx}_col`;
          break;
        }
        case 'color_ramp': {
          const fac = resolveInput(node, 'fac');
          const interp = node.params?.interpolation === 'constant' ? 'constant' : 'linear';
          const stops = slots.stops;
          decl(isGlsl ? 'float' : 'f32', `${pfx}_t`, `clamp(${fac}, 0.0, 1.0)`);
          if (!stops.length) {
            decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, v3Zero);
          } else if (stops.length === 1) {
            decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, colE(stops[0].colAlloc));
          } else {
            if (isGlsl) lines.push(`  vec3 ${pfx}_col = ${colE(stops[0].colAlloc)};`);
            else lines.push(`  var ${pfx}_col = ${colE(stops[0].colAlloc)};`);
            for (let i = 0; i < stops.length - 1; i++) {
              const p0 = slotE(stops[i].posAlloc);
              const p1 = slotE(stops[i + 1].posAlloc);
              const c0 = colE(stops[i].colAlloc);
              const c1 = colE(stops[i + 1].colAlloc);
              if (interp === 'constant') {
                if (isGlsl) {
                  lines.push(`  if (${pfx}_t >= ${p1}) { ${pfx}_col = ${c1}; } else if (${pfx}_t >= ${p0}) { ${pfx}_col = ${c0}; }`);
                } else {
                  lines.push(`  ${pfx}_col = select(${pfx}_col, ${c0}, ${pfx}_t >= ${p0});`);
                  lines.push(`  ${pfx}_col = select(${pfx}_col, ${c1}, ${pfx}_t >= ${p1});`);
                }
              } else {
                const seg = `clamp((${pfx}_t - ${p0}) / max(${p1} - ${p0}, 1e-4), 0.0, 1.0)`;
                if (isGlsl) {
                  lines.push(`  if (${pfx}_t >= ${p0}) { ${pfx}_col = mix(${c0}, ${c1}, ${seg}); }`);
                } else {
                  lines.push(`  ${pfx}_col = select(${pfx}_col, mix(${c0}, ${c1}, ${seg}), ${pfx}_t >= ${p0});`);
                }
              }
            }
          }
          out.color = `${pfx}_col`;
          out.alpha = isGlsl ? `dot(${pfx}_col, vec3(0.2126, 0.7152, 0.0722))` : `dot(${pfx}_col, vec3<f32>(0.2126, 0.7152, 0.0722))`;
          break;
        }
        case 'noise': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          const scale = resolveInput(node, 'scale');
          const detail = resolveInput(node, 'detail');
          decl(isGlsl ? 'float' : 'f32', `${pfx}_fac`, `m3dFbm3(${vec} * ${scale}, ${detail})`);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, isGlsl ? `vec3(${pfx}_fac)` : `vec3<f32>(${pfx}_fac)`);
          out.fac = `${pfx}_fac`;
          out.color = `${pfx}_col`;
          break;
        }
        case 'voronoi': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          const scale = resolveInput(node, 'scale');
          const rnd = resolveInput(node, 'randomness');
          decl('M3dVoronoiOut', `${pfx}_vor`, `m3dVoronoi3(${vec} * ${scale}, ${rnd})`);
          out.distance = `${pfx}_vor.dist`;
          out.color = `${pfx}_vor.color`;
          out.edge = `${pfx}_vor.edge`;
          break;
        }
        case 'wave': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          const scale = resolveInput(node, 'scale');
          const dist = resolveInput(node, 'distortion');
          const phase = resolveInput(node, 'phase');
          const waveType = node.params?.waveType || 'bands';
          const axis = node.params?.axis || 'x';
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_p`, `${vec} * ${scale}`);
          let coord;
          if (waveType === 'rings') {
            coord = `length(${pfx}_p)`;
          } else if (axis === 'y') {
            coord = `${pfx}_p.y`;
          } else if (axis === 'z') {
            coord = `${pfx}_p.z`;
          } else if (axis === 'diag') {
            coord = `(${pfx}_p.x + ${pfx}_p.y + ${pfx}_p.z) * 0.57735`;
          } else {
            coord = `${pfx}_p.x`;
          }
          decl(isGlsl ? 'float' : 'f32', `${pfx}_w`, `0.5 + 0.5 * sin(${coord} * 3.14159265 + m3dFbm3(${pfx}_p, 2.0) * ${dist} - ${phase} * 3.14159265)`);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, isGlsl ? `vec3(${pfx}_w)` : `vec3<f32>(${pfx}_w)`);
          out.fac = `${pfx}_w`;
          out.color = `${pfx}_col`;
          break;
        }
        case 'checker': {
          const vec = resolveInput(node, 'vector', objPosExpr);
          const cA = resolveInput(node, 'colorA');
          const cB = resolveInput(node, 'colorB');
          const scale = resolveInput(node, 'scale');
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_q`, `floor(${vec} * ${scale} + 1e-4)`);
          const modExpr = isGlsl
            ? `mod(${pfx}_q.x + ${pfx}_q.y + ${pfx}_q.z, 2.0)`
            : `(${pfx}_q.x + ${pfx}_q.y + ${pfx}_q.z) - 2.0 * floor((${pfx}_q.x + ${pfx}_q.y + ${pfx}_q.z) * 0.5)`;
          decl(isGlsl ? 'float' : 'f32', `${pfx}_chk`, `step(0.5, abs(${modExpr}))`);
          decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_col`, `mix(${cA}, ${cB}, ${pfx}_chk)`);
          out.color = `${pfx}_col`;
          out.fac = `${pfx}_chk`;
          break;
        }
        case 'image_tex': {
          const fb = colE(slots.params.fallbackColor);
          if (isFrag) {
            usesImageTex = true;
            const uv = resolveInput(node, 'vector', uvExpr);
            decl(isGlsl ? 'vec2' : 'vec2<f32>', `${pfx}_uv`, `(${uv}).xy`);
            if (isGlsl) {
              lines.push('#ifdef USE_MAP');
              lines.push(`  vec4 ${pfx}_s = texture(uMap, (uUvMatrix * vec3(${pfx}_uv, 1.0)).xy);`);
              lines.push('#else');
              lines.push(`  vec4 ${pfx}_s = vec4(${fb}, 1.0);`);
              lines.push('#endif');
            } else {
              lines.push('#ifdef USE_MAP');
              lines.push(`  let ${pfx}_s = textureSample(uMap, uMapSampler, m3dUvTransform(uMat.uvMat0, uMat.uvMat1, uMat.uvMat2, ${pfx}_uv));`);
              lines.push('#else');
              lines.push(`  let ${pfx}_s = vec4<f32>(${fb}, 1.0);`);
              lines.push('#endif');
            }
            out.color = `${pfx}_s.rgb`;
            out.alpha = `${pfx}_s.a`;
          } else {
            // Vertex stage does not have fragment texture bindings in WebGPU group2 layout
            decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_fb`, fb);
            out.color = `${pfx}_fb`;
            out.alpha = '1.0';
          }
          break;
        }
        case 'bump': {
          if (isFrag) {
            const h = resolveInput(node, 'height');
            const strength = resolveInput(node, 'strength');
            const n = resolveInput(node, 'normal', normExpr);
            decl(isGlsl ? 'vec3' : 'vec3<f32>', `${pfx}_n`, `m3dBumpNormal(${worldPosExpr}, normalize(${n}), ${h}, ${strength})`);
            out.normal = `${pfx}_n`;
          } else {
            out.normal = normExpr;
          }
          break;
        }
        case 'principled': {
          if (!isFrag) {
            out.shader = '';
            break;
          }
          usesLighting = true;
          const baseColor = resolveInput(node, 'baseColor');
          const metallic = resolveInput(node, 'metallic');
          const roughness = resolveInput(node, 'roughness');
          const emission = resolveInput(node, 'emission');
          const emissionStrength = resolveInput(node, 'emissionStrength');
          const alpha = resolveInput(node, 'alpha');
          const normal = resolveInput(node, 'normal', normExpr);
          const alphaLink = incomingByNode.get(node.id)?.get('alpha');
          const alphaVal = Number(node.inputValues?.alpha ?? 1);
          if (alphaLink || alphaVal < 0.999) usesAlpha = true;
          decl(
            'M3dShaderOut',
            `${pfx}_sh`,
            `m3dEvalPrincipled(${baseColor}, ${metallic}, ${roughness}, ${emission}, ${emissionStrength}, ${alpha}, ${normal}, ${worldPosExpr}, ${viewDirExpr})`
          );
          out.shader = `${pfx}_sh`;
          break;
        }
        case 'emission': {
          if (!isFrag) {
            out.shader = '';
            break;
          }
          const col = resolveInput(node, 'color');
          const str = resolveInput(node, 'strength');
          const alpha = resolveInput(node, 'alpha');
          const alphaLink = incomingByNode.get(node.id)?.get('alpha');
          const alphaVal = Number(node.inputValues?.alpha ?? 1);
          if (alphaLink || alphaVal < 0.999) usesAlpha = true;
          const expr = isGlsl
            ? `M3dShaderOut((${col}) * max(${str}, 0.0), clamp(${alpha}, 0.0, 1.0))`
            : `M3dShaderOut((${col}) * max(${str}, 0.0), clamp(${alpha}, 0.0, 1.0))`;
          decl('M3dShaderOut', `${pfx}_sh`, expr);
          out.shader = `${pfx}_sh`;
          break;
        }
        case 'toon': {
          if (!isFrag) {
            out.shader = '';
            break;
          }
          usesLighting = true;
          const col = resolveInput(node, 'color');
          const shCol = resolveInput(node, 'shadowColor');
          const bands = resolveInput(node, 'bands');
          const rimCol = resolveInput(node, 'rimColor');
          const rimStr = resolveInput(node, 'rimStrength');
          const normal = resolveInput(node, 'normal', normExpr);
          decl(
            'M3dShaderOut',
            `${pfx}_sh`,
            `m3dEvalToon(${col}, ${shCol}, ${bands}, ${rimCol}, ${rimStr}, ${normal}, ${worldPosExpr}, ${viewDirExpr})`
          );
          out.shader = `${pfx}_sh`;
          break;
        }
        case 'mix_shader': {
          if (!isFrag) {
            out.shader = '';
            break;
          }
          const fac = resolveInput(node, 'fac');
          const shA = resolveInput(node, 'shaderA');
          const shB = resolveInput(node, 'shaderB');
          decl(isGlsl ? 'float' : 'f32', `${pfx}_f`, `clamp(${fac}, 0.0, 1.0)`);
          decl('M3dShaderOut', `${pfx}_a`, shA);
          decl('M3dShaderOut', `${pfx}_b`, shB);
          decl(
            'M3dShaderOut',
            `${pfx}_sh`,
            `M3dShaderOut(mix(${pfx}_a.rgb, ${pfx}_b.rgb, ${pfx}_f), mix(${pfx}_a.alpha, ${pfx}_b.alpha, ${pfx}_f))`
          );
          out.shader = `${pfx}_sh`;
          break;
        }
        default:
          break;
      }

      visiting.delete(node.id);
      emittedNodes.set(node.id, out);
      return out;
    };

    return {
      lines,
      emitRoot() {
        if (!outNode) {
          return isFrag ? (isGlsl ? 'M3dShaderOut(vec3(0.5), 1.0)' : 'M3dShaderOut(vec3<f32>(0.5), 1.0)') : v3Zero;
        }
        if (isFrag) {
          const surfLink = incomingByNode.get(outNode.id)?.get('surface');
          if (!surfLink) {
            return isGlsl ? 'M3dShaderOut(vec3(0.85, 0.2, 0.45), 1.0)' : 'M3dShaderOut(vec3<f32>(0.85, 0.2, 0.45), 1.0)';
          }
          return resolveInput(outNode, 'surface');
        }
        const dispLink = incomingByNode.get(outNode.id)?.get('displacement');
        if (!dispLink) return null;
        return resolveInput(outNode, 'displacement');
      },
    };
  };

  // Emit Vertex stages (only if displacement is connected)
  const glslVertStage = createStageEmitter('vertex', 'glsl');
  const glslDispExpr = glslVertStage.emitRoot();
  const hasDisplacement = Boolean(glslDispExpr);

  let wgslDispExpr = null;
  let wgslVertLines = [];
  if (hasDisplacement) {
    const wgslVertStage = createStageEmitter('vertex', 'wgsl');
    wgslDispExpr = wgslVertStage.emitRoot();
    wgslVertLines = wgslVertStage.lines;
  }

  // Emit Fragment stages
  const glslFragStage = createStageEmitter('fragment', 'glsl');
  const glslSurfExpr = glslFragStage.emitRoot();

  const wgslFragStage = createStageEmitter('fragment', 'wgsl');
  const wgslSurfExpr = wgslFragStage.emitRoot();

  if (hasCycle) {
    warnings.push('Se detectó una conexión circular; se omitió un enlace para evitar bucles.');
  }
  if (allocator.count > 64) {
    warnings.push('Se superaron 64 parámetros rápidos; algunos controles extra se compilan como constantes.');
  }

  // Build GLSL vertex & fragment shaders
  const vertexShader = `
out vec2 vUv0;
out vec2 vUv1;
out vec3 vNormal;
out vec4 vColor;
out vec3 vWorldPos;
out vec3 vObjectPos;
out float vModelSign;
uniform mat3 uUvMatrix;
${hasDisplacement ? 'uniform vec4 uNodeParams[16];\n' + GLSL_SHARED_HELPERS : ''}
void main() {
  vUv0 = aUv;
  vUv1 = aUv1;
  vColor = aColor;
  vNormal = NORMAL_MATRIX * m3dNormal;
  vec3 displacedPos = m3dPos;
${hasDisplacement ? glslVertStage.lines.join('\n') + `\n  displacedPos = m3dPos + (${glslDispExpr});` : ''}
  vObjectPos = displacedPos;
  mat4 mm = MODEL_MATRIX;
  vModelSign = m3dModelDetSign(mat3(mm));
  vec4 wp = mm * vec4(displacedPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = uProjection * uView * wp;
}`.trim();

  const fragmentShader = `
in vec2 vUv0;
in vec2 vUv1;
in vec3 vNormal;
in vec4 vColor;
in vec3 vWorldPos;
in vec3 vObjectPos;
in float vModelSign;
uniform vec4 uNodeParams[16];
uniform float uOpacity;
uniform mat3 uUvMatrix;
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
#ifdef USE_ALPHATEST
uniform float uAlphaCutoff;
#endif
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
uniform sampler2D uEnvMap;
uniform float uEnvIntensity;
uniform float uEnvHasMap;
uniform float uEnvMaxMip;
uniform float uEnvGain;
uniform vec3 uEnvSH[9];
#ifdef USE_FOG
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
#endif
#ifdef USE_SHADOW
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowBias;
uniform float uShadowRadius;
uniform float uShadowStrength;
uniform float uShadowNear;
uniform float uShadowFar;
uniform int uShadowLight;
#endif
${GLSL_SHARED_HELPERS}
${GLSL_FRAGMENT_LIGHTING}
void main() {
  float nlBase = dot(vNormal, vNormal);
  vec3 nBase = nlBase > 1e-10 ? vNormal * inversesqrt(nlBase) : vec3(0.0, 1.0, 0.0);
  bool m3dFront = (vModelSign >= 0.0) ? gl_FrontFacing : !gl_FrontFacing;
  if (!m3dFront) nBase = -nBase;
  vec3 vd = uCameraPos - vWorldPos;
  float vl = dot(vd, vd);
  vec3 viewDir = vl > 1e-10 ? vd * inversesqrt(vl) : vec3(0.0, 0.0, 1.0);
${glslFragStage.lines.join('\n')}
  M3dShaderOut m3dOut = ${glslSurfExpr};
  float finalAlpha = clamp(m3dOut.alpha * uOpacity, 0.0, 1.0);
  #ifdef USE_ALPHATEST
  #ifdef USE_ALPHA_FRINGE
  if (finalAlpha >= uAlphaCutoff || finalAlpha <= 0.002) discard;
  #else
  if (finalAlpha < uAlphaCutoff) discard;
  #endif
  #endif
  vec3 outc = m3dOut.rgb;
  #ifdef USE_FOG
  float fogD = length(uCameraPos - vWorldPos);
  float fogFd = fogD * uFogDensity;
  float fogF = uFogDensity > 0.0 ? 1.0 - exp(-(fogFd * fogFd)) : smoothstep(uFogNear, max(uFogNear + 1e-4, uFogFar), fogD);
  outc = mix(outc, m3dInput(uFogColor), fogF);
  #endif
  #ifdef USE_ALPHA_CORE
  float outAlpha = 1.0;
  #elif defined(USE_ALPHA_FRINGE)
  float outAlpha = clamp(finalAlpha / max(uAlphaCutoff, 0.01), 0.0, 1.0);
  #else
  float outAlpha = finalAlpha;
  #endif
  fragColor = vec4(m3dOutput(outc), outAlpha);
}`.trim();

  // Build WGSL unified vertex + fragment shader
  const wgslShader = `
@group(2) @binding(0) var<uniform> uMat: MaterialUniforms;
#ifdef USE_MAP
@group(2) @binding(1) var uMap: texture_2d<f32>;
@group(2) @binding(2) var uMapSampler: sampler;
#endif

${WGSL_SHARED_HELPERS}
${WGSL_FRAGMENT_LIGHTING}

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv0: vec2<f32>,
  @location(1) vUv1: vec2<f32>,
  @location(2) vNormal: vec3<f32>,
  @location(3) vColor: vec4<f32>,
  @location(4) vWorldPos: vec3<f32>,
  @location(5) vObjectPos: vec3<f32>,
  @location(6) vModelSign: f32,
};

@vertex
fn vs_main(vin: VertexInput) -> VsOut {
  let v = m3dResolveVertex(vin);
  var out: VsOut;
  out.vUv0 = v.uv;
  out.vUv1 = v.uv1;
  out.vColor = v.color;
  out.vNormal = v.normalMatrix * v.normal;
  var displacedPos = v.pos;
${hasDisplacement ? wgslVertLines.join('\n') + `\n  displacedPos = v.pos + (${wgslDispExpr});` : ''}
  out.vObjectPos = displacedPos;
  out.vModelSign = m3dModelDetSign(mat3x3<f32>(v.modelMatrix[0].xyz, v.modelMatrix[1].xyz, v.modelMatrix[2].xyz));
  let wp = v.modelMatrix * vec4<f32>(displacedPos, 1.0);
  out.vWorldPos = wp.xyz;
  out.position = uGlobals.projection * uGlobals.view * wp;
  return out;
}

@fragment
fn fs_main(in: VsOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4<f32> {
  let nlBase = dot(in.vNormal, in.vNormal);
  let nBaseRaw = select(vec3<f32>(0.0, 1.0, 0.0), in.vNormal * inverseSqrt(nlBase), nlBase > 1e-10);
  let m3dFront = select(!frontFacing, frontFacing, in.vModelSign >= 0.0);
  let nBase = select(-nBaseRaw, nBaseRaw, m3dFront);
  let vd = uGlobals.cameraPos_time.xyz - in.vWorldPos;
  let vl = dot(vd, vd);
  let viewDir = select(vec3<f32>(0.0, 0.0, 1.0), vd * inverseSqrt(vl), vl > 1e-10);
${wgslFragStage.lines.join('\n')}
  let m3dOut = ${wgslSurfExpr};
  let finalAlpha = clamp(m3dOut.alpha * uMat.color.a, 0.0, 1.0);
#ifdef USE_ALPHATEST
#ifdef USE_ALPHA_FRINGE
  if (finalAlpha >= uMat.emissive.w || finalAlpha <= 0.002) { discard; }
#else
  if (finalAlpha < uMat.emissive.w) { discard; }
#endif
#endif
  let outc = m3dApplyFog(m3dOut.rgb, in.vWorldPos);
#ifdef USE_ALPHA_CORE
  let outAlpha: f32 = 1.0;
#elif defined(USE_ALPHA_FRINGE)
  let outAlpha = clamp(finalAlpha / max(uMat.emissive.w, 0.01), 0.0, 1.0);
#else
  let outAlpha = finalAlpha;
#endif
  return vec4<f32>(m3dOutput(outc), outAlpha);
}`.trim();

  // Extract representative material summary (for GLTF/OBJ fallback & inspector preview)
  let repColor = '#60a5fa';
  let repMetallic = 0;
  let repRoughness = 0.45;
  let repEmissive = '#000000';
  for (const n of graph.nodes) {
    if (n.type === 'principled') {
      if (typeof n.inputValues?.baseColor === 'string') repColor = n.inputValues.baseColor;
      if (Number.isFinite(+n.inputValues?.metallic)) repMetallic = +n.inputValues.metallic;
      if (Number.isFinite(+n.inputValues?.roughness)) repRoughness = +n.inputValues.roughness;
      if (typeof n.inputValues?.emission === 'string' && (+n.inputValues?.emissionStrength || 0) > 0) {
        repEmissive = n.inputValues.emission;
      }
      break;
    } else if (n.type === 'toon') {
      if (typeof n.inputValues?.color === 'string') repColor = n.inputValues.color;
      break;
    } else if (n.type === 'emission') {
      if (typeof n.inputValues?.color === 'string') {
        repColor = n.inputValues.color;
        repEmissive = n.inputValues.color;
      }
      break;
    }
  }

  return {
    vertexShader,
    fragmentShader,
    wgslShader,
    paramValues: allocator.values,
    paramBindings: allocator.bindings,
    paramSlotCount: allocator.count,
    usesLighting,
    usesAlpha,
    usesImageTex,
    hasDisplacement,
    hasCycle,
    warnings,
    representative: {
      color: repColor,
      metallic: repMetallic,
      roughness: repRoughness,
      emissive: repEmissive,
    },
  };
}
