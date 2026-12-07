const MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4;codecs=h264',
  'video/mp4',
];

const WEBM_VP9_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

const WEBM_VP8_CANDIDATES = [
  'video/webm;codecs=vp8',
  'video/webm',
];

const WEBM_FAST_CANDIDATES = [
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
];

// En tiempo real, H.264 (acelerado por hardware en casi todos los navegadores) y VP8
// evitan los cuellos de botella de CPU de VP9 al codificar 1080p/4K en vivo.
const DESKTOP_AUTO_CANDIDATES = [
  ...MP4_MIME_CANDIDATES,
  ...WEBM_FAST_CANDIDATES,
];

const MOBILE_AUTO_CANDIDATES = [
  ...MP4_MIME_CANDIDATES,
  ...WEBM_FAST_CANDIDATES,
];

export function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
}

export function pickVideoMimeType(preferred = 'auto') {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', extension: 'webm' };
  }
  const canCheck = typeof MediaRecorder.isTypeSupported === 'function';
  let candidates = isMobileBrowser() ? MOBILE_AUTO_CANDIDATES : DESKTOP_AUTO_CANDIDATES;

  if (preferred === 'mp4' || preferred === 'video/mp4') {
    candidates = [...MP4_MIME_CANDIDATES, ...WEBM_FAST_CANDIDATES];
  } else if (preferred === 'webm' || preferred === 'video/webm') {
    candidates = WEBM_FAST_CANDIDATES;
  } else if (preferred === 'webm-vp9' || preferred === 'video/webm;codecs=vp9') {
    candidates = WEBM_VP9_CANDIDATES;
  } else if (preferred === 'webm-vp8' || preferred === 'video/webm;codecs=vp8') {
    candidates = WEBM_VP8_CANDIDATES;
  } else if (preferred && preferred !== 'auto') {
    candidates = [preferred, ...DESKTOP_AUTO_CANDIDATES];
  }

  for (const mime of candidates) {
    if (!canCheck || MediaRecorder.isTypeSupported(mime)) {
      return {
        mimeType: mime,
        extension: mime.includes('mp4') ? 'mp4' : 'webm',
      };
    }
  }
  return { mimeType: '', extension: 'webm' };
}

export async function pickAudioWebCodecsConfig(
  mux = 'mp4',
  sampleRate = 48000,
  channels = 2,
  bitrate = 128_000
) {
  if (
    typeof AudioEncoder !== 'function' ||
    typeof AudioData !== 'function' ||
    typeof AudioEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }

  const ch = Math.max(1, Math.min(2, Math.round(channels) || 2));
  const sr = Math.max(8000, Math.round(sampleRate) || 48000);
  const candidates =
    mux === 'mp4'
      ? [
          { codec: 'mp4a.40.2', mux: 'mp4', sampleRate: sr, numberOfChannels: ch, bitrate },
          { codec: 'mp4a.40.2', mux: 'mp4', sampleRate: 48000, numberOfChannels: ch, bitrate: 96_000 },
          { codec: 'mp4a.40.2', mux: 'mp4', sampleRate: 44100, numberOfChannels: ch, bitrate: 96_000 },
        ]
      : [
          { codec: 'opus', mux: 'webm', sampleRate: 48000, numberOfChannels: ch, bitrate },
          { codec: 'opus', mux: 'webm', sampleRate: 48000, numberOfChannels: 2, bitrate: 96_000 },
        ];

  for (const cfg of candidates) {
    try {
      const res = await AudioEncoder.isConfigSupported(cfg);
      if (res && res.supported) {
        return {
          mux: cfg.mux,
          config: res.config || cfg,
        };
      }
    } catch (_) {
      // continuar con siguiente variante
    }
  }
  return null;
}

