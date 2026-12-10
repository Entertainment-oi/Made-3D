import {
  clampAudioVolume,
  collectSceneAudioNodes,
  getAudioRuntime,
  restoreAudioMediaRuntime,
} from './audioRuntime.js';
import { getSegmentTimelineEnd } from './videoSegments.js';
import { pickAudioWebCodecsConfig } from '../../src/render/video/mimeConfig.js';

function findNodeTrack(timeline, node, property) {
  if (!timeline || !node || typeof timeline.getAllClips !== 'function') return null;
  const clips = timeline.getAllClips();
  for (const clip of clips) {
    if (!clip || !Array.isArray(clip.tracks)) continue;
    for (const tr of clip.tracks) {
      if (!tr) continue;
      if (tr.target === node && (tr.property === property || tr.name?.endsWith(`.${property}`))) {
        return tr;
      }
    }
  }
  return null;
}

function evalScalarTrack(track, t, fallback = 1) {
  if (!track || !track.times?.length) return fallback;
  try {
    const tmp = [fallback];
    const out = track.evaluate(t, tmp);
    const val = Number(Array.isArray(out) ? out[0] : out);
    return Number.isFinite(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

export async function renderSceneAudioMixBuffer(
  rootOrRoots,
  {
    duration = 1,
    speed = 1,
    timeline = null,
    sampleRate = 48000,
    startTimelineTime = 0,
  } = {}
) {
  const totalSec = Math.max(0.05, Number(duration) || 0.05);
  const spd = Math.max(0.1, Number(speed) || 1);
  const audioNodes = collectSceneAudioNodes(rootOrRoots);
  if (!audioNodes.length) return null;

  await Promise.all(audioNodes.map((node) => restoreAudioMediaRuntime(node, rootOrRoots)));

  const playableNodes = audioNodes.filter((node) => {
    const rt = getAudioRuntime(node);
    const am = node.userData?.audioMedia;
    if (!rt?.audioBuffer || !am || am.muted) return false;
    if (!Array.isArray(am.segments) || !am.segments.length) return false;
    const volTrack = findNodeTrack(timeline, node, 'audio.volume');
    const visTrack = findNodeTrack(timeline, node, 'visible');
    if (node.visible === false && !visTrack) return false;
    if ((Number(am.volume ?? 1) <= 0.0005) && !volTrack) return false;
    return true;
  });

  if (!playableNodes.length) return null;

  const OfflineCtor =
    (typeof globalThis !== 'undefined' &&
      (globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext)) ||
    null;
  if (!OfflineCtor) return null;

  const sr = Math.max(8000, Math.min(96000, Math.round(sampleRate || 48000)));
  const totalFrames = Math.max(1, Math.ceil(totalSec * sr));
  const offline = new OfflineCtor(2, totalFrames, sr);

  let scheduledAny = false;

  for (const node of playableNodes) {
    const am = node.userData.audioMedia;
    const rt = getAudioRuntime(node);
    const buf = rt.audioBuffer;
    const bufDur = Math.max(0.02, Number(buf.duration) || am.duration || 0.2);

    const volTrack = findNodeTrack(timeline, node, 'audio.volume');
    const visTrack = findNodeTrack(timeline, node, 'visible');
    const baseVol = clampAudioVolume(am.volume ?? 1);
    const baseVis = node.visible !== false;

    for (const seg of am.segments) {
      const segTlStart = Math.max(0, Number(seg.timelineStart) || 0);
      const segTlEnd = getSegmentTimelineEnd(seg);
      if (segTlEnd <= segTlStart) continue;

      const rawVStart = (segTlStart - startTimelineTime) / spd;
      const rawVEnd = (segTlEnd - startTimelineTime) / spd;
      const clipVStart = Math.max(0, rawVStart);
      const clipVEnd = Math.min(totalSec, rawVEnd);
      if (clipVEnd <= clipVStart + 0.002) continue;

      const trimLeadingTl = Math.max(0, (clipVStart - rawVStart) * spd);
      const sourceOffset = Math.max(0, Math.min(bufDur - 0.005, (Number(seg.sourceStart) || 0) + trimLeadingTl));
      const maxSourceAvail = Math.max(0, Math.min(bufDur, Number(seg.sourceEnd) || bufDur) - sourceOffset);
      const requestedSourceDur = Math.min(maxSourceAvail, (clipVEnd - clipVStart) * spd);
      if (requestedSourceDur <= 0.002) continue;

      const src = offline.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = spd;

      const gain = offline.createGain();
      if (volTrack || visTrack) {
        const stepSec = 1 / 30;
        const firstTl = startTimelineTime + clipVStart * spd;
        const firstVol = volTrack ? clampAudioVolume(evalScalarTrack(volTrack, firstTl, baseVol)) : baseVol;
        const firstVis = visTrack ? evalScalarTrack(visTrack, firstTl, baseVis ? 1 : 0) >= 0.5 : baseVis;
        gain.gain.setValueAtTime(firstVis ? firstVol : 0, clipVStart);

        for (let vt = clipVStart + stepSec; vt <= clipVEnd + 0.0005; vt += stepSec) {
          const clampedVt = Math.min(clipVEnd, vt);
          const tlT = startTimelineTime + clampedVt * spd;
          const v = volTrack ? clampAudioVolume(evalScalarTrack(volTrack, tlT, baseVol)) : baseVol;
          const vis = visTrack ? evalScalarTrack(visTrack, tlT, baseVis ? 1 : 0) >= 0.5 : baseVis;
          gain.gain.linearRampToValueAtTime(vis ? v : 0, clampedVt);
        }
      } else {
        gain.gain.setValueAtTime(baseVis ? baseVol : 0, clipVStart);
      }

      src.connect(gain);
      gain.connect(offline.destination);
      src.start(clipVStart, sourceOffset, requestedSourceDur);
      scheduledAny = true;
    }
  }

  if (!scheduledAny) return null;
  return await offline.startRendering();
}

export async function encodeAudioBufferToWebCodecs(
  audioBuffer,
  muxer,
  {
    muxKind = 'mp4',
    bitrate = 128_000,
    targetDuration = null,
  } = {}
) {
  if (!audioBuffer || !muxer || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return false;
  }

  const sampleRate = Math.max(8000, Math.round(audioBuffer.sampleRate || 48000));
  const channels = Math.max(1, Math.min(2, audioBuffer.numberOfChannels || 2));

  const picked = await pickAudioWebCodecsConfig(muxKind, sampleRate, channels, bitrate);
  if (!picked) return false;

  const targetSr = picked.config.sampleRate || sampleRate;
  const targetCh = picked.config.numberOfChannels || channels;

  // Resample if encoder forced e.g. 48000 Hz for Opus
  let sourceBuffer = audioBuffer;
  if (sourceBuffer.sampleRate !== targetSr) {
    const OfflineCtor =
      (typeof globalThis !== 'undefined' &&
        (globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext)) ||
      null;
    if (OfflineCtor) {
      const targetLen = Math.max(1, Math.ceil(sourceBuffer.duration * targetSr));
      const off = new OfflineCtor(targetCh, targetLen, targetSr);
      const src = off.createBufferSource();
      src.buffer = sourceBuffer;
      src.connect(off.destination);
      src.start(0);
      sourceBuffer = await off.startRendering();
    }
  }

  const totalAvailFrames = sourceBuffer.length;
  const maxExportFrames =
    targetDuration != null && targetDuration > 0
      ? Math.min(totalAvailFrames, Math.ceil(targetDuration * targetSr))
      : totalAvailFrames;
  if (maxExportFrames <= 0) return false;

  const channelArrays = [];
  for (let c = 0; c < targetCh; c++) {
    const srcIdx = Math.min(c, sourceBuffer.numberOfChannels - 1);
    channelArrays.push(sourceBuffer.getChannelData(srcIdx));
  }

  let encError = null;
  let encodedChunks = 0;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
      encodedChunks++;
    },
    error: (err) => {
      encError = err instanceof Error ? err : new Error(String(err || 'Error en AudioEncoder'));
    },
  });

  encoder.configure(picked.config);
  if (typeof muxer.setAudioConfig === 'function') {
    muxer.setAudioConfig({
      sampleRate: targetSr,
      channels: targetCh,
      codec: picked.config.codec,
    });
  }

  const chunkFrames = picked.mux === 'webm' ? Math.round(targetSr * 0.02) : 1024;
  for (let offset = 0; offset < maxExportFrames; offset += chunkFrames) {
    if (encError) throw encError;
    const count = Math.min(chunkFrames, maxExportFrames - offset);
    const planar = new Float32Array(count * targetCh);
    for (let c = 0; c < targetCh; c++) {
      planar.set(channelArrays[c].subarray(offset, offset + count), c * count);
    }
    const timestampUs = Math.round((offset / targetSr) * 1_000_000);
    const ad = new AudioData({
      format: 'f32-planar',
      sampleRate: targetSr,
      numberOfFrames: count,
      numberOfChannels: targetCh,
      timestamp: timestampUs,
      data: planar,
    });
    encoder.encode(ad);
    ad.close();
  }

  await encoder.flush();
  encoder.close();
  if (encError) throw encError;
  return encodedChunks > 0;
}

