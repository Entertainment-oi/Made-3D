// ───────── Parcheador EBML para escribir la duración real en archivos WebM ─────────
// Chrome/Edge MediaRecorder omiten el elemento Duration (0x4489) dentro de Info (0x1549A966),
// haciendo que galerías móviles y reproductores muestren "0:00". Este parche añade o actualiza
// TimecodeScale + Duration directamente en bytes sin dependencias externas.

function readVintWidth(firstByte) {
  if (!firstByte) return 0;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (firstByte & mask) === 0) {
    mask >>= 1;
    len++;
  }
  return len <= 8 ? len : 0;
}

function readEbmlId(u8, pos) {
  if (pos >= u8.length) return null;
  const len = readVintWidth(u8[pos]);
  if (!len || len > 4 || pos + len > u8.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + u8[pos + i];
  }
  return { id, length: len };
}

function readEbmlSize(u8, pos) {
  if (pos >= u8.length) return null;
  const len = readVintWidth(u8[pos]);
  if (!len || pos + len > u8.length) return null;
  const firstMask = (1 << (8 - len)) - 1;
  let val = u8[pos] & firstMask;
  let allOnes = val === firstMask;
  for (let i = 1; i < len; i++) {
    const b = u8[pos + i];
    if (b !== 0xff) allOnes = false;
    val = val * 256 + b;
  }
  return { value: val, length: len, unknown: allOnes };
}

