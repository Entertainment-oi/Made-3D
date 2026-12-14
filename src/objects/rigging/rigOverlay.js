import { pointSegment2D } from '../../core/raycast.js';
import {
  _vB,
  _vC,
  _vD,
  clamp,
  getBoneTipWorld,
  hasChildBone,
  isNodeChainVisible,
  projectPoint,
  projectSegment,
} from './rigMath.js';
import { isIkBone, getIkBoneColor } from './ikSolver.js';

export function getScreenEndpoints(bones, camera, W, H) {
  const endpoints = [];
  const p = { x: 0, y: 0, w: 0 };
  if (!bones || !bones.length || !camera) return endpoints;
  for (const b of bones) {
    if (!b || !isNodeChainVisible(b)) continue;
    b.updateWorldMatrix(true, false);
    const headPos = _vB.setFromMatrixPosition(b.matrixWorld);
    projectPoint(headPos, camera, W, H, p);
    const parentIsBone = Boolean(b.parent && b.parent.isBone);
    const isLeaf = !hasChildBone(b);
    if (p.w > 0.01) {
      endpoints.push({
        bone: b,
        attach: 'head',
        displayBone: b,
        x: p.x,
        y: p.y,
        isTip: isLeaf,
        isRootHead: !parentIsBone,
        isTail: false,
      });
    }
    if (isLeaf && b.length > 1e-5 && !isIkBone(b)) {
      const tailPos = getBoneTipWorld(b, 'tail', _vB);
      projectPoint(tailPos, camera, W, H, p);
      if (p.w > 0.01) {
        endpoints.push({
          bone: b,
          attach: 'tail',
          displayBone: b,
          x: p.x,
          y: p.y,
          isTip: true,
          isRootHead: false,
          isTail: true,
        });
      }
    }
  }
  return endpoints;
}

export function pickEndpoint2D(localX, localY, W, H, camera, bones, { touch = false } = {}) {
  if (!camera || !bones || !bones.length) return null;
  const endpoints = getScreenEndpoints(bones, camera, W, H);
  const tol = touch ? 22 : 13;

  let best = null;
  let bestScore = Infinity;
  for (const ep of endpoints) {
    const d = Math.hypot(localX - ep.x, localY - ep.y);
    if (d > tol) continue;
    const score = d - (ep.isTip ? 2.5 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = ep;
    }
  }
  return best;
}

export function pickBoneSegment2D(localX, localY, W, H, camera, bones, { touch = false } = {}) {
  if (!camera || !bones || !bones.length) return null;
  const boneSet = new Set(bones);
  const tol = touch ? 18 : 11;
  const pA = { x: 0, y: 0, w: 0 };
  const pB = { x: 0, y: 0, w: 0 };

  let bestBone = null;
  let bestDist = Infinity;

  for (const b of bones) {
    if (!b || !isNodeChainVisible(b)) continue;
    b.updateWorldMatrix(true, false);
    const hb = _vC.setFromMatrixPosition(b.matrixWorld);

    if (b.parent && b.parent.isBone && boneSet.has(b.parent) && isNodeChainVisible(b.parent) && !(isIkBone(b) && isIkBone(b.parent))) {
      b.parent.updateWorldMatrix(true, false);
      const hp = _vD.setFromMatrixPosition(b.parent.matrixWorld);
      if (projectSegment(hp.x, hp.y, hp.z, hb.x, hb.y, hb.z, camera, W, H, pA, pB)) {
        const { d } = pointSegment2D(localX, localY, pA.x, pA.y, pB.x, pB.y);
        if (d <= tol && d < bestDist) {
          bestDist = d;
          bestBone = b.parent;
        }
      }
    }

    if (!hasChildBone(b) && b.length > 1e-5 && !isIkBone(b)) {
      const tb = getBoneTipWorld(b, 'tail', _vD);
      if (projectSegment(hb.x, hb.y, hb.z, tb.x, tb.y, tb.z, camera, W, H, pA, pB)) {
        const { d } = pointSegment2D(localX, localY, pA.x, pA.y, pB.x, pB.y);
        if (d <= tol && d < bestDist) {
          bestDist = d;
          bestBone = b;
        }
      }
    }
  }
  return bestBone;
}

