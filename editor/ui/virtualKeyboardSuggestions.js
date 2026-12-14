// Diccionario base español + vocabulario 3D/estudio y utilidades puras de predicción/autocorrección

const SPANISH_AND_STUDIO_WORDS = [
  // Saludos, proyecto y uso general
  'hola', 'holi', 'buenos', 'buenas', 'bueno', 'buena', 'días', 'tardes', 'noches',
  'gracias', 'favor', 'perdón', 'adios', 'adiós', 'hasta', 'luego', 'pronto',
  'proyecto', 'proyectos', 'escena', 'escenas', 'prueba', 'pruebas', 'ejemplo',
  'ejemplos', 'nuevo', 'nueva', 'nuevos', 'nuevas', 'copia', 'final', 'versión',
  'borrador', 'inicio', 'principio', 'nombre', 'título', 'nota', 'notas',
  'idea', 'ideas', 'trabajo', 'diseño', 'arte', 'creación', 'obra', 'demo',
  'mundo', 'mundos', 'universo', 'espacio', 'nivel', 'niveles', 'mapa', 'mapas',
  'juego', 'juegos', 'historia', 'capítulo', 'parte', 'todo', 'todos', 'todas',
  'nada', 'algo', 'alguien', 'nadie', 'siempre', 'nunca', 'ahora', 'antes',
  'después', 'entonces', 'luego', 'mientras', 'cuando', 'donde', 'dónde', 'como',
  'cómo', 'porque', 'aunque', 'pero', 'sino', 'también', 'tampoco', 'además',
  'muy', 'mucho', 'mucha', 'poco', 'poca', 'más', 'menos', 'solo', 'sólo',
  'aquí', 'allí', 'ahí', 'cerca', 'lejos', 'arriba', 'abajo', 'dentro', 'fuera',
  'encima', 'debajo', 'frente', 'detrás', 'lado', 'centro', 'medio', 'borde',
  'esquina', 'fondo', 'primero', 'primera', 'segundo', 'tercero', 'último',
  'grande', 'pequeño', 'pequeña', 'alto', 'alta', 'bajo', 'baja', 'largo', 'larga',
  'corto', 'corta', 'ancho', 'ancha', 'suave', 'duro', 'dura', 'fuerte', 'débil',
  'rápido', 'lento', 'fácil', 'difícil', 'mejor', 'peor', 'igual', 'diferente',
  'bonito', 'bonita', 'genial', 'increíble', 'perfecto', 'listo', 'lista',
  'para', 'con', 'sin', 'sobre', 'entre', 'hacia', 'desde', 'hasta', 'contra',
  'este', 'esta', 'esto', 'ese', 'esa', 'eso', 'aquel', 'aquella', 'unos', 'unas',

  // Verbos comunes y acciones de edición
  'hacer', 'crear', 'editar', 'guardar', 'cargar', 'abrir', 'cerrar', 'borrar',
  'eliminar', 'limpiar', 'cambiar', 'mover', 'rotar', 'girar', 'escalar',
  'duplicar', 'clonar', 'copiar', 'pegar', 'cortar', 'unir', 'fusionar',
  'separar', 'dividir', 'subdividir', 'suavizar', 'esculpir', 'pintar', 'dibujar',
  'animar', 'renderizar', 'exportar', 'importar', 'probar', 'jugar', 'ver',
  'mirar', 'buscar', 'encontrar', 'tener', 'poner', 'quitar', 'dar', 'tomar',
  'usar', 'agregar', 'añadir', 'ajustar', 'alinear', 'centrar', 'activar',
  'desactivar', 'mostrar', 'ocultar', 'bloquear', 'empezar', 'terminar', 'seguir',
  'volver', 'salir', 'entrar', 'subir', 'bajar', 'saltar', 'correr', 'caminar',
  'volar', 'caer', 'brillar', 'girando', 'flotando', 'caminando', 'corriendo',

  // Modelado 3D, geometría, rigging y render
  'objeto', 'objetos', 'modelo', 'modelos', 'malla', 'mallas', 'geometría',
  'forma', 'formas', 'figura', 'figuras', 'pieza', 'piezas', 'bloque', 'bloques',
  'cubo', 'esfera', 'cilindro', 'cono', 'plano', 'toroide', 'anillo', 'pirámide',
  'cápsula', 'prisma', 'texto', 'letra', 'letras', 'palabra', 'palabras',
  'vértice', 'vértices', 'arista', 'aristas', 'cara', 'caras', 'polígono',
  'triángulo', 'cuadrado', 'círculo', 'línea', 'curva', 'bucle', 'bisel',
  'extrusión', 'simetría', 'espejo', 'pivote', 'origen', 'eje', 'ejes',
  'personaje', 'personajes', 'criatura', 'monstruo', 'héroe', 'enemigo',
  'robot', 'robots', 'humano', 'avatar', 'muñeco', 'chibi', 'cabeza', 'rostro',
  'cara', 'ojos', 'ojo', 'nariz', 'boca', 'oreja', 'orejas', 'pelo', 'cabello',
  'cuello', 'cuerpo', 'torso', 'pecho', 'espalda', 'brazo', 'brazos', 'mano',
  'manos', 'dedo', 'dedos', 'pierna', 'piernas', 'pie', 'pies', 'ala', 'alas',
  'cola', 'cuerno', 'cuernos', 'sombrero', 'gorra', 'casco', 'lentes', 'gafas',
  'ropa', 'camisa', 'chaqueta', 'capa', 'pantalón', 'falda', 'vestido', 'zapato',
  'zapatos', 'bota', 'botas', 'guante', 'guantes', 'mochila', 'escudo', 'espada',
  'esqueleto', 'hueso', 'huesos', 'articulación', 'pose', 'poses', 'animación',
  'animaciones', 'fotograma', 'cuadro', 'ciclo', 'salto', 'camino', 'ataque',
  'material', 'materiales', 'textura', 'texturas', 'color', 'colores', 'rueda',
  'pincel', 'pinceles', 'brocha', 'aerógrafo', 'borrador', 'balde', 'capa',
  'capas', 'normal', 'normales', 'rugosidad', 'metalizado', 'metálico', 'brillo',
  'reflejo', 'reflejos', 'transparencia', 'cristal', 'vidrio', 'emisivo', 'neón',
  'sombra', 'sombras', 'luz', 'luces', 'iluminación', 'sol', 'foco', 'lámpara',
  'linterna', 'vela', 'antorcha', 'cámara', 'cámaras', 'lente', 'enfoque',
  'entorno', 'cielo', 'horizonte', 'niebla', 'partícula', 'partículas', 'humo',
  'fuego', 'llama', 'llamas', 'chispa', 'chispas', 'agua', 'lluvia', 'nieve',
  'nube', 'nubes', 'viento', 'rayo', 'magia', 'energía', 'aura', 'portal',
  'shader', 'nodo', 'nodos', 'video', 'audio', 'música', 'sonido', 'grabación',

  // Entornos, arquitectura y props comunes
  'casa', 'casas', 'cabaña', 'castillo', 'torre', 'edificio', 'ciudad', 'pueblo',
  'calle', 'puente', 'camino', 'carretera', 'puerta', 'ventana', 'techo', 'pared',
  'muro', 'piso', 'suelo', 'escalera', 'columna', 'arco', 'valla', 'reja',
  'mesa', 'silla', 'sillón', 'sofá', 'cama', 'escritorio', 'estante', 'librero',
  'caja', 'cofre', 'barril', 'botella', 'taza', 'vaso', 'plato', 'libro',
  'lámpara', 'reloj', 'pantalla', 'monitor', 'teclado', 'teléfono', 'computadora',
  'árbol', 'árboles', 'bosque', 'planta', 'plantas', 'flor', 'flores', 'hoja',
  'hojas', 'pasto', 'hierba', 'arbusto', 'tronco', 'rama', 'ramas', 'raíz',
  'montaña', 'montañas', 'colina', 'valle', 'cueva', 'roca', 'rocas', 'piedra',
  'piedras', 'arena', 'desierto', 'playa', 'isla', 'mar', 'océano', 'lago', 'río',
  'cascada', 'luna', 'estrella', 'estrellas', 'planeta', 'galaxia', 'cometa',
  'auto', 'carro', 'coche', 'camión', 'moto', 'bicicleta', 'tren', 'barco',
  'avión', 'helicóptero', 'cohete', 'nave', 'espacial', 'rueda', 'motor',
  'animal', 'perro', 'gato', 'pájaro', 'ave', 'pez', 'dragón', 'lobo', 'zorro',
  'oso', 'conejo', 'caballo', 'mariposa', 'abeja', 'serpiente',

  // Colores y materiales básicos
  'rojo', 'roja', 'azul', 'verde', 'amarillo', 'amarilla', 'naranja', 'morado',
  'morada', 'violeta', 'rosa', 'blanco', 'blanca', 'negro', 'negra', 'gris',
  'café', 'marrón', 'dorado', 'dorada', 'plateado', 'celeste', 'turquesa', 'cian',
  'magenta', 'ámbar', 'oro', 'plata', 'bronce', 'cobre', 'hierro', 'acero',
  'madera', 'plástico', 'tela', 'cuero', 'cerámica', 'mármol', 'concreto', 'hielo',

  // Inglés básico común en nombres 3D
  'hello', 'world', 'project', 'scene', 'model', 'mesh', 'cube', 'sphere',
  'cylinder', 'plane', 'camera', 'light', 'shadow', 'material', 'texture',
  'shader', 'animation', 'character', 'idle', 'walk', 'run', 'jump', 'test',
  'render', 'studio', 'export', 'object', 'player', 'enemy', 'tree', 'house',
];

