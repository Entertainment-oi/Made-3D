export const MIN_VIDEO_SEGMENT_DURATION = 0.12;

let _segCounter = 1;
export function nextVideoSegmentId() {
  return `vseg_${Date.now().toString(36)}_${_segCounter++}`;
}

function roundTime(v) {
  return Math.round((Number(v) || 0) * 1000) / 1000;
}

export function createInitialVideoSegments(duration = 3.0) {
  const dur = Math.max(MIN_VIDEO_SEGMENT_DURATION, roundTime(duration) || 3.0);
  return [
    {
      id: nextVideoSegmentId(),
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: dur,
    },
  ];
}

export function cloneVideoSegments(segments = []) {
  return (Array.isArray(segments) ? segments : []).map((seg) => ({
    id: seg.id || nextVideoSegmentId(),
    timelineStart: Math.max(0, roundTime(seg.timelineStart)),
    sourceStart: Math.max(0, roundTime(seg.sourceStart)),
    sourceEnd: Math.max(roundTime(seg.sourceStart) + MIN_VIDEO_SEGMENT_DURATION, roundTime(seg.sourceEnd)),
  }));
}

export function normalizeVideoSegments(segments = [], sourceDuration = Infinity) {
  const maxSrc = Number.isFinite(sourceDuration) && sourceDuration > 0 ? roundTime(sourceDuration) : Infinity;
  const sorted = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  const out = [];
  let cursor = 0;

  for (const seg of sorted) {
    const timelineStart = Math.max(cursor, roundTime(seg.timelineStart));
    const sourceStart = Math.max(0, Math.min(maxSrc - MIN_VIDEO_SEGMENT_DURATION, roundTime(seg.sourceStart)));
    const rawEnd = Math.min(maxSrc, roundTime(seg.sourceEnd));
    const sourceEnd = Math.max(sourceStart + MIN_VIDEO_SEGMENT_DURATION, rawEnd);
    const len = roundTime(sourceEnd - sourceStart);
    out.push({
      id: seg.id || nextVideoSegmentId(),
      timelineStart,
      sourceStart,
      sourceEnd,
    });
    cursor = roundTime(timelineStart + len);
  }
  return out;
}

export function getSegmentTimelineEnd(seg) {
  if (!seg) return 0;
  return roundTime((Number(seg.timelineStart) || 0) + Math.max(0, (Number(seg.sourceEnd) || 0) - (Number(seg.sourceStart) || 0)));
}

export function getVideoMediaTotalEnd(videoMedia) {
  if (!videoMedia) return 0;
  const segments = Array.isArray(videoMedia.segments) ? videoMedia.segments : [];
  if (!segments.length) return Math.max(0, Number(videoMedia.duration) || 0);
  let maxEnd = 0;
  for (const seg of segments) {
    const end = getSegmentTimelineEnd(seg);
    if (end > maxEnd) maxEnd = end;
  }
  return roundTime(maxEnd);
}

export function evaluateVideoSegmentAt(videoMedia, timelineTime = 0) {
  if (!videoMedia || !Array.isArray(videoMedia.segments) || !videoMedia.segments.length) {
    return { segment: null, sourceTime: 0, visible: false };
  }
  const t = Math.max(0, Number(timelineTime) || 0);
  for (const seg of videoMedia.segments) {
    const start = Number(seg.timelineStart) || 0;
    const dur = Math.max(0, (Number(seg.sourceEnd) || 0) - (Number(seg.sourceStart) || 0));
    const end = start + dur;
    if (t >= start - 1e-4 && t <= end + 1e-4) {
      const localOffset = Math.max(0, Math.min(dur, t - start));
      return {
        segment: seg,
        sourceTime: roundTime((Number(seg.sourceStart) || 0) + localOffset),
        visible: true,
      };
    }
  }
  return { segment: null, sourceTime: 0, visible: false };
}