export function drawBrushCircle2D(c, camera, W, H, center, normal, radius, modeOrErase = false) {
  let ax = 1, ay = 0, az = 0;
  if (Math.abs(normal.x) > 0.85) {
    ax = 0; ay = 1; az = 0;
  }
  let ux = ay * normal.z - az * normal.y;
  let uy = az * normal.x - ax * normal.z;
  let uz = ax * normal.y - ay * normal.x;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = normal.y * uz - normal.z * uy;
  const vy = normal.z * ux - normal.x * uz;
  const vz = normal.x * uy - normal.y * ux;

  const steps = 32;
  const p = { x: 0, y: 0, w: 0 };
  c.save();
  c.beginPath();
  let started = false;
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * Math.PI * 2;
    const cs = Math.cos(th) * radius;
    const sn = Math.sin(th) * radius;
    _vC.set(
      center.x + ux * cs + vx * sn,
      center.y + uy * cs + vy * sn,
      center.z + uz * cs + vz * sn
    );
    projectPoint(_vC, camera, W, H, p);
    if (p.w <= 0.01) continue;
    if (!started) {
      c.moveTo(p.x, p.y);
      started = true;
    } else {
      c.lineTo(p.x, p.y);
    }
  }
  c.closePath();
  const mode = typeof modeOrErase === 'string' ? modeOrErase : (modeOrErase ? 'erase' : 'paint');
  c.lineWidth = 2.0;
  c.strokeStyle = mode === 'erase'
    ? 'rgba(248, 113, 113, 0.92)'
    : mode === 'smooth'
    ? 'rgba(56, 189, 248, 0.92)'
    : 'rgba(250, 204, 21, 0.92)';
  c.stroke();
  c.lineWidth = 1.0;
  c.strokeStyle = 'rgba(15, 17, 22, 0.65)';
  c.stroke();
  c.restore();
}

export function drawBoneDiamond(c, ax, ay, bx, by, active) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const strokeCol = active ? '#ffaa40' : '#5eead4';
  const fillCol = active ? 'rgba(255, 170, 64, 0.28)' : 'rgba(94, 234, 212, 0.18)';

  if (len >= 10) {
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const k = clamp(len * 0.08, 2.5, active ? 5.6 : 4.2);
    const mx = ax + dx * 0.22;
    const my = ay + dy * 0.22;

    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(mx + nx * k, my + ny * k);
    c.lineTo(bx, by);
    c.lineTo(mx - nx * k, my - ny * k);
    c.closePath();
    c.fillStyle = fillCol;
    c.fill();
    c.lineWidth = active ? 3.8 : 3.0;
    c.strokeStyle = 'rgba(10, 14, 20, 0.75)';
    c.stroke();
    c.lineWidth = active ? 2.1 : 1.5;
    c.strokeStyle = strokeCol;
    c.stroke();
  } else {
    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(bx, by);
    c.lineWidth = 3.2;
    c.strokeStyle = 'rgba(10, 14, 20, 0.75)';
    c.stroke();
    c.lineWidth = 1.6;
    c.strokeStyle = strokeCol;
    c.stroke();
  }
}

