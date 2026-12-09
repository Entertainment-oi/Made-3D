export const SHADER_NODE_CATEGORIES = [
  { id: 'shaders', label: 'Shaders', color: '#22c55e' },
  { id: 'inputs', label: 'Entradas', color: '#ef4444' },
  { id: 'textures', label: 'Texturas', color: '#f59e0b' },
  { id: 'color_math', label: 'Color y Mate', color: '#3b82f6' },
  { id: 'vector', label: 'Vectores', color: '#a855f7' },
];

export const SOCKET_TYPES = {
  shader: { label: 'Shader', color: '#22c55e' },
  color: { label: 'Color', color: '#eab308' },
  vector: { label: 'Vector', color: '#a855f7' },
  float: { label: 'Valor', color: '#94a3b8' },
};

export const MATH_OPERATIONS = [
  { value: 'add', label: 'Sumar (A + B)', unary: false },
  { value: 'sub', label: 'Restar (A - B)', unary: false },
  { value: 'mul', label: 'Multiplicar (A × B)', unary: false },
  { value: 'div', label: 'Dividir (A / B)', unary: false },
  { value: 'sin', label: 'Seno sin(A)', unary: true },
  { value: 'cos', label: 'Coseno cos(A)', unary: true },
  { value: 'pow', label: 'Potencia A^B', unary: false },
  { value: 'abs', label: 'Absoluto |A|', unary: true },
  { value: 'clamp', label: 'Limitar 0..1 (A)', unary: true },
  { value: 'step', label: 'Escalón B ≥ A', unary: false },
  { value: 'smoothstep', label: 'Suave 0..B (A)', unary: false },
  { value: 'fract', label: 'Fracción (A)', unary: true },
  { value: 'pingpong', label: 'Ping-Pong (A, B)', unary: false },
];

export const MIX_RGB_MODES = [
  { value: 'mix', label: 'Mezclar' },
  { value: 'multiply', label: 'Multiplicar' },
  { value: 'add', label: 'Sumar' },
  { value: 'screen', label: 'Trama (Screen)' },
  { value: 'overlay', label: 'Superponer' },
];

export const WAVE_TYPES = [
  { value: 'bands', label: 'Bandas' },
  { value: 'rings', label: 'Anillos' },
];

export const WAVE_AXES = [
  { value: 'x', label: 'Eje X' },
  { value: 'y', label: 'Eje Y' },
  { value: 'z', label: 'Eje Z' },
  { value: 'diag', label: 'Diagonal' },
];

export const RAMP_INTERPOLATIONS = [
  { value: 'linear', label: 'Lineal' },
  { value: 'constant', label: 'Nítido (Constante)' },
];

