function _projectWorld(wx, wy, wz, vMat, pMat, W, H) {
  const v = vMat?.elements;
  const p = pMat?.elements;
  if (!v || !p) return null;
  const vx = v[0] * wx + v[4] * wy + v[8] * wz + v[12];
  const vy = v[1] * wx + v[5] * wy + v[9] * wz + v[13];
  const vz = v[2] * wx + v[6] * wy + v[10] * wz + v[14];
  const vw = v[3] * wx + v[7] * wy + v[11] * wz + v[15];

  const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12] * vw;
  const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13] * vw;
  const cz = p[2] * vx + p[6] * vy + p[10] * vz + p[14] * vw;
  const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15] * vw;
  if (cw <= 1e-4) return null;
  const invW = 1 / cw;
  const ndcZ = cz * invW;
  if (ndcZ < -1 || ndcZ > 1.2) return null;
  return {
    x: (cx * invW * 0.5 + 0.5) * W,
    y: (0.5 - cy * invW * 0.5) * H,
    z: ndcZ,
  };
}

function _drawXZRing(ctx, mw, radius, vMat, pMat, W, H) {
  const steps = 32;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lx = Math.cos(a) * radius;
    const lz = Math.sin(a) * radius;
    const wx = mw[0] * lx + mw[8] * lz + mw[12];
    const wy = mw[1] * lx + mw[9] * lz + mw[13];
    const wz = mw[2] * lx + mw[10] * lz + mw[14];
    const pt = _projectWorld(wx, wy, wz, vMat, pMat, W, H);
    if (!pt) {
      started = false;
      continue;
    }
    if (!started) {
      ctx.moveTo(pt.x, pt.y);
      started = true;
    } else {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  ctx.stroke();
}

export function drawParticlesOverlay(ctx, camera, scene, W, H, options = {}) {
  if (!ctx || !camera || !scene) return;
  const opts = options instanceof Set ? { selectedSet: options } : (options || {});
  const selected = opts.selected || null;
  const selectedSet = opts.selectedSet || null;
  const multiSelectSet = opts.multiSelectSet || null;

  camera.updateWorldMatrix(true, false);
  const vMat = camera.viewMatrix;
  const pMat = camera.projectionMatrix;
  const emitters = [];
  scene.traverse((n) => {
    if (n && n.isParticleEmitter && n.visible !== false && n.showOverlay !== false) {
      emitters.push(n);
    }
  });
  if (!emitters.length) return;

  ctx.save();
  for (const em of emitters) {
    em.updateWorldMatrix(true, false);
    const mw = em.matrixWorld?.elements;
    if (!mw) continue;
    const ex = mw[12], ey = mw[13], ez = mw[14];
    const center = _projectWorld(ex, ey, ez, vMat, pMat, W, H);
    if (!center) continue;

    const isSel = Boolean(
      (selectedSet && selectedSet.has(em)) ||
      (selected && selected === em)
    );
    const isMulti = Boolean(isSel && multiSelectSet && multiSelectSet.size > 1);
    const baseCol = em.color ? em.color.getStyle() : '#fb923c';
    const strokeCol = isMulti ? '#facc15' : isSel ? '#f59e0b' : (em.enabled ? baseCol : '#94a3b8');

    // Dirección de emisión (+Y local o -Y para lluvia/nieve)
    const sign = em.directionSign < 0 ? -1 : 1;
    const len = 0.75 * sign;
    const tx = ex + mw[4] * len;
    const ty = ey + mw[5] * len;
    const tz = ez + mw[6] * len;
    const tip = _projectWorld(tx, ty, tz, vMat, pMat, W, H);

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = isSel ? 1.8 : 1.15;
    ctx.globalAlpha = isSel ? 0.92 : 0.45;
    if (em.emitterShape !== 'point' && em.emitterRadius > 0.02) {
      ctx.setLineDash([4, 4]);
      _drawXZRing(ctx, mw, em.emitterRadius, vMat, pMat, W, H);
      ctx.setLineDash([]);
    }

    if (tip) {
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Estrella / icono del emisor
    ctx.globalAlpha = 1;
    const r = isSel ? 9 : 7;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.beginPath();
    ctx.arc(center.x, center.y, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = isSel ? 2.1 : 1.5;
    ctx.stroke();

    // Destello de 4 puntas adentro
    ctx.fillStyle = strokeCol;
    ctx.beginPath();
    const ir = r * 0.34;
    const or = r * 0.78;
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      const rad = k % 2 === 0 ? or : ir;
      const px = center.x + Math.cos(ang) * rad;
      const py = center.y + Math.sin(ang) * rad;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
