import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Mesh,
  PlaneGeometry,
  BasicMaterial,
} from '../made3d.module.js';
import { AnimationTimeline } from '../src/modules/animation.js';
import {
  normalizeChromaConfig,
  applyChromaKeyToImageData,
  parseHexColor,
} from '../editor/media/chromaKey.js';
import {
  createInitialVideoSegments,
  trimVideoSegmentStart,
  trimVideoSegmentEnd,
  moveVideoSegment,
  splitVideoSegmentAt,
  deleteVideoSegment,
  rippleCloseVideoGaps,
  evaluateVideoSegmentAt,
  getVideoMediaTotalEnd,
} from '../editor/media/videoSegments.js';
import {
  createAudioMediaNode,
  computeWaveformPeaks,
  getAudioMediaPeakSlice,
  updateAudioMediaNode,
  findLinkedAudioNode,
} from '../editor/media/audioRuntime.js';
import { MP4Muxer, WebMMuxer } from '../src/render/VideoMuxer.js';

function indexOfAscii(bytes, text, from = 0) {
  const needle = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) needle[i] = text.charCodeAt(i);
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function makeFakeChunk({ bytes, timestamp = 0, duration = 20000, type = 'key' }) {
  const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    byteLength: payload.byteLength,
    timestamp,
    duration,
    type,
    copyTo(dst) {
      new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(payload);
    },
  };
}

test('ChromaKey elimina fondo verde, blanco, negro o personalizado y aplica barra de opacidad', () => {
  const cfg = normalizeChromaConfig({ preset: 'green', tolerance: 0.3, softness: 0.1 });
  assert.equal(cfg.preset, 'green');
  assert.equal(cfg.color, '#00b140');

  // 3 píxeles: verde chroma (#00b140), rojo sólido (#dc5046), y transparente original
  const src = new Uint8ClampedArray([
    0, 177, 64, 255,
    220, 80, 70, 255,
    10, 20, 30, 0,
  ]);
  const dst = new Uint8ClampedArray(src.length);

  applyChromaKeyToImageData({ data: src }, { data: dst }, {
    preset: 'green',
    tolerance: 0.26,
    softness: 0.1,
    opacity: 0.6,
  });

  assert.equal(dst[3], 0, 'el píxel verde chroma debe volverse totalmente transparente');
  assert.equal(dst[7], Math.round(255 * 0.6), 'el píxel rojo debe escalarse según la barra de opacidad');
  assert.equal(dst[11], 0, 'un píxel originalmente transparente permanece en alfa 0');

  // Modo sin chroma ('none') solo ajusta la opacidad global
  const dstOpacityOnly = new Uint8ClampedArray(src.length);
  applyChromaKeyToImageData({ data: src }, { data: dstOpacityOnly }, {
    preset: 'none',
    opacity: 0.4,
  });
  assert.equal(dstOpacityOnly[3], Math.round(255 * 0.4));
  assert.equal(dstOpacityOnly[7], Math.round(255 * 0.4));

  // Fondo blanco y color personalizado (#ff00ff)
  const whiteSrc = new Uint8ClampedArray([255, 255, 255, 255, 20, 40, 200, 255]);
  const whiteDst = new Uint8ClampedArray(whiteSrc.length);
  applyChromaKeyToImageData({ data: whiteSrc }, { data: whiteDst }, {
    preset: 'white',
    tolerance: 0.15,
    softness: 0.05,
    opacity: 1,
  });
  assert.equal(whiteDst[3], 0);
  assert.equal(whiteDst[7], 255);

  const customHex = parseHexColor('#abc');
  assert.deepEqual(customHex, { r: 0xaa, g: 0xbb, b: 0xcc });
});