export const SHADER_NODE_DEFS = {
  material_output: {
    type: 'material_output',
    title: 'Salida de Material',
    category: 'shaders',
    headerColor: '#b91c1c',
    singleton: true,
    deletable: false,
    inputs: [
      { id: 'surface', name: 'Superficie', type: 'shader' },
      { id: 'displacement', name: 'Desplazamiento', type: 'vector', default: [0, 0, 0], hideInline: true },
    ],
    outputs: [],
    params: [],
  },

  principled: {
    type: 'principled',
    title: 'Principled PBR',
    category: 'shaders',
    headerColor: '#15803d',
    inputs: [
      { id: 'baseColor', name: 'Color Base', type: 'color', default: '#60a5fa' },
      { id: 'metallic', name: 'Metálico', type: 'float', default: 0.0, min: 0, max: 1, step: 0.01 },
      { id: 'roughness', name: 'Rugosidad', type: 'float', default: 0.42, min: 0.04, max: 1, step: 0.01 },
      { id: 'emission', name: 'Emisión', type: 'color', default: '#000000' },
      { id: 'emissionStrength', name: 'Fuerza Emisión', type: 'float', default: 0.0, min: 0, max: 8, step: 0.05 },
      { id: 'alpha', name: 'Alfa', type: 'float', default: 1.0, min: 0, max: 1, step: 0.01 },
      { id: 'normal', name: 'Normal', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'shader', name: 'Shader', type: 'shader' },
    ],
    params: [],
  },

  emission: {
    type: 'emission',
    title: 'Emisión',
    category: 'shaders',
    headerColor: '#15803d',
    inputs: [
      { id: 'color', name: 'Color', type: 'color', default: '#38bdf8' },
      { id: 'strength', name: 'Fuerza', type: 'float', default: 1.5, min: 0, max: 10, step: 0.05 },
      { id: 'alpha', name: 'Alfa', type: 'float', default: 1.0, min: 0, max: 1, step: 0.01 },
    ],
    outputs: [
      { id: 'shader', name: 'Shader', type: 'shader' },
    ],
    params: [],
  },

  toon: {
    type: 'toon',
    title: 'Toon / Cel',
    category: 'shaders',
    headerColor: '#15803d',
    inputs: [
      { id: 'color', name: 'Color', type: 'color', default: '#60a5fa' },
      { id: 'shadowColor', name: 'Sombra', type: 'color', default: '#222b45' },
      { id: 'bands', name: 'Bandas', type: 'float', default: 3.0, min: 1, max: 8, step: 1 },
      { id: 'rimColor', name: 'Borde Luz', type: 'color', default: '#ffffff' },
      { id: 'rimStrength', name: 'Fuerza Borde', type: 'float', default: 0.5, min: 0, max: 2, step: 0.05 },
      { id: 'normal', name: 'Normal', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'shader', name: 'Shader', type: 'shader' },
    ],
    params: [],
  },

  mix_shader: {
    type: 'mix_shader',
    title: 'Mezclar Shader',
    category: 'shaders',
    headerColor: '#15803d',
    inputs: [
      { id: 'fac', name: 'Factor', type: 'float', default: 0.5, min: 0, max: 1, step: 0.01 },
      { id: 'shaderA', name: 'Shader A', type: 'shader' },
      { id: 'shaderB', name: 'Shader B', type: 'shader' },
    ],
    outputs: [
      { id: 'shader', name: 'Shader', type: 'shader' },
    ],
    params: [],
  },

  tex_coord: {
    type: 'tex_coord',
    title: 'Coordenadas',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [],
    outputs: [
      { id: 'uv', name: 'UV', type: 'vector' },
      { id: 'position', name: 'Posición 3D', type: 'vector' },
      { id: 'objectPos', name: 'Objeto', type: 'vector' },
      { id: 'normal', name: 'Normal', type: 'vector' },
    ],
    params: [],
  },

  fresnel: {
    type: 'fresnel',
    title: 'Fresnel',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [
      { id: 'power', name: 'Potencia', type: 'float', default: 2.5, min: 0.1, max: 10, step: 0.05 },
      { id: 'normal', name: 'Normal', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'fac', name: 'Factor', type: 'float' },
    ],
    params: [],
  },

  time: {
    type: 'time',
    title: 'Tiempo',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [],
    outputs: [
      { id: 'value', name: 'Segundos', type: 'float' },
      { id: 'sine', name: 'Pulso (0..1)', type: 'float' },
    ],
    params: [
      { id: 'speed', name: 'Velocidad', type: 'float', default: 1.0, min: -5, max: 10, step: 0.05 },
    ],
  },

  value: {
    type: 'value',
    title: 'Valor',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [],
    outputs: [
      { id: 'value', name: 'Valor', type: 'float' },
    ],
    params: [
      { id: 'value', name: 'Número', type: 'float', default: 0.5, min: -20, max: 20, step: 0.05 },
    ],
  },

  color_const: {
    type: 'color_const',
    title: 'Color',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [],
    outputs: [
      { id: 'color', name: 'Color', type: 'color' },
    ],
    params: [
      { id: 'color', name: 'Color', type: 'color', default: '#60a5fa' },
    ],
  },

  vector_const: {
    type: 'vector_const',
    title: 'Vector',
    category: 'inputs',
    headerColor: '#b91c1c',
    inputs: [],
    outputs: [
      { id: 'vector', name: 'Vector', type: 'vector' },
    ],
    params: [
      { id: 'x', name: 'X', type: 'float', default: 0.0, min: -20, max: 20, step: 0.05 },
      { id: 'y', name: 'Y', type: 'float', default: 0.0, min: -20, max: 20, step: 0.05 },
      { id: 'z', name: 'Z', type: 'float', default: 0.0, min: -20, max: 20, step: 0.05 },
    ],
  },

  noise: {
    type: 'noise',
    title: 'Ruido',
    category: 'textures',
    headerColor: '#b45309',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
      { id: 'scale', name: 'Escala', type: 'float', default: 4.5, min: 0.1, max: 40, step: 0.1 },
      { id: 'detail', name: 'Detalle', type: 'float', default: 3.0, min: 1, max: 5, step: 1 },
    ],
    outputs: [
      { id: 'fac', name: 'Factor', type: 'float' },
      { id: 'color', name: 'Color', type: 'color' },
    ],
    params: [],
  },

  voronoi: {
    type: 'voronoi',
    title: 'Voronoi',
    category: 'textures',
    headerColor: '#b45309',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
      { id: 'scale', name: 'Escala', type: 'float', default: 5.0, min: 0.1, max: 40, step: 0.1 },
      { id: 'randomness', name: 'Aleatoriedad', type: 'float', default: 1.0, min: 0, max: 1, step: 0.02 },
    ],
    outputs: [
      { id: 'distance', name: 'Distancia', type: 'float' },
      { id: 'color', name: 'Color', type: 'color' },
      { id: 'edge', name: 'Grietas', type: 'float' },
    ],
    params: [],
  },

  wave: {
    type: 'wave',
    title: 'Ondas',
    category: 'textures',
    headerColor: '#b45309',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
      { id: 'scale', name: 'Escala', type: 'float', default: 6.0, min: 0.1, max: 50, step: 0.1 },
      { id: 'distortion', name: 'Distorsión', type: 'float', default: 1.5, min: 0, max: 12, step: 0.1 },
      { id: 'phase', name: 'Fase', type: 'float', default: 0.0, min: -20, max: 20, step: 0.1 },
    ],
    outputs: [
      { id: 'fac', name: 'Factor', type: 'float' },
      { id: 'color', name: 'Color', type: 'color' },
    ],
    params: [
      { id: 'waveType', name: 'Tipo', type: 'select', default: 'bands', options: WAVE_TYPES },
      { id: 'axis', name: 'Dirección', type: 'select', default: 'x', options: WAVE_AXES },
    ],
  },

  checker: {
    type: 'checker',
    title: 'Tablero',
    category: 'textures',
    headerColor: '#b45309',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
      { id: 'colorA', name: 'Color 1', type: 'color', default: '#f1f5f9' },
      { id: 'colorB', name: 'Color 2', type: 'color', default: '#1e293b' },
      { id: 'scale', name: 'Escala', type: 'float', default: 6.0, min: 0.2, max: 40, step: 0.2 },
    ],
    outputs: [
      { id: 'color', name: 'Color', type: 'color' },
      { id: 'fac', name: 'Factor', type: 'float' },
    ],
    params: [],
  },

  image_tex: {
    type: 'image_tex',
    title: 'Textura del Objeto',
    category: 'textures',
    headerColor: '#b45309',
    inputs: [
      { id: 'vector', name: 'UV', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'color', name: 'Color', type: 'color' },
      { id: 'alpha', name: 'Alfa', type: 'float' },
    ],
    params: [
      { id: 'fallbackColor', name: 'Sin Mapa', type: 'color', default: '#ffffff' },
    ],
  },

  color_ramp: {
    type: 'color_ramp',
    title: 'Rampa de Color',
    category: 'color_math',
    headerColor: '#1d4ed8',
    inputs: [
      { id: 'fac', name: 'Factor', type: 'float', default: 0.5, min: 0, max: 1, step: 0.01 },
    ],
    outputs: [
      { id: 'color', name: 'Color', type: 'color' },
      { id: 'alpha', name: 'Valor', type: 'float' },
    ],
    params: [
      { id: 'interpolation', name: 'Modo', type: 'select', default: 'linear', options: RAMP_INTERPOLATIONS },
      {
        id: 'stops',
        name: 'Degradado',
        type: 'color_ramp',
        default: [
          { pos: 0.0, color: '#0f172a' },
          { pos: 0.55, color: '#2563eb' },
          { pos: 1.0, color: '#e0f2fe' },
        ],
      },
    ],
  },

  mix_rgb: {
    type: 'mix_rgb',
    title: 'Mezclar Color',
    category: 'color_math',
    headerColor: '#1d4ed8',
    inputs: [
      { id: 'fac', name: 'Factor', type: 'float', default: 0.5, min: 0, max: 1, step: 0.01 },
      { id: 'colorA', name: 'Color A', type: 'color', default: '#2563eb' },
      { id: 'colorB', name: 'Color B', type: 'color', default: '#f43f5e' },
    ],
    outputs: [
      { id: 'color', name: 'Color', type: 'color' },
    ],
    params: [
      { id: 'blendMode', name: 'Mezcla', type: 'select', default: 'mix', options: MIX_RGB_MODES },
    ],
  },

  math: {
    type: 'math',
    title: 'Matemáticas',
    category: 'color_math',
    headerColor: '#1d4ed8',
    inputs: [
      { id: 'a', name: 'Valor A', type: 'float', default: 0.5, min: -20, max: 20, step: 0.05 },
      { id: 'b', name: 'Valor B', type: 'float', default: 0.5, min: -20, max: 20, step: 0.05 },
    ],
    outputs: [
      { id: 'value', name: 'Resultado', type: 'float' },
    ],
    params: [
      { id: 'operation', name: 'Operación', type: 'select', default: 'mul', options: MATH_OPERATIONS },
    ],
  },

  separate_xyz: {
    type: 'separate_xyz',
    title: 'Separar XYZ',
    category: 'color_math',
    headerColor: '#1d4ed8',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'x', name: 'X', type: 'float' },
      { id: 'y', name: 'Y', type: 'float' },
      { id: 'z', name: 'Z', type: 'float' },
    ],
    params: [],
  },

  combine_xyz: {
    type: 'combine_xyz',
    title: 'Combinar XYZ',
    category: 'color_math',
    headerColor: '#1d4ed8',
    inputs: [
      { id: 'x', name: 'X', type: 'float', default: 0.0, min: -10, max: 10, step: 0.02 },
      { id: 'y', name: 'Y', type: 'float', default: 0.0, min: -10, max: 10, step: 0.02 },
      { id: 'z', name: 'Z', type: 'float', default: 0.0, min: -10, max: 10, step: 0.02 },
    ],
    outputs: [
      { id: 'vector', name: 'Vector', type: 'vector' },
    ],
    params: [],
  },

  mapping: {
    type: 'mapping',
    title: 'Mapeo',
    category: 'vector',
    headerColor: '#7e22ce',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector', hideInline: true },
      { id: 'location', name: 'Posición', type: 'vector', default: [0, 0, 0] },
      { id: 'rotation', name: 'Rotación', type: 'vector', default: [0, 0, 0] },
      { id: 'scale', name: 'Escala', type: 'vector', default: [1, 1, 1] },
    ],
    outputs: [
      { id: 'vector', name: 'Vector', type: 'vector' },
    ],
    params: [],
  },

  bump: {
    type: 'bump',
    title: 'Relieve / Bump',
    category: 'vector',
    headerColor: '#7e22ce',
    inputs: [
      { id: 'height', name: 'Altura', type: 'float', default: 0.0, min: -5, max: 5, step: 0.05 },
      { id: 'strength', name: 'Fuerza', type: 'float', default: 0.45, min: 0, max: 3, step: 0.05 },
      { id: 'normal', name: 'Normal', type: 'vector', hideInline: true },
    ],
    outputs: [
      { id: 'normal', name: 'Normal', type: 'vector' },
    ],
    params: [],
  },
};

