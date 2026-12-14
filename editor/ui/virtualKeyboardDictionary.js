import { normalizeWordKey } from './virtualKeyboardSuggestions.js';

export const VK_LEARNED_WORDS_KEY = 'made3d_vk_learned_words_v1';
export const VK_LEGACY_RECENT_KEY = 'made3d_vk_recent_words_v1';
export const VK_BLOCKED_WORDS_KEY = 'made3d_vk_blocked_words_v1';
export const VK_DICTIONARY_EVENT = 'made3d:vkdictionarychange';

const MAX_LEARNED_WORDS = 250;
const MAX_BLOCKED_WORDS = 250;
const VALID_LEARNED_TOKEN_RE = /^[a-zA-Z0-9áéíóúüÁÉÍÓÚÜñÑ_-]+$/;
const LETTER_CHAR_GLOBAL_RE = /[a-zA-ZáéíóúüÁÉÍÓÚÜñÑ]/g;

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

function dispatchDictionaryChange(detail = {}) {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function' &&
      typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent(VK_DICTIONARY_EVENT, { detail }));
    }
  } catch (_) {
    /* ignore custom event errors */
  }
}

export function normalizeLearnedWord(raw) {
  let clean = String(raw ?? '').trim();
  if (!clean) return '';
  // Quita puntuación envolvente común si viene al final/inicio de una frase
  clean = clean.replace(/^[^a-zA-Z0-9áéíóúüÁÉÍÓÚÜñÑ]+|[^a-zA-Z0-9áéíóúüÁÉÍÓÚÜñÑ]+$/g, '');
  if (clean.length < 2 || clean.length > 40) return '';
  if (!VALID_LEARNED_TOKEN_RE.test(clean)) return '';
  const letters = clean.match(LETTER_CHAR_GLOBAL_RE);
  if (!letters || letters.length < 2) return '';
  return clean;
}

function readJsonArray(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeJsonArray(storage, key, arr) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(key, JSON.stringify(arr));
  } catch (_) {
    /* ignore storage quota errors */
  }
}

export function readBlockedWords(storage = getDefaultStorage()) {
  const rawList = readJsonArray(storage, VK_BLOCKED_WORDS_KEY);
  if (!rawList) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const norm = normalizeWordKey(String(item || '').trim());
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= MAX_BLOCKED_WORDS) break;
  }
  return out;
}

function sanitizeLearnedEntries(rawList, blockedSet = new Set()) {
  const map = new Map();
  const now = Date.now();
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const isString = typeof item === 'string';
    const rawWord = isString ? item : item?.word;
    const word = normalizeLearnedWord(rawWord);
    if (!word) continue;
    const norm = normalizeWordKey(word);
    if (!norm || blockedSet.has(norm)) continue;

    const count = isString ? 1 : Math.max(1, Math.round(Number(item?.count) || 1));
    const updatedAt = isString
      ? now - i * 10
      : Math.max(0, Number(item?.updatedAt) || (now - i * 10));
    const source = !isString && item?.source === 'manual' ? 'manual' : 'typed';

    const prev = map.get(norm);
    if (!prev) {
      map.set(norm, { word, norm, count, updatedAt, source });
    } else {
      prev.count += count;
      if (updatedAt >= prev.updatedAt) {
        prev.updatedAt = updatedAt;
        if (source === 'manual' || prev.source !== 'manual') {
          prev.word = word;
        }
      }
      if (source === 'manual') prev.source = 'manual';
    }
  }
  const out = Array.from(map.values());
  out.sort((a, b) => b.updatedAt - a.updatedAt || b.count - a.count);
  return out.slice(0, MAX_LEARNED_WORDS);
}