test('VideoSegments permite recortar inicio/fin, dividir, borrar parte intermedia y juntar tramos', () => {
  const initial = createInitialVideoSegments(6.0);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].timelineStart, 0);
  assert.equal(initial[0].sourceStart, 0);
  assert.equal(initial[0].sourceEnd, 6.0);

  // Recortar inicio a 1.0s y fin a 5.0s
  let segs = trimVideoSegmentStart(initial, initial[0].id, 1.0);
  assert.equal(segs[0].timelineStart, 1.0);
  assert.equal(segs[0].sourceStart, 1.0);
  segs = trimVideoSegmentEnd(segs, segs[0].id, 5.0, 6.0);
  assert.equal(segs[0].sourceEnd, 5.0);

  // Dividir en t = 2.0s y luego t = 3.5s -> 3 segmentos: [1..2], [2..3.5], [3.5..5]
  const split1 = splitVideoSegmentAt(segs, 2.0, segs[0].id);
  assert.ok(split1);
  segs = split1.segments;
  assert.equal(segs.length, 2);

  const split2 = splitVideoSegmentAt(segs, 3.5, split1.rightId);
  assert.ok(split2);
  segs = split2.segments;
  assert.equal(segs.length, 3);
  const middleId = split2.leftId;

  // Cortar el tramo de enmedio dejando hueco transparente en [2.0 .. 3.5]
  segs = deleteVideoSegment(segs, middleId, { ripple: false });
  assert.equal(segs.length, 2);

  const inFirst = evaluateVideoSegmentAt({ segments: segs }, 1.5);
  assert.equal(inFirst.visible, true);
  assert.equal(inFirst.sourceTime, 1.5);

  const inGap = evaluateVideoSegmentAt({ segments: segs }, 2.75);
  assert.equal(inGap.visible, false);

  const inSecond = evaluateVideoSegmentAt({ segments: segs }, 4.0);
  assert.equal(inSecond.visible, true);
  assert.equal(inSecond.sourceTime, 4.0);

  // Mover el segundo segmento dentro del hueco (a timelineStart = 2.5s)
  segs = moveVideoSegment(segs, segs[1].id, 2.5);
  assert.equal(segs[1].timelineStart, 2.5);
  assert.equal(getVideoMediaTotalEnd({ segments: segs }), 4.0);

  // Juntar tramos (ripple) cierra todos los huecos empezando en 0s
  segs = rippleCloseVideoGaps(segs);
  assert.equal(segs[0].timelineStart, 0);
  assert.equal(segs[1].timelineStart, 1.0);
  assert.equal(getVideoMediaTotalEnd({ segments: segs }), 2.5);
});

test('AnimationTimeline sincroniza su duración al video y permite reproducir y poner keyframes normales', () => {
  const tl = new AnimationTimeline({ defaultDuration: 3.0 });
  const mat = new BasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
  const videoPlane = new Mesh(new PlaneGeometry(2, 1.125), mat);
  videoPlane.name = 'ClipPromo';
  videoPlane.userData.videoMedia = {
    kind: 'video',
    name: 'promo.mp4',
    duration: 7.5,
    segments: createInitialVideoSegments(7.5),
  };

  // Al seleccionar el video, la línea de tiempo se ajusta hasta donde termina el video
  tl.syncForSelection(videoPlane);
  assert.equal(tl.getActiveDuration(), 7.5);
  assert.equal(tl.getPlaybackDuration([videoPlane]), 7.5);
  assert.equal(tl.hasAnyKeyframes([videoPlane]), true);

  // Se puede reproducir incluso sin keyframes manuales todavía
  const playRes = tl.setPlaying(true, [videoPlane]);
  assert.equal(playRes.playing, true);
  assert.equal(playRes.empty, false);
  const stepped = tl.step(1.25, [videoPlane]);
  assert.equal(stepped.currentTime, 1.25);

  // Se pueden poner keyframes normales (posición y opacidad) coexistiendo con el video
  tl.setPlaying(false, [videoPlane]);
  videoPlane.position.set(3, 1, -2);
  mat.setOpacity(0.35);
  const kfRes = tl.insertKeyframe(videoPlane, 2.0, {
    properties: ['position', 'material.opacity'],
  });
  assert.equal(kfRes.ok, true);
  assert.equal(kfRes.clip.duration, 7.5);

  videoPlane.position.set(0, 0, 0);
  mat.setOpacity(1.0);
  tl.setCurrentTime(2.0, [videoPlane]);
  assert.ok(Math.abs(videoPlane.position.x - 3) < 1e-4);
  assert.ok(Math.abs(videoPlane.material.opacity - 0.35) < 1e-4);
});