export function trimVideoSegmentStart(segments = [], id, nextTimelineStart) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) return list;

  const seg = list[idx];
  const prevEnd = idx > 0 ? getSegmentTimelineEnd(list[idx - 1]) : 0;
  const curEnd = getSegmentTimelineEnd(seg);
  const minByPrev = Math.max(prevEnd, roundTime(seg.timelineStart - seg.sourceStart));
  const maxByDur = roundTime(curEnd - MIN_VIDEO_SEGMENT_DURATION);
  const clampedStart = Math.max(minByPrev, Math.min(maxByDur, roundTime(nextTimelineStart)));
  const delta = roundTime(clampedStart - seg.timelineStart);

  seg.timelineStart = clampedStart;
  seg.sourceStart = roundTime(Math.max(0, seg.sourceStart + delta));
  return list;
}

export function trimVideoSegmentEnd(segments = [], id, nextTimelineEnd, sourceDuration = Infinity) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) return list;

  const seg = list[idx];
  const maxSrc = Number.isFinite(sourceDuration) && sourceDuration > 0 ? roundTime(sourceDuration) : Infinity;
  const nextStart = idx + 1 < list.length ? list[idx + 1].timelineStart : Infinity;
  const maxDurBySrc = roundTime(maxSrc - seg.sourceStart);
  const maxEnd = Math.min(nextStart, roundTime(seg.timelineStart + maxDurBySrc));
  const minEnd = roundTime(seg.timelineStart + MIN_VIDEO_SEGMENT_DURATION);
  const clampedEnd = Math.max(minEnd, Math.min(maxEnd, roundTime(nextTimelineEnd)));

  seg.sourceEnd = roundTime(seg.sourceStart + (clampedEnd - seg.timelineStart));
  return list;
}

export function moveVideoSegment(segments = [], id, nextTimelineStart) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) return list;

  const seg = list[idx];
  const len = roundTime(seg.sourceEnd - seg.sourceStart);
  const minStart = idx > 0 ? getSegmentTimelineEnd(list[idx - 1]) : 0;
  const maxStart = idx + 1 < list.length ? roundTime(list[idx + 1].timelineStart - len) : Infinity;
  seg.timelineStart = Math.max(minStart, Math.min(maxStart, roundTime(nextTimelineStart)));
  return list;
}

export function splitVideoSegmentAt(segments = [], splitTime, preferredId = null) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  const t = roundTime(splitTime);

  const matches = (seg) => {
    const start = seg.timelineStart;
    const end = getSegmentTimelineEnd(seg);
    return t >= start + MIN_VIDEO_SEGMENT_DURATION && t <= end - MIN_VIDEO_SEGMENT_DURATION;
  };

  let idx = preferredId ? list.findIndex((s) => s.id === preferredId && matches(s)) : -1;
  if (idx < 0) idx = list.findIndex(matches);
  if (idx < 0) return null;

  const seg = list[idx];
  const cutOffset = roundTime(t - seg.timelineStart);
  const splitSourceTime = roundTime(seg.sourceStart + cutOffset);
  const rightSeg = {
    id: nextVideoSegmentId(),
    timelineStart: t,
    sourceStart: splitSourceTime,
    sourceEnd: seg.sourceEnd,
  };
  seg.sourceEnd = splitSourceTime;
  list.splice(idx + 1, 0, rightSeg);
  return { segments: list, leftId: seg.id, rightId: rightSeg.id };
}

export function rippleCloseVideoGaps(segments = []) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  let cursor = 0;
  for (const seg of list) {
    const len = roundTime(seg.sourceEnd - seg.sourceStart);
    seg.timelineStart = cursor;
    cursor = roundTime(cursor + len);
  }
  return list;
}

export function deleteVideoSegment(segments = [], id, { ripple = false } = {}) {
  const list = cloneVideoSegments(segments).sort((a, b) => a.timelineStart - b.timelineStart);
  if (list.length <= 1) return null;
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return null;
  return ripple ? rippleCloseVideoGaps(next) : next;
}
