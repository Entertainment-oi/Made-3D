import { Vec3 } from '../math/Vec3.js';
import { evalFalloff } from './sculptGeometry.js';

const _v1 = new Vec3();
const _tan = new Vec3();
const _bitan = new Vec3();
const _proj = new Vec3();

export const TOOL_COLORS = {
  draw: '#60a5fa',
  carve: '#f87171',
  clay: '#f59e0b',
  crease: '#fb7185',
  grab: '#fbbf24',
  smooth: '#34d399',
  inflate: '#a78bfa',
  deflate: '#c084fc',
  flatten: '#38bdf8',
  pinch: '#f472b6',
};

export function applySculptBrushAt(sculptor, geo, topo, tool, cx, cy, cz, lnx, lny, lnz, r, invert, isMirrorPass) {
  const pos = geo.attributes.position.array;
  const nor = geo.attributes.normal.array;
  const {
    W, weldOffsets, weldMembers,
    adjOffsets, adjNeighbors, smoothBuf,
    activeWelds, activeWeights,
  } = topo;

  const r2 = r * r;
  const symAxis = sculptor._getSymmetryAxisIndex();
  let activeCount = 0;

  let avgNx = 0, avgNy = 0, avgNz = 0;
  let avgPx = 0, avgPy = 0, avgPz = 0;
  let wSum = 0;

  for (let w = 0; w < W; w++) {
    const rep = weldMembers[weldOffsets[w]];
    const rep3 = rep * 3;
    const vx = pos[rep3], vy = pos[rep3 + 1], vz = pos[rep3 + 2];
    const dx = vx - cx, dy = vy - cy, dz = vz - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r2) continue;

    if (isMirrorPass && symAxis >= 0) {
      const px = symAxis === 0 ? -cx : cx;
      const py = symAxis === 1 ? -cy : cy;
      const pz = symAxis === 2 ? -cz : cz;
      const d2Other = (vx - px) ** 2 + (vy - py) ** 2 + (vz - pz) ** 2;
      if (d2Other < d2) continue;
    }

    const vnx = nor[rep3], vny = nor[rep3 + 1], vnz = nor[rep3 + 2];
    if (sculptor.frontFacesOnly && (vnx * lnx + vny * lny + vnz * lnz) <= -0.15) continue;

    const weight = evalFalloff(Math.sqrt(d2) / r, sculptor.falloff);
    if (weight <= 0) continue;

    activeWelds[activeCount] = w;
    activeWeights[activeCount] = weight;
    activeCount++;

    avgNx += vnx * weight; avgNy += vny * weight; avgNz += vnz * weight;
    avgPx += vx * weight; avgPy += vy * weight; avgPz += vz * weight;
    wSum += weight;
  }

  if (!activeCount || wSum <= 1e-8) return;

  const avgLen = Math.hypot(avgNx, avgNy, avgNz);
  if (avgLen > 1e-6) {
    avgNx /= avgLen; avgNy /= avgLen; avgNz /= avgLen;
  } else {
    avgNx = lnx; avgNy = lny; avgNz = lnz;
  }
  avgPx /= wSum; avgPy /= wSum; avgPz /= wSum;

  const str = sculptor.strength;
  const sign = invert ? -1 : 1;

  if (tool === 'smooth') {
    const tBase = Math.min(0.88, str * 0.65);
    for (let i = 0; i < activeCount; i++) {
      const w = activeWelds[i];
      const weight = activeWeights[i];
      const aStart = adjOffsets[w], aEnd = adjOffsets[w + 1];
      const nbCount = aEnd - aStart;
      const rep3 = weldMembers[weldOffsets[w]] * 3;
      const vx = pos[rep3], vy = pos[rep3 + 1], vz = pos[rep3 + 2];
      if (!nbCount) {
        smoothBuf[w * 3] = vx; smoothBuf[w * 3 + 1] = vy; smoothBuf[w * 3 + 2] = vz;
        continue;
      }
      let sx = 0, sy = 0, sz = 0;
      for (let k = aStart; k < aEnd; k++) {
        const nb = adjNeighbors[k];
        const nb3 = weldMembers[weldOffsets[nb]] * 3;
        sx += pos[nb3]; sy += pos[nb3 + 1]; sz += pos[nb3 + 2];
      }
      const invN = 1 / nbCount;
      const blend = tBase * weight;
      smoothBuf[w * 3] = vx + (sx * invN - vx) * blend;
      smoothBuf[w * 3 + 1] = vy + (sy * invN - vy) * blend;
      smoothBuf[w * 3 + 2] = vz + (sz * invN - vz) * blend;
    }
    for (let i = 0; i < activeCount; i++) {
      const w = activeWelds[i];
      const nx = smoothBuf[w * 3], ny = smoothBuf[w * 3 + 1], nz = smoothBuf[w * 3 + 2];
      const start = weldOffsets[w], end = weldOffsets[w + 1];
      for (let k = start; k < end; k++) {
        const m3 = weldMembers[k] * 3;
        pos[m3] = nx; pos[m3 + 1] = ny; pos[m3 + 2] = nz;
      }
    }
    return;
  }

  const baseAmp = r * str * 0.14;
  for (let i = 0; i < activeCount; i++) {
    const w = activeWelds[i];
    const weight = activeWeights[i];
    const rep3 = weldMembers[weldOffsets[w]] * 3;
    let vx = pos[rep3], vy = pos[rep3 + 1], vz = pos[rep3 + 2];
    let dx = 0, dy = 0, dz = 0;

    if (tool === 'draw') {
      const amt = sign * baseAmp * weight;
      dx = avgNx * amt; dy = avgNy * amt; dz = avgNz * amt;
    } else if (tool === 'carve') {
      const amt = -sign * baseAmp * 1.1 * weight;
      dx = avgNx * amt; dy = avgNy * amt; dz = avgNz * amt;
    } else if (tool === 'clay') {
      const proj = (vx - avgPx) * avgNx + (vy - avgPy) * avgNy + (vz - avgPz) * avgNz;
      const lift = sign * baseAmp - proj * 0.35 * str;
      const amt = lift * weight;
      dx = avgNx * amt; dy = avgNy * amt; dz = avgNz * amt;
    } else if (tool === 'crease') {
      const indent = -sign * baseAmp * 0.95 * weight;
      const pull = sign * Math.min(0.45, str * 0.18) * weight;
      dx = avgNx * indent + (cx - vx) * pull;
      dy = avgNy * indent + (cy - vy) * pull;
      dz = avgNz * indent + (cz - vz) * pull;
    } else if (tool === 'inflate') {
      const vnx = nor[rep3], vny = nor[rep3 + 1], vnz = nor[rep3 + 2];
      const amt = sign * baseAmp * weight;
      dx = vnx * amt; dy = vny * amt; dz = vnz * amt;
    } else if (tool === 'deflate') {
      const vnx = nor[rep3], vny = nor[rep3 + 1], vnz = nor[rep3 + 2];
      const amt = -sign * baseAmp * weight;
      dx = vnx * amt; dy = vny * amt; dz = vnz * amt;
    } else if (tool === 'flatten') {
      const proj = (vx - avgPx) * avgNx + (vy - avgPy) * avgNy + (vz - avgPz) * avgNz;
      const amt = -proj * sign * Math.min(0.85, str * 0.55) * weight;
      dx = avgNx * amt; dy = avgNy * amt; dz = avgNz * amt;
    } else if (tool === 'pinch') {
      const pull = sign * Math.min(0.55, str * 0.22) * weight;
      dx = (cx - vx) * pull;
      dy = (cy - vy) * pull;
      dz = (cz - vz) * pull;
    }

    vx += dx; vy += dy; vz += dz;
    const start = weldOffsets[w], end = weldOffsets[w + 1];
    for (let k = start; k < end; k++) {
      const m3 = weldMembers[k] * 3;
      pos[m3] = vx; pos[m3 + 1] = vy; pos[m3 + 2] = vz;
    }
  }
}