export function areSocketsCompatible(fromType, toType) {
  if (!fromType || !toType) return false;
  if (fromType === 'shader' || toType === 'shader') {
    return fromType === 'shader' && toType === 'shader';
  }
  return true;
}

export function createShaderNodeInstance(type, overrides = {}) {
  const def = SHADER_NODE_DEFS[type];
  if (!def) {
    throw new Error(`Made3D Shader: tipo de nodo desconocido "${type}"`);
  }
  const params = {};
  for (const p of def.params || []) {
    params[p.id] = p.type === 'color_ramp'
      ? p.default.map((s) => ({ pos: s.pos, color: s.color }))
      : p.default;
  }
  const inputValues = {};
  for (const inp of def.inputs || []) {
    if (inp.default !== undefined) {
      inputValues[inp.id] = Array.isArray(inp.default) ? [...inp.default] : inp.default;
    }
  }
  return {
    id: overrides.id || `n_${Math.random().toString(36).slice(2, 8)}`,
    type: def.type,
    x: Number.isFinite(overrides.x) ? overrides.x : 160,
    y: Number.isFinite(overrides.y) ? overrides.y : 120,
    params: { ...params, ...(overrides.params || {}) },
    inputValues: { ...inputValues, ...(overrides.inputValues || {}) },
  };
}