// Mapa rápido QWERTY de vecindad para errores de dedo realistas
const QWERTY_ROWS = [
  'qwertyuiop',
  'asdfghjklñ',
  'zxcvbnm',
];

const QWERTY_COORDS = new Map();
QWERTY_ROWS.forEach((row, rIdx) => {
  for (let c = 0; c < row.length; c++) {
    QWERTY_COORDS.set(row[c], { r: rIdx, c: c + rIdx * 0.35 });
  }
});

function isAdjacentKey(a, b) {
  const pa = QWERTY_COORDS.get(a);
  const pb = QWERTY_COORDS.get(b);
  if (!pa || !pb) return false;
  const dr = Math.abs(pa.r - pb.r);
  const dc = Math.abs(pa.c - pb.c);
  return dr <= 1 && dc <= 1.35;
}

export function normalizeWordKey(word) {
  return String(word ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const WORD_RANK = new Map();
const NORM_TO_CANONICAL = new Map();
const DICT_ENTRIES = [];

function registerDictWord(word, baseFreq) {
  const clean = String(word || '').trim();
  if (!clean) return;
  const norm = normalizeWordKey(clean);
  if (!norm || !/^[a-zñ]+$/i.test(norm)) return;
  if (!NORM_TO_CANONICAL.has(norm)) {
    NORM_TO_CANONICAL.set(norm, clean);
    WORD_RANK.set(norm, baseFreq);
    DICT_ENTRIES.push({ word: clean, norm, freq: baseFreq });
  }
}

SPANISH_AND_STUDIO_WORDS.forEach((w, idx) => {
  const score = Math.max(20, 1000 - idx * 2);
  registerDictWord(w, score);
});

const WORD_CHAR_RE = /[a-zA-Z0-9áéíóúüÁÉÍÓÚÜñÑ_]/;
const ALPHA_WORD_RE = /^[a-zA-ZáéíóúüÁÉÍÓÚÜñÑ]+$/;

export function getActiveWordContext(buffer, caretIndex) {
  const text = String(buffer ?? '');
  const caret = Math.max(0, Math.min(text.length, Number(caretIndex ?? text.length)));

  let start = caret;
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1])) {
    start -= 1;
  }

  let end = caret;
  while (end < text.length && WORD_CHAR_RE.test(text[end])) {
    end += 1;
  }

  const word = text.slice(start, end);
  const prefix = text.slice(start, caret);

  // Palabra anterior (si el cursor está al inicio o tras un espacio)
  let prevEnd = start;
  while (prevEnd > 0 && /\s/.test(text[prevEnd - 1])) {
    prevEnd -= 1;
  }
  let prevStart = prevEnd;
  while (prevStart > 0 && WORD_CHAR_RE.test(text[prevStart - 1])) {
    prevStart -= 1;
  }
  const prevWord = text.slice(prevStart, prevEnd);

  return {
    start,
    end,
    caret,
    word,
    prefix,
    prevWord,
    atWordEnd: caret === end,
    isAlphaWord: word.length > 0 && ALPHA_WORD_RE.test(word),
  };
}