export function readLearnedWords(storage = getDefaultStorage()) {
  const blockedSet = new Set(readBlockedWords(storage));
  const raw = readJsonArray(storage, VK_LEARNED_WORDS_KEY);
  if (raw) {
    return sanitizeLearnedEntries(raw, blockedSet);
  }
  // Migración automática desde el historial simple previo
  const legacy = readJsonArray(storage, VK_LEGACY_RECENT_KEY);
  if (legacy && legacy.length) {
    const migrated = sanitizeLearnedEntries(legacy, blockedSet);
    writeJsonArray(storage, VK_LEARNED_WORDS_KEY, migrated);
    return migrated;
  }
  return [];
}

function saveLearnedEntries(storage, entries) {
  const sorted = entries.slice().sort((a, b) => b.updatedAt - a.updatedAt || b.count - a.count);
  if (sorted.length > MAX_LEARNED_WORDS) {
    // Prioriza conservar manuales y palabras más frecuentes antes de recortar
    sorted.sort((a, b) => {
      const scoreA = (a.source === 'manual' ? 1e13 : 0) + a.count * 1e9 + a.updatedAt;
      const scoreB = (b.source === 'manual' ? 1e13 : 0) + b.count * 1e9 + b.updatedAt;
      return scoreB - scoreA;
    });
    sorted.length = MAX_LEARNED_WORDS;
    sorted.sort((a, b) => b.updatedAt - a.updatedAt || b.count - a.count);
  }
  writeJsonArray(storage, VK_LEARNED_WORDS_KEY, sorted);
  return sorted;
}

export function learnKeyboardWord(
  rawWord,
  { storage = getDefaultStorage(), source = 'typed', forceUnblock = false, dispatch = true } = {}
) {
  const word = normalizeLearnedWord(rawWord);
  if (!word) {
    return { ok: false, reason: 'invalid', entry: null, entries: readLearnedWords(storage) };
  }
  const norm = normalizeWordKey(word);
  let blocked = readBlockedWords(storage);
  const wasBlocked = blocked.includes(norm);

  if (wasBlocked) {
    if (source === 'manual' || forceUnblock) {
      blocked = blocked.filter((b) => b !== norm);
      writeJsonArray(storage, VK_BLOCKED_WORDS_KEY, blocked);
    } else {
      return { ok: false, reason: 'blocked', entry: null, entries: readLearnedWords(storage) };
    }
  }

  const entries = readLearnedWords(storage);
  const now = Date.now();
  let entry = entries.find((e) => e.norm === norm);

  if (entry) {
    entry.count += 1;
    entry.updatedAt = now;
    if (source === 'manual') {
      entry.source = 'manual';
      entry.word = word;
    } else if (entry.source !== 'manual') {
      const isAllCaps = word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase();
      if (!isAllCaps) {
        entry.word = word;
      }
    }
  } else {
    entry = {
      word,
      norm,
      count: 1,
      updatedAt: now,
      source: source === 'manual' ? 'manual' : 'typed',
    };
    entries.unshift(entry);
  }

  const saved = saveLearnedEntries(storage, entries);
  if (dispatch) {
    dispatchDictionaryChange({ action: 'learn', norm, word: entry.word });
  }
  return { ok: true, entry, entries: saved };
}