export function createRealtimeAudioStreamBundle(
  rootOrRoots,
  {
    getTimelineTime = () => 0,
    getSpeed = () => 1,
    getIsPlaying = () => true,
  } = {}
) {
  if (typeof globalThis === 'undefined') return null;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;

  let ctx = null;
  let dest = null;
  try {
    ctx = new Ctor();
    if (typeof ctx.createMediaStreamDestination !== 'function') {
      ctx.close?.();
      return null;
    }
    dest = ctx.createMediaStreamDestination();
  } catch {
    return null;
  }

  const track = dest.stream.getAudioTracks()[0] || null;
  if (!track) {
    ctx.close?.();
    return null;
  }

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const active = new Map();
  let stopped = false;

  const stopNode = (node) => {
    const entry = active.get(node);
    if (!entry) return;
    try { entry.src.stop(); } catch {}
    try { entry.src.disconnect(); } catch {}
    try { entry.gain.disconnect(); } catch {}
    active.delete(node);
  };

  const sync = () => {
    if (stopped) return;
    const playing = Boolean(getIsPlaying());
    const t = Number(getTimelineTime()) || 0;
    const spd = Math.max(0.1, Number(getSpeed()) || 1);
    const nodes = collectSceneAudioNodes(rootOrRoots);
    const present = new Set(nodes);

    for (const node of Array.from(active.keys())) {
      if (!present.has(node) || !playing) stopNode(node);
    }
    if (!playing) return;

    for (const node of nodes) {
      const am = node.userData?.audioMedia;
      const rt = getAudioRuntime(node);
      if (!rt?.audioBuffer || !am) {
        if ((am?.dataUrl || am?.linkedVideoName) && rt && !rt.pendingLoad) {
          void restoreAudioMediaRuntime(node, rootOrRoots);
        }
        continue;
      }

      // Evaluate segment at current timelineTime
      let matchedSeg = null;
      let sourceTime = 0;
      for (const seg of am.segments || []) {
        const end = getSegmentTimelineEnd(seg);
        if (t >= seg.timelineStart - 1e-4 && t < end - 1e-4) {
          matchedSeg = seg;
          sourceTime = seg.sourceStart + Math.max(0, t - seg.timelineStart);
          break;
        }
      }
      if (!matchedSeg) {
        stopNode(node);
        continue;
      }

      const effGain = node.visible === false || am.muted ? 0 : clampAudioVolume(am.volume);
      const existing = active.get(node);
      if (existing && existing.segId === matchedSeg.id) {
        const expected = existing.startSrc + (ctx.currentTime - existing.startCtx) * existing.speed;
        if (Math.abs(expected - sourceTime) <= 0.25 && Math.abs(existing.speed - spd) <= 0.02) {
          existing.gain.gain.value = effGain;
          continue;
        }
        stopNode(node);
      }

      const bufDur = Math.max(0.02, Number(rt.audioBuffer.duration) || am.duration || 0.2);
      const offset = Math.max(0, Math.min(bufDur - 0.005, sourceTime));
      const remDur = Math.max(0.01, Math.min(bufDur, matchedSeg.sourceEnd) - offset);
      try {
        const src = ctx.createBufferSource();
        src.buffer = rt.audioBuffer;
        src.playbackRate.value = spd;
        const gain = ctx.createGain();
        gain.gain.value = effGain;
        src.connect(gain);
        gain.connect(dest);
        active.set(node, {
          src,
          gain,
          segId: matchedSeg.id,
          startSrc: offset,
          startCtx: ctx.currentTime,
          speed: spd,
        });
        src.start(0, offset, remDur);
      } catch {
        stopNode(node);
      }
    }
  };

  const timer = setInterval(sync, 50);

  return {
    audioTrack: track,
    sync,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      for (const node of Array.from(active.keys())) stopNode(node);
      try { track.stop(); } catch {}
      try { ctx.close(); } catch {}
    },
  };
}