export function applyCasePattern(targetWord, sourceWord) {
  const target = String(targetWord ?? '');
  const src = String(sourceWord ?? '');
  if (!target || !src) return target;
  if (src.length > 1 && src === src.toUpperCase() && src !== src.toLowerCase()) {
    return target.toUpperCase();
  }
  if (src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase()) {
    return target[0].toUpperCase() + target.slice(1);
  }
  return target;
}

/**
 * Distancia Damerau-Levenshtein ponderada por cercanía física en QWERTY.
 */
function weightedEditDistance(a, b) {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const ca = a[i - 1];
      const cb = b[j - 1];
      let subCost = 0;
      if (ca !== cb) {
        subCost = isAdjacentKey(ca, cb) ? 0.65 : 1.0;
      }
      let best = Math.min(
        dp[i - 1][j] + 1,       // borrado
        dp[i][j - 1] + 1,       // inserción
        dp[i - 1][j - 1] + subCost
      );
      if (i > 1 && j > 1 && ca === b[j - 2] && a[i - 2] === cb) {
        best = Math.min(best, dp[i - 2][j - 2] + 0.65); // transposición
      }
      dp[i][j] = best;
    }
  }
  return dp[la][lb];
}

function sharedLetterRatio(a, b) {
  if (!a || !b) return 0;
  const counts = new Map();
  for (const ch of b) {
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let matched = 0;
  for (const ch of a) {
    const left = counts.get(ch) || 0;
    if (left > 0) {
      matched += 1;
      counts.set(ch, left - 1);
    }
  }
  return matched / Math.max(a.length, b.length);
}

const NEXT_WORD_HINTS = {
  hola: ['mundo', 'a', 'proyecto'],
  buenos: ['días', 'modelos', 'días'],
  buenas: ['tardes', 'noches', 'ideas'],
  nuevo: ['proyecto', 'modelo', 'personaje'],
  nueva: ['escena', 'textura', 'animación'],
  mi: ['proyecto', 'escena', 'personaje'],
  escena: ['principal', 'nueva', 'final'],
  proyecto: ['nuevo', 'final', '3d'],
  modelo: ['3d', 'nuevo', 'final'],
  personaje: ['principal', 'nuevo', 'animado'],
  cubo: ['suave', 'grande', 'nuevo'],
  luz: ['solar', 'suave', 'azul'],
  cámara: ['principal', 'frontal', 'nueva'],
};

const STARTER_SUGGESTIONS = ['Hola', 'Proyecto', 'Escena'];
const DEFAULT_NEXT_SUGGESTIONS = ['nuevo', 'escena', 'modelo'];

export function hasBuiltinWord(word) {
  const norm = normalizeWordKey(String(word || '').trim());
  return Boolean(norm && NORM_TO_CANONICAL.has(norm));
}

const LEARNED_TOKEN_NORM_RE = /^[a-z0-9ñ_-]+$/i;

function hasEnoughLetters(str) {
  const m = String(str || '').match(/[a-zñ]/gi);
  return Boolean(m && m.length >= 2);
}

function buildDynamicEntries(
  extraWords = [],
  recentWords = [],
  learnedWords = [],
  blockedSet = new Set()
) {
  const dynamicByNorm = new Map();
  const learnedMetaByNorm = new Map();

  const registerDynamic = (raw, freq, meta = null) => {
    const clean = String(raw || '').trim();
    if (clean.length < 2) return;
    const norm = normalizeWordKey(clean);
    if (!norm || blockedSet.has(norm)) return;
    if (!LEARNED_TOKEN_NORM_RE.test(norm) || !hasEnoughLetters(norm)) return;

    if (meta) {
      learnedMetaByNorm.set(norm, { ...meta, word: clean, norm, freq });
    }
    const existing = dynamicByNorm.get(norm);
    if (!existing || freq > existing.freq) {
      dynamicByNorm.set(norm, {
        word: clean,
        norm,
        freq,
        isLearned: Boolean(meta),
        isManual: Boolean(meta?.source === 'manual'),
        count: Number(meta?.count || 1),
      });
    }
  };

  // Palabras aprendidas con prioridad según frecuencia, edición manual y recencia
  const learnedList = Array.isArray(learnedWords) ? learnedWords : [];
  learnedList.forEach((item, idx) => {
    const rawWord = typeof item === 'string' ? item : item?.word;
    const count = typeof item === 'string' ? 1 : Math.max(1, Number(item?.count) || 1);
    const source = typeof item === 'string' ? 'typed' : item?.source === 'manual' ? 'manual' : 'typed';
    const countBoost = Math.min(10, count) * 95;
    const manualBoost = source === 'manual' ? 160 : 0;
    const recencyBoost = idx < 12 ? (12 - idx) * 28 : 0;
    const freq = 1080 + countBoost + manualBoost + recencyBoost;
    registerDynamic(rawWord, freq, { count, source, recencyIdx: idx });
  });

  // Compatibilidad con lista simple legacy
  (Array.isArray(recentWords) ? recentWords : []).forEach((w, idx) => {
    const clean = String(w || '').trim();
    const norm = normalizeWordKey(clean);
    if (!norm || learnedMetaByNorm.has(norm)) return;
    registerDynamic(clean, Math.max(1060, 1220 - idx * 20), { count: 1, source: 'typed', recencyIdx: idx });
  });

  // Palabras del contexto actual (outliner, tarjetas de proyectos)
  for (const w of extraWords || []) {
    const clean = String(w || '').trim();
    const norm = normalizeWordKey(clean);
    if (!norm || dynamicByNorm.has(norm)) continue;
    registerDynamic(clean, 930, null);
  }

  const out = [];
  const emitted = new Set();

  for (const [norm, entry] of dynamicByNorm.entries()) {
    emitted.add(norm);
    out.push(entry);
  }

  for (const dictEntry of DICT_ENTRIES) {
    if (blockedSet.has(dictEntry.norm) || emitted.has(dictEntry.norm)) continue;
    out.push(dictEntry);
  }

  return { entries: out, learnedMetaByNorm };
}

/**
 * Calcula las 3 ranuras de sugerencia [izquierda, centro, derecha] y si aplica autocorrección.
 */
export function computeTextSuggestions({
  buffer = '',
  selStart = 0,
  shift = false,
  extraWords = [],
  recentWords = [],
  learnedWords = [],
  blockedWords = [],
  suppressedWord = '',
} = {}) {
  const ctx = getActiveWordContext(buffer, selStart);
  const blockedSet = new Set(
    (blockedWords || []).map((w) => normalizeWordKey(w)).filter(Boolean)
  );
  const { entries, learnedMetaByNorm } = buildDynamicEntries(
    extraWords,
    recentWords,
    learnedWords,
    blockedSet
  );

  // Al inicio o justo después de espacio: sugerencias iniciales, aprendidas o siguiente palabra probable
  if (!ctx.word) {
    const prevNorm = normalizeWordKey(ctx.prevWord);
    const hasSpecificNext = Boolean(NEXT_WORD_HINTS[prevNorm]);
    const rawPool = [];

    if (hasSpecificNext) {
      rawPool.push(...NEXT_WORD_HINTS[prevNorm]);
    }

    // Prioriza palabras aprendidas del usuario (manuales o frecuentes/recientes)
    const learnedTop = entries
      .filter((e) => e.isLearned && e.norm !== prevNorm)
      .slice(0, hasSpecificNext ? 2 : 3)
      .map((e) => e.word);

    if (hasSpecificNext) {
      rawPool.push(...learnedTop);
    } else {
      rawPool.push(...learnedTop);
      rawPool.push(...(ctx.caret === 0 ? STARTER_SUGGESTIONS : DEFAULT_NEXT_SUGGESTIONS));
    }

    rawPool.push(...DEFAULT_NEXT_SUGGESTIONS, ...STARTER_SUGGESTIONS);

    const uniq = [];
    const usedNorm = new Set();
    for (const w of rawPool) {
      const clean = String(w || '').trim();
      const n = normalizeWordKey(clean);
      if (!n || blockedSet.has(n) || usedNorm.has(n)) continue;
      usedNorm.add(n);
      uniq.push(clean);
      if (uniq.length >= 3) break;
    }

    const slots = [0, 1, 2].map((idx) => {
      const w = uniq[idx];
      if (!w) return null;
      const isLearnedExact = learnedMetaByNorm.has(normalizeWordKey(w));
      const cased = !isLearnedExact && shift && idx === 1 ? applyCasePattern(w, 'A') : w;
      return {
        label: cased,
        insertText: cased,
        kind: 'next',
        replaceStart: ctx.caret,
        replaceEnd: ctx.caret,
      };
    });

    return {
      slots,
      autoCorrectCandidate: null,
      wordContext: ctx,
    };
  }

  const rawWord = ctx.word;
  const norm = normalizeWordKey(rawWord);

  // Si contiene números o guiones bajos (ej. "Cubo_01", "Made3D"):
  // no autocorregir palabras del diccionario base, pero sí completar palabras aprendidas/contextuales.
  if (!ctx.isAlphaWord) {
    const hasLetters = /[a-zA-ZáéíóúüÁÉÍÓÚÜñÑ]/.test(rawWord);
    const customMatches = hasLetters
      ? entries.filter(
          (e) => (e.isLearned || !NORM_TO_CANONICAL.has(e.norm)) && e.norm.startsWith(norm)
        )
      : [];
    customMatches.sort((a, b) => b.freq - a.freq || a.norm.length - b.norm.length);
    const exactCustom = customMatches.find((e) => e.norm === norm) || null;
    const alts = customMatches.filter((e) => e.norm !== norm);

    if (!exactCustom && alts.length === 0) {
      return {
        slots: [
          null,
          { label: rawWord, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end },
          null,
        ],
        autoCorrectCandidate: null,
        wordContext: ctx,
      };
    }

    const centerText = exactCustom ? exactCustom.word : alts[0].word;
    const leftSlot = exactCustom
      ? alts[0]
        ? { label: alts[0].word, insertText: alts[0].word, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
        : null
      : { label: `"${rawWord}"`, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end };
    const rightCand = exactCustom ? alts[1] : alts[1];
    return {
      slots: [
        leftSlot,
        {
          label: centerText,
          insertText: centerText,
          kind: exactCustom ? 'exact' : 'completion',
          replaceStart: ctx.start,
          replaceEnd: ctx.end,
        },
        rightCand
          ? { label: rightCand.word, insertText: rightCand.word, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
          : null,
      ],
      autoCorrectCandidate: null,
      wordContext: ctx,
    };
  }

  const canonicalExact = !blockedSet.has(norm) ? NORM_TO_CANONICAL.get(norm) : null;
  const dynamicExact = entries.find((e) => e.norm === norm)?.word || null;
  const exactWord = dynamicExact || canonicalExact || null;

  // Caso 1: La palabra ya existe exactamente en diccionario/aprendidas/contexto
  if (exactWord) {
    const needsAccentFix =
      exactWord !== rawWord &&
      normalizeWordKey(exactWord) === norm &&
      exactWord.toLowerCase() !== rawWord.toLowerCase();

    const prefixMatches = [];
    for (const entry of entries) {
      if (entry.norm === norm) continue;
      if (entry.norm.startsWith(norm)) {
        prefixMatches.push(entry);
      }
      if (prefixMatches.length >= 16) break;
    }
    prefixMatches.sort((a, b) => b.freq - a.freq || a.norm.length - b.norm.length);

    const bestCenterText = needsAccentFix
      ? applyCasePattern(exactWord, rawWord)
      : rawWord;

    const alt1 = prefixMatches[0] ? applyCasePattern(prefixMatches[0].word, rawWord) : null;
    const alt2 = prefixMatches[1] ? applyCasePattern(prefixMatches[1].word, rawWord) : null;

    const autoCorrectCandidate =
      needsAccentFix && suppressedWord !== rawWord && rawWord.length >= 4
        ? {
            from: rawWord,
            to: bestCenterText,
            replaceStart: ctx.start,
            replaceEnd: ctx.end,
          }
        : null;

    const leftSlot = autoCorrectCandidate
      ? { label: `"${rawWord}"`, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end }
      : alt1
      ? { label: alt1, insertText: alt1, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
      : null;

    const centerSlot = {
      label: bestCenterText,
      insertText: bestCenterText,
      kind: autoCorrectCandidate ? 'autocorrect' : 'exact',
      replaceStart: ctx.start,
      replaceEnd: ctx.end,
    };

    const rightWord = autoCorrectCandidate ? alt1 : alt2;
    const rightSlot = rightWord
      ? { label: rightWord, insertText: rightWord, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
      : null;

    return {
      slots: [leftSlot, centerSlot, rightSlot],
      autoCorrectCandidate,
      wordContext: ctx,
    };
  }

  // Caso 2: Palabra parcial o con posibles errores -> buscar autocompletado y fuzzy ("mayor cantidad de letras")
  const prefixCandidates = [];
  const fuzzyCandidates = [];
  const maxAllowedDist = norm.length <= 4 ? 1.35 : norm.length <= 7 ? 2.15 : 2.75;

  for (const entry of entries) {
    const learnedMeta = learnedMetaByNorm.get(entry.norm);
    const recencyBoost = learnedMeta ? 280 + Math.min(8, learnedMeta.count) * 45 : 0;

    if (entry.norm.startsWith(norm)) {
      const lenDiff = entry.norm.length - norm.length;
      const score = entry.freq + recencyBoost + 450 - lenDiff * 35;
      prefixCandidates.push({ entry, score, isPrefix: true, dist: 0, ratio: norm.length / entry.norm.length });
      continue;
    }

    // Para palabras con números/guión bajo no hacemos fuzzy sobre texto alfabético corto
    if (!ALPHA_WORD_RE.test(entry.word) && !learnedMeta) continue;

    if (norm.length >= 3) {
      if (Math.abs(entry.norm.length - norm.length) > 2) continue;
      const dist = weightedEditDistance(norm, entry.norm);
      if (dist > maxAllowedDist) continue;
      const ratio = sharedLetterRatio(norm, entry.norm);
      if (ratio < 0.62) continue;
      const sameFirst = norm[0] === entry.norm[0] ? 160 : 0;
      const sameLast = norm[norm.length - 1] === entry.norm[entry.norm.length - 1] ? 60 : 0;
      const score =
        entry.freq * 0.55 +
        recencyBoost +
        ratio * 900 -
        dist * 420 +
        sameFirst +
        sameLast;
      fuzzyCandidates.push({ entry, score, isPrefix: false, dist, ratio });
    }
  }

  prefixCandidates.sort((a, b) => b.score - a.score);
  fuzzyCandidates.sort((a, b) => b.score - a.score);

  // Decidir si la coincidencia difusa es suficientemente fuerte para autocorrección automática
  const topFuzzy = fuzzyCandidates[0] || null;
  const topPrefix = prefixCandidates[0] || null;

  let isStrongAutoCorrect = false;
  if (
    norm.length >= 4 &&
    suppressedWord !== rawWord &&
    topFuzzy &&
    topFuzzy.ratio >= 0.7 &&
    topFuzzy.dist <= (norm.length <= 5 ? 1.35 : 2.05) &&
    (!topPrefix || topFuzzy.score > topPrefix.score + 120)
  ) {
    isStrongAutoCorrect = true;
  }

  const combined = [];
  const used = new Set();
  const pushCandidate = (cand) => {
    if (!cand || used.has(cand.entry.norm)) return;
    used.add(cand.entry.norm);
    combined.push(cand);
  };

  if (isStrongAutoCorrect) {
    pushCandidate(topFuzzy);
    pushCandidate(topPrefix);
    for (const fc of fuzzyCandidates.slice(1, 4)) pushCandidate(fc);
    for (const pc of prefixCandidates.slice(1, 4)) pushCandidate(pc);
  } else {
    for (const pc of prefixCandidates.slice(0, 3)) pushCandidate(pc);
    for (const fc of fuzzyCandidates.slice(0, 3)) pushCandidate(fc);
  }

  const bestCand = combined[0] || null;
  if (!bestCand) {
    // No encaja con nada -> dejar tal cual como lo escribió el usuario
    return {
      slots: [
        null,
        { label: rawWord, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end },
        null,
      ],
      autoCorrectCandidate: null,
      wordContext: ctx,
    };
  }

  const centerText = applyCasePattern(bestCand.entry.word, rawWord);
  const altA = combined[1] ? applyCasePattern(combined[1].entry.word, rawWord) : null;
  const altB = combined[2] ? applyCasePattern(combined[2].entry.word, rawWord) : null;

  const autoCorrectCandidate = isStrongAutoCorrect
    ? {
        from: rawWord,
        to: centerText,
        replaceStart: ctx.start,
        replaceEnd: ctx.end,
      }
    : null;

  const leftSlot = isStrongAutoCorrect
    ? { label: `"${rawWord}"`, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end }
    : altA
    ? { label: altA, insertText: altA, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
    : { label: `"${rawWord}"`, insertText: rawWord, kind: 'keep', replaceStart: ctx.start, replaceEnd: ctx.end };

  const centerSlot = {
    label: centerText,
    insertText: centerText,
    kind: isStrongAutoCorrect ? 'autocorrect' : 'completion',
    replaceStart: ctx.start,
    replaceEnd: ctx.end,
  };

  const rightWord = isStrongAutoCorrect ? altA : altB;
  const rightSlot = rightWord
    ? { label: rightWord, insertText: rightWord, kind: 'completion', replaceStart: ctx.start, replaceEnd: ctx.end }
    : null;

  return {
    slots: [leftSlot, centerSlot, rightSlot],
    autoCorrectCandidate,
    wordContext: ctx,
  };
}