function makeGraph(nodes, links) {
  return {
    version: 1,
    nodes,
    links,
  };
}

export const SHADER_TEMPLATES = [
  {
    id: 'principled',
    name: 'Principled Estándar',
    description: 'Material PBR limpio con color base, rugosidad y metalicidad.',
    create(opts = {}) {
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 460, y: 120 });
      const nPbr = createShaderNodeInstance('principled', {
        id: 'pbr',
        x: 150,
        y: 100,
        inputValues: {
          baseColor: opts.color || '#4f86f7',
          metallic: opts.metallic ?? 0.0,
          roughness: opts.roughness ?? 0.42,
        },
      });
      return makeGraph([nPbr, nOut], [
        { id: 'l1', fromNode: 'pbr', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
      ]);
    },
  },
  {
    id: 'water',
    name: 'Agua Animada',
    description: 'Oleaje cruzado con microondas 3D, reflejo y transparencia Fresnel realista.',
    create() {
      const nTime = createShaderNodeInstance('time', { id: 't', x: 20, y: 150, params: { speed: 0.45 } });
      const nCoord = createShaderNodeInstance('tex_coord', { id: 'tc', x: 20, y: 310 });
      const nDriftSpd = createShaderNodeInstance('math', {
        id: 'tdrift',
        x: 210,
        y: 230,
        params: { operation: 'mul' },
        inputValues: { b: 0.22 },
      });
      const nCombOff = createShaderNodeInstance('combine_xyz', { id: 'off', x: 400, y: 240 });
      const nMap = createShaderNodeInstance('mapping', { id: 'map', x: 600, y: 260 });
      const nWave1 = createShaderNodeInstance('wave', {
        id: 'w1',
        x: 400,
        y: 20,
        params: { waveType: 'bands', axis: 'diag' },
        inputValues: { scale: 3.4, distortion: 2.6 },
      });
      const nWave2 = createShaderNodeInstance('wave', {
        id: 'w2',
        x: 820,
        y: 160,
        params: { waveType: 'bands', axis: 'x' },
        inputValues: { scale: 6.5, distortion: 3.0 },
      });
      const nNoise = createShaderNodeInstance('noise', {
        id: 'ns',
        x: 820,
        y: 350,
        inputValues: { scale: 8.5, detail: 4 },
      });
      const nWaveSum = createShaderNodeInstance('math', {
        id: 'wsum',
        x: 1050,
        y: 190,
        params: { operation: 'add' },
      });
      const nNoiseScale = createShaderNodeInstance('math', {
        id: 'nscale',
        x: 1050,
        y: 340,
        params: { operation: 'mul' },
        inputValues: { b: 0.65 },
      });
      const nHeightAdd = createShaderNodeInstance('math', {
        id: 'hadd',
        x: 1240,
        y: 250,
        params: { operation: 'add' },
      });
      const nBump = createShaderNodeInstance('bump', {
        id: 'bmp',
        x: 1430,
        y: 230,
        inputValues: { strength: 0.22 },
      });
      const nFresnel = createShaderNodeInstance('fresnel', {
        id: 'fr',
        x: 1640,
        y: 130,
        inputValues: { power: 3.2 },
      });
      const nRamp = createShaderNodeInstance('color_ramp', {
        id: 'cr',
        x: 1850,
        y: 30,
        params: {
          interpolation: 'linear',
          stops: [
            { pos: 0.0, color: '#062c43' },
            { pos: 0.38, color: '#0e5a7a' },
            { pos: 0.72, color: '#38bdf8' },
            { pos: 1.0, color: '#e0f2fe' },
          ],
        },
      });
      const nAlphaMul = createShaderNodeInstance('math', {
        id: 'amul',
        x: 1850,
        y: 310,
        params: { operation: 'mul' },
        inputValues: { b: 0.34 },
      });
      const nAlphaAdd = createShaderNodeInstance('math', {
        id: 'aadd',
        x: 2040,
        y: 310,
        params: { operation: 'add' },
        inputValues: { b: 0.62 },
      });
      const nMulDisp = createShaderNodeInstance('math', {
        id: 'muld',
        x: 640,
        y: 480,
        params: { operation: 'mul' },
        inputValues: { b: 0.04 },
      });
      const nCombDisp = createShaderNodeInstance('combine_xyz', { id: 'cxyz', x: 860, y: 480 });
      const nPbr = createShaderNodeInstance('principled', {
        id: 'pbr',
        x: 2240,
        y: 90,
        inputValues: { metallic: 0.05, roughness: 0.05, emissionStrength: 0.0 },
      });
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 2500, y: 170 });
      return makeGraph(
        [
          nTime, nCoord, nDriftSpd, nCombOff, nMap,
          nWave1, nWave2, nNoise, nWaveSum, nNoiseScale, nHeightAdd,
          nBump, nFresnel, nRamp, nAlphaMul, nAlphaAdd, nMulDisp, nCombDisp, nPbr, nOut,
        ],
        [
          { id: 'l1', fromNode: 'tc', fromSocket: 'objectPos', toNode: 'w1', toSocket: 'vector' },
          { id: 'l2', fromNode: 't', fromSocket: 'value', toNode: 'w1', toSocket: 'phase' },
          { id: 'l3', fromNode: 't', fromSocket: 'value', toNode: 'tdrift', toSocket: 'a' },
          { id: 'l4', fromNode: 'tdrift', fromSocket: 'value', toNode: 'off', toSocket: 'x' },
          { id: 'l5', fromNode: 'tdrift', fromSocket: 'value', toNode: 'off', toSocket: 'z' },
          { id: 'l6', fromNode: 'tc', fromSocket: 'objectPos', toNode: 'map', toSocket: 'vector' },
          { id: 'l7', fromNode: 'off', fromSocket: 'vector', toNode: 'map', toSocket: 'location' },
          { id: 'l8', fromNode: 'map', fromSocket: 'vector', toNode: 'w2', toSocket: 'vector' },
          { id: 'l9', fromNode: 't', fromSocket: 'value', toNode: 'w2', toSocket: 'phase' },
          { id: 'l10', fromNode: 'map', fromSocket: 'vector', toNode: 'ns', toSocket: 'vector' },
          { id: 'l11', fromNode: 'w1', fromSocket: 'fac', toNode: 'wsum', toSocket: 'a' },
          { id: 'l12', fromNode: 'w2', fromSocket: 'fac', toNode: 'wsum', toSocket: 'b' },
          { id: 'l13', fromNode: 'ns', fromSocket: 'fac', toNode: 'nscale', toSocket: 'a' },
          { id: 'l14', fromNode: 'wsum', fromSocket: 'value', toNode: 'hadd', toSocket: 'a' },
          { id: 'l15', fromNode: 'nscale', fromSocket: 'value', toNode: 'hadd', toSocket: 'b' },
          { id: 'l16', fromNode: 'hadd', fromSocket: 'value', toNode: 'bmp', toSocket: 'height' },
          { id: 'l17', fromNode: 'bmp', fromSocket: 'normal', toNode: 'fr', toSocket: 'normal' },
          { id: 'l18', fromNode: 'fr', fromSocket: 'fac', toNode: 'cr', toSocket: 'fac' },
          { id: 'l19', fromNode: 'cr', fromSocket: 'color', toNode: 'pbr', toSocket: 'baseColor' },
          { id: 'l20', fromNode: 'fr', fromSocket: 'fac', toNode: 'amul', toSocket: 'a' },
          { id: 'l21', fromNode: 'amul', fromSocket: 'value', toNode: 'aadd', toSocket: 'a' },
          { id: 'l22', fromNode: 'aadd', fromSocket: 'value', toNode: 'pbr', toSocket: 'alpha' },
          { id: 'l23', fromNode: 'bmp', fromSocket: 'normal', toNode: 'pbr', toSocket: 'normal' },
          { id: 'l24', fromNode: 'w1', fromSocket: 'fac', toNode: 'muld', toSocket: 'a' },
          { id: 'l25', fromNode: 'muld', fromSocket: 'value', toNode: 'cxyz', toSocket: 'y' },
          { id: 'l26', fromNode: 'pbr', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
          { id: 'l27', fromNode: 'cxyz', fromSocket: 'vector', toNode: 'out', toSocket: 'displacement' },
        ]
      );
    },
  },
  {
    id: 'lava',
    name: 'Lava Incandescente',
    description: 'Grietas de magma hirviendo con turbulencia, corteza volcánica rugosa y relieve 3D.',
    create() {
      const nTime = createShaderNodeInstance('time', { id: 't', x: 20, y: 120, params: { speed: 0.22 } });
      const nCoord = createShaderNodeInstance('tex_coord', { id: 'tc', x: 20, y: 260 });
      const nComb = createShaderNodeInstance('combine_xyz', { id: 'off', x: 230, y: 90 });
      const nMap = createShaderNodeInstance('mapping', { id: 'map', x: 450, y: 120 });
      const nNoise = createShaderNodeInstance('noise', {
        id: 'ns',
        x: 680,
        y: 280,
        inputValues: { scale: 2.6, detail: 4 },
      });
      const nWarp = createShaderNodeInstance('mix_rgb', {
        id: 'warp',
        x: 680,
        y: 60,
        params: { blendMode: 'add' },
        inputValues: { fac: 0.72 },
      });
      const nVor = createShaderNodeInstance('voronoi', {
        id: 'vor',
        x: 910,
        y: 80,
        inputValues: { scale: 3.0, randomness: 1.0 },
      });
      const nNoiseBump = createShaderNodeInstance('math', {
        id: 'nbmp',
        x: 910,
        y: 320,
        params: { operation: 'mul' },
        inputValues: { b: 0.35 },
      });
      const nRamp = createShaderNodeInstance('color_ramp', {
        id: 'cr',
        x: 1150,
        y: 30,
        params: {
          interpolation: 'linear',
          stops: [
            { pos: 0.0, color: '#fef08a' },
            { pos: 0.14, color: '#fb923c' },
            { pos: 0.28, color: '#ea580c' },
            { pos: 0.40, color: '#b91c1c' },
            { pos: 0.49, color: '#450a0a' },
            { pos: 0.58, color: '#18181b' },
          ],
        },
      });
      const nHeight = createShaderNodeInstance('math', {
        id: 'hgt',
        x: 1150,
        y: 310,
        params: { operation: 'add' },
      });
      const nRough = createShaderNodeInstance('math', {
        id: 'rgh',
        x: 1150,
        y: 440,
        params: { operation: 'smoothstep' },
        inputValues: { b: 0.58 },
      });
      const nRockMix = createShaderNodeInstance('mix_rgb', {
        id: 'rock',
        x: 1400,
        y: 30,
        params: { blendMode: 'overlay' },
        inputValues: { fac: 0.28 },
      });
      const nBump = createShaderNodeInstance('bump', {
        id: 'bmp',
        x: 1400,
        y: 280,
        inputValues: { strength: 0.78 },
      });
      const nPbr = createShaderNodeInstance('principled', {
        id: 'pbr',
        x: 1650,
        y: 90,
        inputValues: { metallic: 0.04, emissionStrength: 2.2 },
      });
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 1920, y: 130 });
      return makeGraph(
        [nTime, nCoord, nComb, nMap, nNoise, nWarp, nVor, nNoiseBump, nRamp, nHeight, nRough, nRockMix, nBump, nPbr, nOut],
        [
          { id: 'l1', fromNode: 't', fromSocket: 'value', toNode: 'off', toSocket: 'y' },
          { id: 'l2', fromNode: 'tc', fromSocket: 'objectPos', toNode: 'map', toSocket: 'vector' },
          { id: 'l3', fromNode: 'off', fromSocket: 'vector', toNode: 'map', toSocket: 'location' },
          { id: 'l4', fromNode: 'map', fromSocket: 'vector', toNode: 'ns', toSocket: 'vector' },
          { id: 'l5', fromNode: 'map', fromSocket: 'vector', toNode: 'warp', toSocket: 'colorA' },
          { id: 'l6', fromNode: 'ns', fromSocket: 'color', toNode: 'warp', toSocket: 'colorB' },
          { id: 'l7', fromNode: 'warp', fromSocket: 'color', toNode: 'vor', toSocket: 'vector' },
          { id: 'l8', fromNode: 'vor', fromSocket: 'edge', toNode: 'cr', toSocket: 'fac' },
          { id: 'l9', fromNode: 'cr', fromSocket: 'color', toNode: 'rock', toSocket: 'colorA' },
          { id: 'l10', fromNode: 'ns', fromSocket: 'color', toNode: 'rock', toSocket: 'colorB' },
          { id: 'l11', fromNode: 'rock', fromSocket: 'color', toNode: 'pbr', toSocket: 'baseColor' },
          { id: 'l12', fromNode: 'cr', fromSocket: 'color', toNode: 'pbr', toSocket: 'emission' },
          { id: 'l13', fromNode: 'vor', fromSocket: 'edge', toNode: 'rgh', toSocket: 'a' },
          { id: 'l14', fromNode: 'rgh', fromSocket: 'value', toNode: 'pbr', toSocket: 'roughness' },
          { id: 'l15', fromNode: 'ns', fromSocket: 'fac', toNode: 'nbmp', toSocket: 'a' },
          { id: 'l16', fromNode: 'vor', fromSocket: 'edge', toNode: 'hgt', toSocket: 'a' },
          { id: 'l17', fromNode: 'nbmp', fromSocket: 'value', toNode: 'hgt', toSocket: 'b' },
          { id: 'l18', fromNode: 'hgt', fromSocket: 'value', toNode: 'bmp', toSocket: 'height' },
          { id: 'l19', fromNode: 'bmp', fromSocket: 'normal', toNode: 'pbr', toSocket: 'normal' },
          { id: 'l20', fromNode: 'pbr', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
        ]
      );
    },
  },
  {
    id: 'hologram',
    name: 'Holograma Fresnel',
    description: 'Borde energético luminoso con líneas de escaneo animadas.',
    create() {
      const nTime = createShaderNodeInstance('time', { id: 't', x: 40, y: 240, params: { speed: 2.2 } });
      const nFres = createShaderNodeInstance('fresnel', { id: 'fr', x: 250, y: 60, inputValues: { power: 2.4 } });
      const nWave = createShaderNodeInstance('wave', {
        id: 'w',
        x: 250,
        y: 220,
        params: { waveType: 'bands', axis: 'y' },
        inputValues: { scale: 22.0, distortion: 0.0 },
      });
      const nAdd = createShaderNodeInstance('math', {
        id: 'add',
        x: 490,
        y: 120,
        params: { operation: 'add' },
      });
      const nClamp = createShaderNodeInstance('math', {
        id: 'cl',
        x: 690,
        y: 120,
        params: { operation: 'clamp' },
      });
      const nRamp = createShaderNodeInstance('color_ramp', {
        id: 'cr',
        x: 690,
        y: 270,
        params: {
          interpolation: 'linear',
          stops: [
            { pos: 0.0, color: '#0369a1' },
            { pos: 0.6, color: '#38bdf8' },
            { pos: 1.0, color: '#e0f2fe' },
          ],
        },
      });
      const nEmit = createShaderNodeInstance('emission', { id: 'em', x: 940, y: 140, inputValues: { strength: 2.1 } });
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 1190, y: 150 });
      return makeGraph(
        [nTime, nFres, nWave, nAdd, nClamp, nRamp, nEmit, nOut],
        [
          { id: 'l1', fromNode: 't', fromSocket: 'value', toNode: 'w', toSocket: 'phase' },
          { id: 'l2', fromNode: 'fr', fromSocket: 'fac', toNode: 'add', toSocket: 'a' },
          { id: 'l3', fromNode: 'w', fromSocket: 'fac', toNode: 'add', toSocket: 'b' },
          { id: 'l4', fromNode: 'add', fromSocket: 'value', toNode: 'cl', toSocket: 'a' },
          { id: 'l5', fromNode: 'fr', fromSocket: 'fac', toNode: 'cr', toSocket: 'fac' },
          { id: 'l6', fromNode: 'cr', fromSocket: 'color', toNode: 'em', toSocket: 'color' },
          { id: 'l7', fromNode: 'cl', fromSocket: 'value', toNode: 'em', toSocket: 'alpha' },
          { id: 'l8', fromNode: 'em', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
        ]
      );
    },
  },
  {
    id: 'toon',
    name: 'Anime / Toon Cel',
    description: 'Sombreado estilizado por bandas con color de sombra y contorno Fresnel.',
    create() {
      const nNoise = createShaderNodeInstance('noise', { id: 'ns', x: 80, y: 80, inputValues: { scale: 3.0, detail: 2 } });
      const nMix = createShaderNodeInstance('mix_rgb', {
        id: 'mix',
        x: 320,
        y: 80,
        params: { blendMode: 'mix' },
        inputValues: { fac: 0.25, colorA: '#60a5fa', colorB: '#93c5fd' },
      });
      const nToon = createShaderNodeInstance('toon', {
        id: 'toon',
        x: 570,
        y: 90,
        inputValues: { shadowColor: '#1e293b', bands: 3, rimColor: '#f8fafc', rimStrength: 0.65 },
      });
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 850, y: 120 });
      return makeGraph(
        [nNoise, nMix, nToon, nOut],
        [
          { id: 'l1', fromNode: 'ns', fromSocket: 'fac', toNode: 'mix', toSocket: 'fac' },
          { id: 'l2', fromNode: 'mix', fromSocket: 'color', toNode: 'toon', toSocket: 'color' },
          { id: 'l3', fromNode: 'toon', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
        ]
      );
    },
  },
  {
    id: 'crystal',
    name: 'Cristal Iridescente',
    description: 'Reflejos iridiscentes por ángulo de cámara con acabado vítreo.',
    create() {
      const nFres = createShaderNodeInstance('fresnel', { id: 'fr', x: 80, y: 100, inputValues: { power: 2.0 } });
      const nRamp = createShaderNodeInstance('color_ramp', {
        id: 'cr',
        x: 320,
        y: 80,
        params: {
          interpolation: 'linear',
          stops: [
            { pos: 0.0, color: '#1d4ed8' },
            { pos: 0.45, color: '#06b6d4' },
            { pos: 0.8, color: '#c084fc' },
            { pos: 1.0, color: '#fbcfe8' },
          ],
        },
      });
      const nPbr = createShaderNodeInstance('principled', {
        id: 'pbr',
        x: 610,
        y: 90,
        inputValues: { metallic: 0.35, roughness: 0.08, emissionStrength: 0.45, alpha: 0.86 },
      });
      const nOut = createShaderNodeInstance('material_output', { id: 'out', x: 880, y: 120 });
      return makeGraph(
        [nFres, nRamp, nPbr, nOut],
        [
          { id: 'l1', fromNode: 'fr', fromSocket: 'fac', toNode: 'cr', toSocket: 'fac' },
          { id: 'l2', fromNode: 'cr', fromSocket: 'color', toNode: 'pbr', toSocket: 'baseColor' },
          { id: 'l3', fromNode: 'cr', fromSocket: 'color', toNode: 'pbr', toSocket: 'emission' },
          { id: 'l4', fromNode: 'pbr', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
        ]
      );
    },
  },
];