export function learnWordsFromText(
  text,
  { storage = getDefaultStorage(), skipNorms = null, dispatch = true } = {}
) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const added = [];
  const parts = raw.split(/[\s,.;:!?¿¡"'()[\]{}<>/\\]+/);
  for (const part of parts) {
    const clean = normalizeLearnedWord(part);
    if (!clean) continue;
    const norm = normalizeWordKey(clean);
    if (skipNorms && skipNorms.has(norm)) continue;
    const res = learnKeyboardWord(clean, { storage, source: 'typed', dispatch: false });
    if (res.ok && res.entry) {
      added.push(res.entry);
      if (skipNorms) skipNorms.add(norm);
    }
  }
  if (added.length && dispatch) {
    dispatchDictionaryChange({ action: 'learnBatch', count: added.length });
  }
  return added;
}

export function removeLearnedWord(
  wordOrNorm,
  { storage = getDefaultStorage(), dispatch = true } = {}
) {
  const norm = normalizeWordKey(String(wordOrNorm ?? '').trim());
  if (!norm) {
    return { removed: false, norm: '', entries: readLearnedWords(storage) };
  }
  const entries = readLearnedWords(storage);
  const next = entries.filter((e) => e.norm !== norm);
  const removed = next.length !== entries.length;
  if (removed) {
    saveLearnedEntries(storage, next);
    const legacy = readJsonArray(storage, VK_LEGACY_RECENT_KEY);
    if (legacy) {
      writeJsonArray(
        storage,
        VK_LEGACY_RECENT_KEY,
        legacy.filter((w) => normalizeWordKey(String(w || '').trim()) !== norm)
      );
    }
    if (dispatch) {
      dispatchDictionaryChange({ action: 'remove', norm });
    }
  }
  return { removed, norm, entries: next };
}

export function forgetKeyboardSuggestion(
  wordOrNorm,
  { storage = getDefaultStorage(), isBuiltin = false, dispatch = true } = {}
) {
  const norm = normalizeWordKey(String(wordOrNorm ?? '').trim());
  if (!norm) return { ok: false, norm: '', removedLearned: false, blockedAdded: false };

  const removeRes = removeLearnedWord(norm, { storage, dispatch: false });
  let blockedAdded = false;
  if (isBuiltin) {
    const blocked = readBlockedWords(storage);
    if (!blocked.includes(norm)) {
      blocked.unshift(norm);
      if (blocked.length > MAX_BLOCKED_WORDS) blocked.length = MAX_BLOCKED_WORDS;
      writeJsonArray(storage, VK_BLOCKED_WORDS_KEY, blocked);
      blockedAdded = true;
    }
  }

  if (dispatch && (removeRes.removed || blockedAdded)) {
    dispatchDictionaryChange({ action: 'forget', norm });
  }
  return {
    ok: true,
    norm,
    removedLearned: removeRes.removed,
    blockedAdded,
  };
}

export function clearLearnedWords({ storage = getDefaultStorage(), dispatch = true } = {}) {
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(VK_LEARNED_WORDS_KEY);
      storage.removeItem(VK_LEGACY_RECENT_KEY);
    } catch (_) {
      /* ignore storage errors */
    }
  } else {
    writeJsonArray(storage, VK_LEARNED_WORDS_KEY, []);
  }
  if (dispatch) {
    dispatchDictionaryChange({ action: 'clearLearned' });
  }
}

export function unblockKeyboardWord(
  wordOrNorm,
  { storage = getDefaultStorage(), dispatch = true } = {}
) {
  const norm = normalizeWordKey(String(wordOrNorm ?? '').trim());
  if (!norm) return readBlockedWords(storage);
  const next = readBlockedWords(storage).filter((b) => b !== norm);
  writeJsonArray(storage, VK_BLOCKED_WORDS_KEY, next);
  if (dispatch) {
    dispatchDictionaryChange({ action: 'unblock', norm });
  }
  return next;
}

export function clearBlockedWords({ storage = getDefaultStorage(), dispatch = true } = {}) {
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(VK_BLOCKED_WORDS_KEY);
    } catch (_) {
      /* ignore storage errors */
    }
  } else {
    writeJsonArray(storage, VK_BLOCKED_WORDS_KEY, []);
  }
  if (dispatch) {
    dispatchDictionaryChange({ action: 'clearBlocked' });
  }
}

export function syncKeyboardDictionaryAcrossTabs(onChange) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onStorage = (e) => {
    if (
      !e ||
      !e.key ||
      e.key === VK_LEARNED_WORDS_KEY ||
      e.key === VK_BLOCKED_WORDS_KEY ||
      e.key === VK_LEGACY_RECENT_KEY
    ) {
      onChange?.();
    }
  };
  const onCustom = () => {
    onChange?.();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(VK_DICTIONARY_EVENT, onCustom);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(VK_DICTIONARY_EVENT, onCustom);
  };
}