test('AudioRuntime calcula picos, enlaza audio con video, edita tramos y anima audio.volume', () => {
  // Simular un AudioBuffer de 4 segundos con la segunda mitad más fuerte que la primera
  const sampleRate = 1000;
  const length = 4000;
  const ch0 = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    ch0[i] = i < 2000 ? 0.25 : 0.9;
  }
  const fakeAudioBuf = {
    duration: 4.0,
    sampleRate,
    numberOfChannels: 1,
    length,
    getChannelData: () => ch0,
  };

  const peaks = computeWaveformPeaks(fakeAudioBuf, 32);
  assert.equal(peaks.length, 32);
  assert.ok(peaks[4] >= 0.24 && peaks[4] <= 0.26);
  assert.ok(peaks[24] >= 0.88 && peaks[24] <= 0.92);

  const audioNode = createAudioMediaNode({
    audioBuffer: fakeAudioBuf,
    name: 'Escena (Audio)',
    duration: 4.0,
    peaks,
    linkedVideoName: 'escena.mp4',
  });
  assert.equal(audioNode.isAudio, true);
  assert.equal(audioNode.pickable, false);
  assert.equal(audioNode.exportable, false);

  const firstHalfSlice = getAudioMediaPeakSlice(audioNode.userData.audioMedia, 0, 1.8, 8);
  const secondHalfSlice = getAudioMediaPeakSlice(audioNode.userData.audioMedia, 2.2, 4.0, 8);
  assert.ok(secondHalfSlice[4] > firstHalfSlice[4]);

  // Enlace automático entre video y audio compañero
  const videoMat = new BasicMaterial({ color: 0xffffff });
  const videoMesh = new Mesh(new PlaneGeometry(2, 1.125), videoMat);
  videoMesh.name = 'Escena';
  videoMesh.userData.videoMedia = {
    kind: 'video',
    name: 'escena.mp4',
    duration: 4.0,
    segments: createInitialVideoSegments(4.0),
  };
  assert.equal(findLinkedAudioNode(videoMesh, [videoMesh, audioNode]), audioNode);

  // Dividir y borrar tramo del medio también funciona idénticamente en audioMedia.segments
  const split = splitVideoSegmentAt(audioNode.userData.audioMedia.segments, 2.0);
  assert.ok(split);
  const split2 = splitVideoSegmentAt(split.segments, 3.0, split.rightId);
  assert.ok(split2);
  const cut = deleteVideoSegment(split2.segments, split2.leftId, { ripple: false });
  updateAudioMediaNode(audioNode, { segments: cut, volume: 1.5, muted: false });
  assert.equal(audioNode.userData.audioMedia.segments.length, 2);
  assert.equal(evaluateVideoSegmentAt(audioNode.userData.audioMedia, 2.5).visible, false);

  // Keyframing de audio.volume en AnimationTimeline
  const tl = new AnimationTimeline({ defaultDuration: 3.0 });
  tl.syncForSelection(audioNode);
  assert.equal(tl.getActiveDuration(), 4.0);

  audioNode.userData.audioMedia.volume = 1.0;
  const k1 = tl.insertKeyframe(audioNode, 0, { properties: ['audio.volume'] });
  assert.equal(k1.ok, true);

  audioNode.userData.audioMedia.volume = 0.2;
  const k2 = tl.insertKeyframe(audioNode, 2.0, { properties: ['audio.volume'] });
  assert.equal(k2.ok, true);

  tl.setCurrentTime(1.0, [audioNode]);
  assert.ok(Math.abs(audioNode.userData.audioMedia.volume - 0.6) < 1e-3);
});