export function drawSculptCursor(sculptor, ctx, camera, width, height, hover, opts = {}) {
  if (!ctx || !camera || !hover || !hover.point || !hover.normal) return;
  const tool = opts.shift ? 'smooth' : sculptor.tool;
  const color = opts.invert ? '#f87171' : (TOOL_COLORS[tool] || '#60a5fa');

  const drawRing = (center, normal, dashed = false, alpha = 1) => {
    const ref = Math.abs(normal.y) < 0.9 ? _v1.set(0, 1, 0) : _v1.set(1, 0, 0);
    _tan.crossVectors(ref, normal).normalize();
    _bitan.crossVectors(normal, _tan).normalize();

    const steps = 36;
    const r = sculptor.radius;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.4 : 2.0;
    if (dashed) ctx.setLineDash([5, 4]);

    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
      _proj.set(
        center.x + _tan.x * ca + _bitan.x * sa,
        center.y + _tan.y * ca + _bitan.y * sa,
        center.z + _tan.z * ca + _bitan.z * sa
      ).project(camera);
      if (_proj.z < -1 || _proj.z > 1) { started = false; continue; }
      const sx = (_proj.x * 0.5 + 0.5) * width;
      const sy = (-_proj.y * 0.5 + 0.5) * height;
      if (!started) { ctx.moveTo(sx, sy); started = true; }
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    if (!dashed) {
      const ir = r * (0.18 + 0.55 * sculptor.strength);
      ctx.beginPath();
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.1;
      started = false;
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const ca = Math.cos(a) * ir, sa = Math.sin(a) * ir;
        _proj.set(
          center.x + _tan.x * ca + _bitan.x * sa,
          center.y + _tan.y * ca + _bitan.y * sa,
          center.z + _tan.z * ca + _bitan.z * sa
        ).project(camera);
        if (_proj.z < -1 || _proj.z > 1) { started = false; continue; }
        const sx = (_proj.x * 0.5 + 0.5) * width;
        const sy = (-_proj.y * 0.5 + 0.5) * height;
        if (!started) { ctx.moveTo(sx, sy); started = true; }
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();

      _proj.copy(center).project(camera);
      if (_proj.z >= -1 && _proj.z <= 1) {
        const cx2 = (_proj.x * 0.5 + 0.5) * width;
        const cy2 = (-_proj.y * 0.5 + 0.5) * height;
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx2, cy2, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  drawRing(hover.point, hover.normal, false, 0.95);
  if (hover.mirrorPoint && hover.mirrorNormal && hover.point.distanceTo(hover.mirrorPoint) > 1e-3) {
    drawRing(hover.mirrorPoint, hover.mirrorNormal, true, 0.6);
  }
}

export function renderSculptOverlay(sculptor, canvas, camera, hover, opts = {}) {
  if (!canvas || canvas.hidden || !camera) return false;
  const refEl = opts.referenceElement || canvas;
  const cssW = Math.max(1, opts.width || refEl.clientWidth || canvas.clientWidth || 1);
  const cssH = Math.max(1, opts.height || refEl.clientHeight || canvas.clientHeight || 1);
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, opts.maxDpr ?? 2);
  const pw = Math.round(cssW * dpr);
  const ph = Math.round(cssH * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  if (hover) {
    drawSculptCursor(sculptor, ctx, camera, cssW, cssH, hover, opts);
  }
  return true;
}
