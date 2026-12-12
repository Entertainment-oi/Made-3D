import { Vec3 } from '../../math/Vec3.js';

const _tmpVec = new Vec3();
const _tmpPos = new Vec3();

export function projectBaseVertsImpl(editor, camera, mesh, base, W, H) {
  mesh.updateWorldMatrix(true, false);
  const pts = new Array(base.verts.length);
  for (let i = 0; i < base.verts.length; i++) {
    const v = base.verts[i];
    _tmpVec.set(v.x, v.y, v.z).applyMatrix4(mesh.matrixWorld);
    pts[i] = editor._renderer2d.project(camera, _tmpVec, W, H);
  }
  return pts;
}

export function drawBoxSelectRectImpl(editor, ctx, bd) {
  const isYellow = editor.multiSelectMode || bd.additive || bd.shift;
  const strokeCol = isYellow ? '#facc15' : '#38bdf8';
  const fillCol = isYellow ? 'rgba(250, 204, 21, 0.18)' : 'rgba(56, 189, 248, 0.16)';
  if (!bd.started) {
    if (!bd.armed) return;
    const cx = bd.x0;
    const cy = bd.y0;
    const r = 14;
    const arm = 6;
    ctx.save();
    ctx.strokeStyle = strokeCol;
    ctx.fillStyle = fillCol;
    ctx.lineWidth = 1.8;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r + arm); ctx.lineTo(cx - r, cy - r); ctx.lineTo(cx - r + arm, cy - r);
    ctx.moveTo(cx + r - arm, cy - r); ctx.lineTo(cx + r, cy - r); ctx.lineTo(cx + r, cy - r + arm);
    ctx.moveTo(cx + r, cy + r - arm); ctx.lineTo(cx + r, cy + r); ctx.lineTo(cx + r - arm, cy + r);
    ctx.moveTo(cx - r + arm, cy + r); ctx.lineTo(cx - r, cy + r); ctx.lineTo(cx - r, cy + r - arm);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const x = Math.min(bd.x0, bd.x1);
  const y = Math.min(bd.y0, bd.y1);
  const w = Math.abs(bd.x1 - bd.x0);
  const h = Math.abs(bd.y1 - bd.y0);
  if (w < 2 && h < 2) return;
  ctx.save();
  ctx.fillStyle = fillCol;
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

export function drawCutPreviewImpl(editor, ctx, camera, mesh, cd, W, H) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (cd.mode === 'loop' && cd.preview?.previewSegments?.length) {
    mesh.updateWorldMatrix(true, false);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (const [a, b] of cd.preview.previewSegments) {
      _tmpPos.set(a.x, a.y, a.z).applyMatrix4(mesh.matrixWorld);
      _tmpVec.set(b.x, b.y, b.z).applyMatrix4(mesh.matrixWorld);
      const pa = editor._renderer2d.project(camera, _tmpPos, W, H);
      const pb = editor._renderer2d.project(camera, _tmpVec, W, H);
      if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
    }
    ctx.stroke();

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cd.x0, cd.y0);
    ctx.lineTo(cd.x1, cd.y1);
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(cd.x0, cd.y0);
    ctx.lineTo(cd.x1, cd.y1);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(cd.x0, cd.y0, 4, 0, Math.PI * 2);
    ctx.arc(cd.x1, cd.y1, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawPassiveCageImpl(editor, ctx, camera, mesh, base, W, H, isSelected, isMulti = false) {
  const pts = projectBaseVertsImpl(editor, camera, mesh, base, W, H);
  const edges = base.getEdges();

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = isMulti
    ? 'rgba(250, 204, 21, 0.96)'
    : isSelected
    ? 'rgba(251, 191, 36, 0.9)'
    : 'rgba(245, 158, 11, 0.45)';
  ctx.lineWidth = isMulti ? 1.85 : isSelected ? 1.55 : 1.1;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  for (let i = 0; i < edges.length; i++) {
    const pa = pts[edges[i].a];
    const pb = pts[edges[i].b];
    if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
  }
  ctx.stroke();

  if (isSelected) {
    ctx.setLineDash([]);
    ctx.fillStyle = isMulti ? 'rgba(253, 224, 71, 0.98)' : 'rgba(251, 191, 36, 0.92)';
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || p.w <= 0.01) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isMulti ? 2.9 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawActiveEditMeshImpl(editor, ctx, camera, mesh, base, W, H) {
  const pts = projectBaseVertsImpl(editor, camera, mesh, base, W, H);
  const edges = base.getEdges();
  const hov = editor.hoverElement;
  const multi = editor.multiSelectMode;

  const faceFillSel = multi ? 'rgba(250, 204, 21, 0.38)' : 'rgba(249, 115, 22, 0.28)';
  const faceStrokeSel = multi ? '#facc15' : 'rgba(251, 146, 60, 0.92)';
  const dotSel = multi ? '#fde047' : '#fb923c';
  const edgeSel = multi ? '#fde047' : '#fb923c';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let fi = 0; fi < base.faces.length; fi++) {
    const isSel = editor.selectionMode === 'face' && editor.selectedFaces.has(fi);
    const isHov = editor.selectionMode === 'face' && hov && hov.type === 'face' && hov.index === fi;
    if (!isSel && !isHov) continue;

    const f = base.faces[fi];
    let valid = true;
    for (let i = 0; i < f.length; i++) {
      if (!pts[f[i]] || pts[f[i]].w <= 0.01) { valid = false; break; }
    }
    if (!valid) continue;

    ctx.beginPath();
    for (let i = 0; i < f.length; i++) {
      const p = pts[f[i]];
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = isSel ? faceFillSel : 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    if (isSel || isHov) {
      ctx.strokeStyle = isSel ? faceStrokeSel : 'rgba(125, 211, 252, 0.8)';
      ctx.lineWidth = isSel ? 2.0 : 1.3;
      ctx.stroke();
    }

    if (editor.selectionMode === 'face') {
      let cx = 0, cy = 0;
      for (let i = 0; i < f.length; i++) { cx += pts[f[i]].x; cy += pts[f[i]].y; }
      cx /= f.length; cy /= f.length;
      ctx.fillStyle = isSel ? dotSel : '#7dd3fc';
      ctx.beginPath();
      ctx.arc(cx, cy, isSel ? 3.8 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.beginPath();
  ctx.strokeStyle = 'rgba(245, 242, 237, 0.42)';
  ctx.lineWidth = 1.2;
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (editor.selectionMode === 'edge' && (editor.selectedEdges.has(ei) || (hov?.type === 'edge' && hov.index === ei))) {
      continue;
    }
    if (base.getEdgeCrease && base.getEdgeCrease(e.a, e.b) > 0.01) continue;
    const pa = pts[e.a], pb = pts[e.b];
    if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
  }
  ctx.stroke();

  if (base.creases && base.creases.size > 0) {
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      const cr = base.getEdgeCrease(e.a, e.b);
      if (cr <= 0.01) continue;
      if (editor.selectionMode === 'edge' && editor.selectedEdges.has(ei)) continue;
      const pa = pts[e.a], pb = pts[e.b];
      if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
      ctx.beginPath();
      ctx.strokeStyle = `rgba(244, 63, 94, ${0.45 + cr * 0.5})`;
      ctx.lineWidth = 1.5 + cr * 1.4;
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
  }

  if (editor.selectionMode === 'edge') {
    for (let ei = 0; ei < edges.length; ei++) {
      const isSel = editor.selectedEdges.has(ei);
      const isHov = hov && hov.type === 'edge' && hov.index === ei;
      if (!isSel && !isHov) continue;
      const pa = pts[edges[ei].a], pb = pts[edges[ei].b];
      if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
      ctx.beginPath();
      ctx.strokeStyle = isSel ? edgeSel : '#38bdf8';
      ctx.lineWidth = isSel ? 3.2 : 2.2;
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
  }

  const isVertMode = editor.selectionMode === 'vertex';
  for (let vi = 0; vi < pts.length; vi++) {
    const p = pts[vi];
    if (!p || p.w <= 0.01) continue;
    const isSel = isVertMode && editor.selectedVertices.has(vi);
    const isHov = isVertMode && hov && hov.type === 'vertex' && hov.index === vi;
    if (!isVertMode && !isSel && !isHov) {
      ctx.fillStyle = 'rgba(245, 242, 237, 0.45)';
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      continue;
    }

    const r = isSel ? 5.0 : isHov ? 4.4 : 3.2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = isSel ? dotSel : isHov ? '#38bdf8' : '#1c1917';
    ctx.fill();
    ctx.lineWidth = isSel || isHov ? 1.6 : 1.2;
    ctx.strokeStyle = isSel ? '#0f172a' : isHov ? '#e0f2fe' : '#e7e5e4';
    ctx.stroke();
  }

  if (editor.selectionMode === 'face') {
    ctx.fillStyle = 'rgba(245, 242, 237, 0.35)';
    for (let fi = 0; fi < base.faces.length; fi++) {
      if (editor.selectedFaces.has(fi)) continue;
      const f = base.faces[fi];
      let cx = 0, cy = 0, ok = true;
      for (let i = 0; i < f.length; i++) {
        const p = pts[f[i]];
        if (!p || p.w <= 0.01) { ok = false; break; }
        cx += p.x; cy += p.y;
      }
      if (!ok || !f.length) continue;
      ctx.fillRect(cx / f.length - 1.5, cy / f.length - 1.5, 3, 3);
    }
  }

  ctx.restore();
}

export function drawMeshEditorOverlayImpl(editor, canvas, camera, cageMeshes = [], opts = {}) {
  if (!canvas || !camera) return false;
  const { cssW, cssH, dpr } = editor._syncOverlaySize(canvas, opts);
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const showPassiveCages = opts.showPassiveCages !== undefined ? Boolean(opts.showPassiveCages) : editor.enabled;
  if (showPassiveCages && Array.isArray(cageMeshes) && cageMeshes.length) {
    for (let m = 0; m < cageMeshes.length; m++) {
      const mesh = cageMeshes[m];
      if (!mesh || !mesh.visible || (editor.enabled && mesh === editor.mesh)) continue;
      const mod = mesh._subsurf;
      if (!mod || !mod.baseMesh) continue;
      const isSelected = Boolean(opts.selectedSet?.has(mesh));
      if (!mod.alwaysShowCage && !(isSelected && mod.showCage !== false)) continue;
      const isMulti = Boolean(opts.multiSelectSet?.has(mesh) || (isSelected && opts.isMultiSelect));
      drawPassiveCageImpl(editor, ctx, camera, mesh, mod.baseMesh, cssW, cssH, isSelected, isMulti);
    }
  }

  if (editor.enabled && editor.mesh && editor.baseMesh) {
    drawActiveEditMeshImpl(editor, ctx, camera, editor.mesh, editor.baseMesh, cssW, cssH);
    if (editor.boxDrag && (editor.boxDrag.started || editor.boxDrag.armed)) {
      drawBoxSelectRectImpl(editor, ctx, editor.boxDrag);
    }
    if (editor.cutDrag) {
      drawCutPreviewImpl(editor, ctx, camera, editor.mesh, editor.cutDrag, cssW, cssH);
    } else if (!editor.cutTool && !editor.boxDrag?.started && editor.transformMode !== 'select' && editor.getSelectionCount() > 0) {
      const gState = editor._buildProxyGizmoState(camera, cssW, cssH);
      if (gState && gState.frame.vis) {
        const { proxy, frame } = gState;
        const p0 = editor._renderer2d.project(camera, frame.P, cssW, cssH);
        const act = editor.drag ? editor.drag.key : editor.hoverGizmo;
        ctx.save();
        ctx.lineCap = ctx.lineJoin = 'round';
        const shapes = editor._renderer2d.buildShapes(proxy, frame).sort((a, b) => b.z - a.z);
        for (let i = 0; i < shapes.length; i++) {
          const s = shapes[i];
          if (s.f >= 0.02) editor._renderer2d.drawShape(ctx, proxy, s, s.key === act, editor.drag);
        }
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        if (editor.drag && editor.drag.moved) editor._renderer2d.drawDrag(ctx, proxy, editor.drag, p0);
        ctx.restore();
      }
    }
  }

  return true;
}