export function drawRigOverlay(rigger, c, camera, W, H, bones = []) {
  if (!rigger.enabled || !camera || !(rigger.boneTool || rigger.weightPaint)) return false;

  if (bones && bones.length) {
    const boneSet = new Set(bones);
    const pA = { x: 0, y: 0, w: 0 };
    const pB = { x: 0, y: 0, w: 0 };
    const diaNormal = [];
    const diaActive = [];
    const linNormal = [];
    const linActive = [];
    const ikGuideSegs = [];

    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';

    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      if (!b || !isNodeChainVisible(b)) continue;
      b.updateWorldMatrix(true, false);
      const hb = _vC.setFromMatrixPosition(b.matrixWorld);

      if (b.parent && b.parent.isBone && boneSet.has(b.parent) && isNodeChainVisible(b.parent)) {
        b.parent.updateWorldMatrix(true, false);
        const hp = _vD.setFromMatrixPosition(b.parent.matrixWorld);
        if (projectSegment(hp.x, hp.y, hp.z, hb.x, hb.y, hb.z, camera, W, H, pA, pB)) {
          const isSel = rigger.weightPaint
            ? rigger.selectedBone === b.parent || rigger.selectedBone === b
            : rigger.activeTipBone === b.parent || rigger.selectedBone === b.parent;
          const dx = pB.x - pA.x, dy = pB.y - pA.y;
          const len = Math.hypot(dx, dy);
          const seg = { ax: pA.x, ay: pA.y, bx: pB.x, by: pB.y, dx, dy, len, active: isSel, col: getIkBoneColor(b) || '#38bdf8' };
          if (isIkBone(b) && isIkBone(b.parent)) {
            ikGuideSegs.push(seg);
          } else {
            if (len >= 10) (isSel ? diaActive : diaNormal).push(seg);
            else (isSel ? linActive : linNormal).push(seg);
          }
        }
      }

      if (!hasChildBone(b) && b.length > 1e-5 && !isIkBone(b)) {
        const tb = getBoneTipWorld(b, 'tail', _vD);
        if (projectSegment(hb.x, hb.y, hb.z, tb.x, tb.y, tb.z, camera, W, H, pA, pB)) {
          const isSel = rigger.weightPaint
            ? rigger.selectedBone === b
            : rigger.activeTipBone === b || rigger.selectedBone === b;
          const dx = pB.x - pA.x, dy = pB.y - pA.y;
          const len = Math.hypot(dx, dy);
          const seg = { ax: pA.x, ay: pA.y, bx: pB.x, by: pB.y, dx, dy, len };
          if (len >= 10) (isSel ? diaActive : diaNormal).push(seg);
          else (isSel ? linActive : linNormal).push(seg);
        }
      }
    }

    if (ikGuideSegs.length) {
      for (let i = 0; i < ikGuideSegs.length; i++) {
        const s = ikGuideSegs[i];
        c.beginPath();
        c.moveTo(s.ax, s.ay);
        c.lineTo(s.bx, s.by);
        c.lineWidth = s.active ? 3.4 : 2.6;
        c.strokeStyle = 'rgba(10, 14, 20, 0.72)';
        c.stroke();
        c.lineWidth = s.active ? 2.0 : 1.35;
        c.strokeStyle = s.active ? '#ffaa40' : s.col;
        c.stroke();
      }
    }

    const drawDiaBatch = (list, active) => {
      if (!list.length) return;
      c.beginPath();
      const maxK = active ? 5.6 : 4.2;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const nx = -s.dy / s.len, ny = s.dx / s.len;
        const k = clamp(s.len * 0.08, 2.5, maxK);
        const mx = s.ax + s.dx * 0.22, my = s.ay + s.dy * 0.22;
        c.moveTo(s.ax, s.ay);
        c.lineTo(mx + nx * k, my + ny * k);
        c.lineTo(s.bx, s.by);
        c.lineTo(mx - nx * k, my - ny * k);
        c.closePath();
      }
      c.fillStyle = active ? 'rgba(255, 170, 64, 0.28)' : 'rgba(94, 234, 212, 0.18)';
      c.fill();
      c.lineWidth = active ? 3.8 : 3.0;
      c.strokeStyle = 'rgba(10, 14, 20, 0.75)';
      c.stroke();
      c.lineWidth = active ? 2.1 : 1.5;
      c.strokeStyle = active ? '#ffaa40' : '#5eead4';
      c.stroke();
    };
    const drawLinBatch = (list, active) => {
      if (!list.length) return;
      c.beginPath();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        c.moveTo(s.ax, s.ay);
        c.lineTo(s.bx, s.by);
      }
      c.lineWidth = 3.2;
      c.strokeStyle = 'rgba(10, 14, 20, 0.75)';
      c.stroke();
      c.lineWidth = 1.6;
      c.strokeStyle = active ? '#ffaa40' : '#5eead4';
      c.stroke();
    };

    drawDiaBatch(diaNormal, false);
    drawLinBatch(linNormal, false);
    drawDiaBatch(diaActive, true);
    drawLinBatch(linActive, true);

    const endpoints = getScreenEndpoints(bones, camera, W, H);
    const epBase = [], epTips = [], epIk = new Map(), epSelected = [];
    for (let i = 0; i < endpoints.length; i++) {
      const ep = endpoints[i];
      const isSelectedTip =
        rigger.boneTool &&
        rigger.activeTipBone === ep.bone &&
        (!ep.isTail || rigger.activeTipAttach === 'tail');
      const isSelectedWeight =
        rigger.weightPaint &&
        rigger.selectedBone === ep.displayBone;
      const ikHex = getIkBoneColor(ep.bone);
      if (isSelectedTip || isSelectedWeight) {
        epSelected.push({ ep, isSelectedTip, ikHex });
      } else if (ikHex) {
        let arr = epIk.get(ikHex);
        if (!arr) { arr = []; epIk.set(ikHex, arr); }
        arr.push(ep);
      } else if (ep.isTip) {
        epTips.push(ep);
      } else {
        epBase.push(ep);
      }
    }
    const drawCircleBatch = (list, radius, fillCol) => {
      if (!list.length) return;
      c.beginPath();
      for (let i = 0; i < list.length; i++) {
        const ep = list[i];
        c.moveTo(ep.x + radius, ep.y);
        c.arc(ep.x, ep.y, radius, 0, Math.PI * 2);
      }
      c.fillStyle = fillCol;
      c.strokeStyle = 'rgba(10, 14, 20, 0.9)';
      c.lineWidth = 1.6;
      c.fill();
      c.stroke();
    };
    drawCircleBatch(epBase, 4.2, '#38bdf8');
    drawCircleBatch(epTips, 4.6, '#5eead4');
    for (const [ikHex, list] of epIk) drawCircleBatch(list, 5.2, ikHex);
    for (let i = 0; i < epSelected.length; i++) {
      const { ep, isSelectedTip, ikHex } = epSelected[i];
      const r = isSelectedTip ? 6.5 : ikHex ? 5.2 : ep.isTip ? 4.6 : 4.2;
      c.beginPath();
      c.arc(ep.x, ep.y, r, 0, Math.PI * 2);
      c.fillStyle = ikHex || '#ffaa40';
      c.strokeStyle = 'rgba(10, 14, 20, 0.9)';
      c.lineWidth = 1.6;
      c.fill();
      c.stroke();
      c.beginPath();
      c.arc(ep.x, ep.y, 10, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(255, 170, 64, 0.85)';
      c.lineWidth = 1.4;
      c.stroke();
    }
    c.restore();
  }

  if (rigger.weightPaint && rigger.hover && rigger.hover.point && rigger.hover.normal) {
    drawBrushCircle2D(c, camera, W, H, rigger.hover.point, rigger.hover.normal, rigger.brushSize, rigger.weightBrushMode);
  }
  return true;
}

export function renderRigOverlay(rigger, canvas, camera, bones, opts = {}) {
  if (!canvas || !camera || !rigger.enabled) return false;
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
  drawRigOverlay(rigger, ctx, camera, cssW, cssH, bones);
  return true;
}