export async function pickWebCodecsConfig(
  width,
  height,
  fps,
  bitrate,
  preferred = 'auto',
  mode = 'realtime',
  opts = {}
) {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  // Calcular nivel H.264 y VP9 mínimo para la resolución/FPS objetivo
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const mbps = mbs * fps;
  let avcLvl = '28'; // Level 4.0 (1080p30)
  if (mbs <= 3600 && mbps <= 108000) avcLvl = '1f'; // Level 3.1 (720p30)
  else if (mbs <= 8192 && mbps <= 245760) avcLvl = '28'; // Level 4.0 (1080p30)
  else if (mbs <= 8704 && mbps <= 522240) avcLvl = '2a'; // Level 4.2 (1080p60)
  else if (mbs <= 36864 && mbps <= 983040) avcLvl = '33'; // Level 5.1 (4K30)
  else avcLvl = '34'; // Level 5.2 (4K60)

  let vp9Lvl = '40';
  if (mbs <= 3600 && mbps <= 108000) vp9Lvl = '31';
  else if (mbs <= 8192 && mbps <= 245760) vp9Lvl = '40';
  else if (mbs <= 8704 && mbps <= 522240) vp9Lvl = '41';
  else if (mbs <= 36864 && mbps <= 983040) vp9Lvl = '50';
  else vp9Lvl = '51';

  const avcLevels = avcLvl === '2a' ? ['2a', '32'] : [avcLvl];
  const avcSet = (hw, avcFormat = 'avc') => {
    const out = [];
    for (const lvl of avcLevels) {
      for (const prof of ['42e0', '6400', '4d40', '4d00', '4200']) {
        out.push({
          codec: `avc1.${prof}${lvl}`,
          ext: 'mp4',
          mime: 'video/mp4;codecs=avc1',
          mux: 'mp4',
          muxCodec: 'avc1',
          avc: { format: avcFormat },
          hw,
        });
      }
    }
    return out;
  };
  const vp8Set = (hw) => [
    { codec: 'vp8', ext: 'webm', mime: 'video/webm;codecs=vp8', mux: 'webm', muxCodec: 'V_VP8', hw },
  ];
  const vp9Set = (hw) => [
    { codec: `vp09.00.${vp9Lvl}.08`, ext: 'webm', mime: 'video/webm;codecs=vp9', mux: 'webm', muxCodec: 'V_VP9', hw },
  ];

  const mobile = isMobileBrowser();
  let preferWebMForAudio = false;
  if (opts?.hasAudio && (!preferred || preferred === 'auto')) {
    const mp4Aud = await pickAudioWebCodecsConfig('mp4');
    if (!mp4Aud) {
      const webmAud = await pickAudioWebCodecsConfig('webm');
      if (webmAud) preferWebMForAudio = true;
    }
  }

  let list;
  if (preferred === 'mp4' || preferred === 'video/mp4') {
    list = [
      ...avcSet('prefer-hardware', 'avc'),
      ...avcSet('no-preference', 'avc'),
      ...avcSet('prefer-hardware', 'annexb'),
      ...vp9Set('prefer-hardware'),
      ...vp8Set(mobile ? 'no-preference' : 'prefer-hardware'),
      ...vp8Set(mobile ? 'prefer-hardware' : 'no-preference'),
    ];
  } else if (preferred === 'webm' || preferred === 'video/webm' || preferWebMForAudio) {
    list = mobile
      ? [...vp9Set('prefer-hardware'), ...vp9Set('no-preference'), ...vp8Set('no-preference'), ...vp8Set('prefer-hardware'), ...avcSet('prefer-hardware', 'avc')]
      : [...vp8Set('prefer-hardware'), ...vp8Set('no-preference'), ...vp9Set('prefer-hardware'), ...vp9Set('no-preference'), ...avcSet('prefer-hardware', 'avc')];
  } else if (preferred === 'webm-vp9' || preferred === 'video/webm;codecs=vp9') {
    list = [...vp9Set('prefer-hardware'), ...vp9Set('no-preference'), ...vp8Set('no-preference')];
  } else if (preferred === 'webm-vp8' || preferred === 'video/webm;codecs=vp8') {
    list = mobile
      ? [...vp8Set('no-preference'), ...vp8Set('prefer-hardware')]
      : [...vp8Set('prefer-hardware'), ...vp8Set('no-preference')];
  } else {
    list = [
      ...avcSet('prefer-hardware', 'avc'),
      ...avcSet('no-preference', 'avc'),
      ...avcSet('prefer-hardware', 'annexb'),
      ...vp9Set('prefer-hardware'),
      ...(mobile
        ? [...vp9Set('no-preference'), ...vp8Set('no-preference'), ...vp8Set('prefer-hardware')]
        : [...vp8Set('prefer-hardware'), ...vp8Set('no-preference'), ...vp9Set('no-preference')]),
    ];
  }

  const canCheckDec = typeof VideoDecoder === 'function' && typeof VideoDecoder.isConfigSupported === 'function';
  let fallbackChoice = null;
  let encOnlyFallback = null;

  for (const cand of list) {
    const base = {
      codec: cand.codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: cand.hw,
    };
    if (cand.avc) base.avc = cand.avc;

    const rtOnly = {
      ...base,
      latencyMode: 'realtime',
    };

    const full = {
      ...base,
      bitrateMode: 'variable',
      latencyMode: 'realtime',
    };

    for (const cfg of [full, rtOnly, base]) {
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res && res.supported) {
          const choice = {
            config: res.config || cfg,
            extension: cand.ext,
            mimeType: cand.mime,
            mux: cand.mux,
            muxCodec: cand.muxCodec,
            hardwarePreferred: cand.hw === 'prefer-hardware',
          };
          if (canCheckDec && cand.mux === 'webm') {
            if (!encOnlyFallback) encOnlyFallback = choice;
            try {
              const decHw = await VideoDecoder.isConfigSupported({
                codec: choice.config.codec || cand.codec,
                codedWidth: width,
                codedHeight: height,
                hardwareAcceleration: 'prefer-hardware',
              });
              if (decHw && decHw.supported) return choice;
              if (!fallbackChoice) {
                const decAny = await VideoDecoder.isConfigSupported({
                  codec: choice.config.codec || cand.codec,
                  codedWidth: width,
                  codedHeight: height,
                });
                if (decAny && decAny.supported) fallbackChoice = choice;
              }
              break;
            } catch (_) {
              return choice;
            }
          }
          return choice;
        }
      } catch (_) {
        // continuar con siguiente variante
      }
    }
  }
  return fallbackChoice || encOnlyFallback;
}

export function getSupportedVideoFormats() {
  const hasMR = typeof MediaRecorder !== 'undefined';
  const hasWC = typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';
  const supported = (hasMR || hasWC) && typeof HTMLCanvasElement !== 'undefined';
  if (!supported) {
    return { supported: false, formats: [], defaultMimeType: '', defaultExtension: 'webm' };
  }
  const canCheck = hasMR && typeof MediaRecorder.isTypeSupported === 'function';
  const all = [...MP4_MIME_CANDIDATES, ...WEBM_VP9_CANDIDATES];
  const unique = [...new Set(all)];
  const formats = hasMR ? unique.filter((m) => !canCheck || MediaRecorder.isTypeSupported(m)) : [];
  const def = pickVideoMimeType('auto');
  return {
    supported: true,
    webcodecs: hasWC,
    formats,
    defaultMimeType: def.mimeType,
    defaultExtension: def.extension,
  };
}