test('MP4Muxer y WebMMuxer generan contenedores válidos con pista de video y pista de audio', () => {
  // MP4 dual-track (H.264 + AAC)
  const mp4 = new MP4Muxer({
    width: 640,
    height: 360,
    fps: 30,
    audioSampleRate: 48000,
    audioChannels: 2,
  });
  mp4.setAudioConfig({
    sampleRate: 48000,
    channels: 2,
    description: new Uint8Array([0x11, 0x90]),
  });
  mp4.addVideoChunk(
    makeFakeChunk({ bytes: [0x00, 0x00, 0x00, 0x02, 0x65, 0x88], timestamp: 0, duration: 33333, type: 'key' }),
    { decoderConfig: { description: new Uint8Array([1, 0x42, 0xc0, 0x1e, 0xff, 0xe1, 0, 1, 0x67, 1, 0, 1, 0x68]) } }
  );
  mp4.addVideoChunk(
    makeFakeChunk({ bytes: [0x00, 0x00, 0x00, 0x02, 0x41, 0x9a], timestamp: 33333, duration: 33333, type: 'delta' })
  );
  mp4.addAudioChunk(
    makeFakeChunk({ bytes: [0x21, 0x10, 0x04, 0x60], timestamp: 0, duration: 21333, type: 'key' })
  );
  mp4.addAudioChunk(
    makeFakeChunk({ bytes: [0x21, 0x10, 0x05, 0x61], timestamp: 21333, duration: 21333, type: 'key' })
  );

  const mp4Bytes = mp4.finalize();
  assert.ok(mp4Bytes.byteLength > 200);
  assert.ok(indexOfAscii(mp4Bytes, 'ftyp') === 4);
  assert.ok(indexOfAscii(mp4Bytes, 'avc1') > 0, 'MP4 debe incluir entrada de pista de video avc1');
  assert.ok(indexOfAscii(mp4Bytes, 'soun') > 0, 'MP4 debe incluir handler de audio soun');
  assert.ok(indexOfAscii(mp4Bytes, 'smhd') > 0, 'MP4 debe incluir box smhd');
  assert.ok(indexOfAscii(mp4Bytes, 'mp4a') > 0, 'MP4 debe incluir entrada de pista AAC mp4a');
  assert.ok(indexOfAscii(mp4Bytes, 'esds') > 0, 'MP4 debe incluir descriptor esds para AAC');

  // Verificar nextTrackId === 3 en mvhd (offset 96 dentro de payload mvhd)
  const mvhdIdx = indexOfAscii(mp4Bytes, 'mvhd');
  assert.ok(mvhdIdx >= 4);
  const mvhdView = new DataView(mp4Bytes.buffer, mp4Bytes.byteOffset + mvhdIdx + 4);
  const nextTrackId = mvhdView.getUint32(96, false);
  assert.equal(nextTrackId, 3);

  // WebM dual-track (VP8 + Opus)
  const webm = new WebMMuxer({
    width: 640,
    height: 360,
    fps: 30,
    codec: 'V_VP8',
    audioSampleRate: 48000,
    audioChannels: 2,
  });
  webm.addVideoChunk(
    makeFakeChunk({ bytes: [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a], timestamp: 0, duration: 33333, type: 'key' })
  );
  webm.addAudioChunk(
    makeFakeChunk({ bytes: [0xf8, 0xff, 0xfe, 0x12], timestamp: 0, duration: 20000, type: 'key' })
  );
  webm.addVideoChunk(
    makeFakeChunk({ bytes: [0x31, 0x00, 0x00], timestamp: 33333, duration: 33333, type: 'delta' })
  );

  const webmBytes = webm.finalize();
  assert.ok(webmBytes.byteLength > 100);
  assert.equal(webmBytes[0], 0x1a);
  assert.equal(webmBytes[1], 0x45);
  assert.equal(webmBytes[2], 0xdf);
  assert.equal(webmBytes[3], 0xa3);
  assert.ok(indexOfAscii(webmBytes, 'webm') > 0);
  assert.ok(indexOfAscii(webmBytes, 'V_VP8') > 0);
  assert.ok(indexOfAscii(webmBytes, 'A_OPUS') > 0);
  assert.ok(indexOfAscii(webmBytes, 'OpusHead') > 0);
});