function encodeEbmlSize(val) {
  let len = 1;
  while (len <= 8) {
    const maxVal = Math.pow(2, 7 * len) - 2; // reservar todo-unos para "desconocido"
    if (val <= maxVal) break;
    len++;
  }
  if (len > 8) len = 8;
  const out = new Uint8Array(len);
  let v = Math.floor(val);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function readUintBE(u8, pos, len) {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + u8[pos + i];
  return v;
}

export function patchWebmBufferDuration(buffer, durationMs) {
  const src = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const safeDurationMs = Math.max(1, Number(durationMs) || 0);
  if (src.length < 32) return src;

  const ebmlId = readEbmlId(src, 0);
  if (!ebmlId || ebmlId.id !== 0x1a45dfa3) return src;
  const ebmlSize = readEbmlSize(src, ebmlId.length);
  if (!ebmlSize || ebmlSize.unknown) return src;

  let pos = ebmlId.length + ebmlSize.length + ebmlSize.value;
  if (pos >= src.length) return src;

  const segId = readEbmlId(src, pos);
  if (!segId || segId.id !== 0x18538067) return src;
  const segSizePos = pos + segId.length;
  const segSize = readEbmlSize(src, segSizePos);
  if (!segSize) return src;

  const segDataStart = segSizePos + segSize.length;
  const segEnd = segSize.unknown ? src.length : Math.min(src.length, segDataStart + segSize.value);

  // Recorrer hijos directos de Segment hasta encontrar Info (0x1549A966)
  let cur = segDataStart;
  let info = null;
  const seekHeads = [];
  while (cur < segEnd) {
    const childId = readEbmlId(src, cur);
    if (!childId) break;
    const childSizePos = cur + childId.length;
    const childSize = readEbmlSize(src, childSizePos);
    if (!childSize) break;
    const dataStart = childSizePos + childSize.length;
    if (childSize.unknown) break;
    const dataEnd = Math.min(segEnd, dataStart + childSize.value);

    if (childId.id === 0x114d9b74) {
      seekHeads.push({ dataStart, dataEnd });
    } else if (childId.id === 0x1549a966) {
      info = {
        pos: cur,
        sizePos: childSizePos,
        sizeLen: childSize.length,
        sizeVal: childSize.value,
        dataStart,
        dataEnd,
      };
      break;
    } else if (childId.id === 0x1f43b675) {
      // Cluster antes de Info: poco común, parar
      break;
    }
    cur = dataEnd;
  }

  if (!info) return src;

  // Buscar TimecodeScale (0x2AD7B1) y Duration (0x4489) dentro de Info
  let timecodeScale = 1000000;
  let hasTimecodeScale = false;
  let durElem = null;

  let ic = info.dataStart;
  while (ic < info.dataEnd) {
    const id = readEbmlId(src, ic);
    if (!id) break;
    const szPos = ic + id.length;
    const sz = readEbmlSize(src, szPos);
    if (!sz || sz.unknown) break;
    const dStart = szPos + sz.length;
    const dEnd = Math.min(info.dataEnd, dStart + sz.value);

    if (id.id === 0x2ad7b1 && sz.value >= 1 && sz.value <= 8) {
      timecodeScale = readUintBE(src, dStart, sz.value) || 1000000;
      hasTimecodeScale = true;
    } else if (id.id === 0x4489 && (sz.value === 4 || sz.value === 8)) {
      durElem = { dataStart: dStart, size: sz.value };
    }
    ic = dEnd;
  }

  const durationTicks = (safeDurationMs * 1000000) / timecodeScale;

  // Caso 1: Duration ya existe dentro de Info -> sobrescribir in-place
  if (durElem) {
    const out = new Uint8Array(src);
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    if (durElem.size === 4) dv.setFloat32(durElem.dataStart, durationTicks, false);
    else dv.setFloat64(durElem.dataStart, durationTicks, false);
    return out;
  }

  // Caso 2: Insertar Duration (y TimecodeScale si faltaba) al final de Info
  const extraParts = [];
  if (!hasTimecodeScale) {
    extraParts.push(0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40); // 1_000_000 ns
  }
  const durBytes = new Uint8Array(11);
  durBytes[0] = 0x44;
  durBytes[1] = 0x89;
  durBytes[2] = 0x88;
  new DataView(durBytes.buffer).setFloat64(3, durationTicks, false);
  for (let i = 0; i < durBytes.length; i++) extraParts.push(durBytes[i]);

  const extra = new Uint8Array(extraParts);
  const newInfoPayloadLen = info.sizeVal + extra.length;
  const newInfoSizeVint = encodeEbmlSize(newInfoPayloadLen);
  const delta = (newInfoSizeVint.length - info.sizeLen) + extra.length;

  const out = new Uint8Array(src.length + delta);
  // Copiar hasta el tamaño de Info
  out.set(src.subarray(0, info.sizePos), 0);
  // Nuevo tamaño VINT de Info
  out.set(newInfoSizeVint, info.sizePos);
  // Hijos existentes de Info
  const infoChildrenDest = info.sizePos + newInfoSizeVint.length;
  out.set(src.subarray(info.dataStart, info.dataEnd), infoChildrenDest);
  // Nuevos elementos TimecodeScale / Duration
  out.set(extra, infoChildrenDest + info.sizeVal);
  // Resto del Segment (Tracks, Clusters, etc.)
  out.set(src.subarray(info.dataEnd), infoChildrenDest + info.sizeVal + extra.length);

  // Si Segment tenía tamaño fijo (no desconocido) y cabe en los mismos bytes de VINT, actualizarlo
  if (!segSize.unknown) {
    const newSegVint = encodeEbmlSize(segSize.value + delta);
    if (newSegVint.length === segSize.length) {
      out.set(newSegVint, segSizePos);
    }
  }

  // Ajustar offsets de SeekHead anteriores a Info que apunten después de Info
  const infoRelEnd = info.dataEnd - segDataStart;
  for (const sh of seekHeads) {
    let sc = sh.dataStart;
    while (sc < sh.dataEnd) {
      const sId = readEbmlId(out, sc);
      if (!sId) break;
      const sSzPos = sc + sId.length;
      const sSz = readEbmlSize(out, sSzPos);
      if (!sSz || sSz.unknown) break;
      const sStart = sSzPos + sSz.length;
      const sEnd = Math.min(sh.dataEnd, sStart + sSz.value);
      if (sId.id === 0x4dbb) {
        let kc = sStart;
        while (kc < sEnd) {
          const kId = readEbmlId(out, kc);
          if (!kId) break;
          const kSzPos = kc + kId.length;
          const kSz = readEbmlSize(out, kSzPos);
          if (!kSz || kSz.unknown) break;
          const kStart = kSzPos + kSz.length;
          const kEnd = Math.min(sEnd, kStart + kSz.value);
          if (kId.id === 0x53ac && kSz.value >= 1 && kSz.value <= 6) {
            const oldOffset = readUintBE(out, kStart, kSz.value);
            if (oldOffset >= infoRelEnd) {
              const nextOffset = oldOffset + delta;
              if (nextOffset < Math.pow(2, kSz.value * 8)) {
                let tmp = nextOffset;
                for (let b = kSz.value - 1; b >= 0; b--) {
                  out[kStart + b] = tmp & 0xff;
                  tmp = Math.floor(tmp / 256);
                }
              }
            }
          }
          kc = kEnd;
        }
      }
      sc = sEnd;
    }
  }

  return out;
}

export async function patchWebmDuration(blob, durationMs) {
  if (!blob || !(durationMs > 0)) return blob;
  try {
    const ab = await blob.arrayBuffer();
    const patched = patchWebmBufferDuration(ab, durationMs);
    if (patched.buffer === ab) return blob;
    return new Blob([patched], { type: blob.type || 'video/webm' });
  } catch (_) {
    return blob;
  }
}