export function createDefaultShaderGraph(templateId = 'principled', opts = {}) {
  const tpl = SHADER_TEMPLATES.find((t) => t.id === templateId) || SHADER_TEMPLATES[0];
  return tpl.create(opts);
}

export function cloneShaderGraph(graph) {
  if (!graph || typeof graph !== 'object') return createDefaultShaderGraph('principled');
  const nodes = Array.isArray(graph.nodes)
    ? graph.nodes.map((n) => {
      const def = SHADER_NODE_DEFS[n?.type];
      if (!def) return null;
      return createShaderNodeInstance(n.type, {
        id: n.id,
        x: n.x,
        y: n.y,
        params: structuredCloneSafe(n.params),
        inputValues: structuredCloneSafe(n.inputValues),
      });
    }).filter(Boolean)
    : [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const links = Array.isArray(graph.links)
    ? graph.links.filter((l) => l && nodeIds.has(l.fromNode) && nodeIds.has(l.toNode))
      .map((l) => ({
        id: l.id || `l_${Math.random().toString(36).slice(2, 8)}`,
        fromNode: l.fromNode,
        fromSocket: l.fromSocket,
        toNode: l.toNode,
        toSocket: l.toSocket,
      }))
    : [];
  if (!nodes.some((n) => n.type === 'material_output')) {
    nodes.push(createShaderNodeInstance('material_output', { id: 'out', x: 520, y: 120 }));
  }
  return { version: 1, nodes, links };
}

function structuredCloneSafe(val) {
  if (val === undefined) return undefined;
  return JSON.parse(JSON.stringify(val));
}
