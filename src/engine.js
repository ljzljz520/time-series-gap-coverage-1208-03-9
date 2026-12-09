// Core interval engine.
// Time is an integer coordinate; all intervals are half-open [start, end).
// Gaps describe periods with NO sampling at all (left empty in the UI).
// Samples are valid observations; a zero reading is still a valid point.
// The engine knows nothing about the DOM so the browser and every Node
// harness exercise exactly the same code path.

const MIN_GAP_SPAN = 1; // zero-length intervals carry no information

function lowerBound(arr, value, from = 0, to = arr.length) {
  let lo = from;
  let hi = to;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Sort start/end arrays together by start, then by end.
function sortGapArrays(starts, ends, count) {
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  const cmp = (a, b) => {
    const d = starts[a] - starts[b];
    return d !== 0 ? d : ends[a] - ends[b];
  };
  const sorted = Array.from(order).sort(cmp);
  const ss = new Float64Array(count);
  const ee = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    ss[i] = starts[sorted[i]];
    ee[i] = ends[sorted[i]];
  }
  return { starts: ss, ends: ee };
}

// Union-merge possibly overlapping / nested / touching intervals.
function mergeIntervals(starts, ends) {
  const n = starts.length;
  if (n === 0) return { starts, ends, count: 0 };
  const outS = new Float64Array(n);
  const outE = new Float64Array(n);
  let curS = starts[0];
  let curE = ends[0];
  let k = 0;
  for (let i = 1; i < n; i++) {
    const s = starts[i];
    const e = ends[i];
    if (s <= curE) {
      if (e > curE) curE = e;
    } else {
      outS[k] = curS;
      outE[k] = curE;
      k++;
      curS = s;
      curE = e;
    }
  }
  outS[k] = curS;
  outE[k] = curE;
  k++;
  return { starts: outS.subarray(0, k), ends: outE.subarray(0, k), count: k };
}

export class IntervalEngine {
  // rawGaps: iterable of [start, end]; samples: { time: Float64/number[], value: number[] }
  constructor(rawGaps, samples = { time: new Float64Array(0), value: new Float64Array(0) }) {
    const starts0 = [];
    const ends0 = [];
    for (const [s, e] of rawGaps) {
      if (e - s >= MIN_GAP_SPAN) {
        starts0.push(s);
        ends0.push(e);
      }
    }
    const sorted = sortGapArrays(
      Float64Array.from(starts0),
      Float64Array.from(ends0),
      starts0.length
    );
    const merged = mergeIntervals(sorted.starts, sorted.ends);

    this.gapStart = merged.starts;
    this.gapEnd = merged.ends;
    this.gapCount = merged.count;
    this.rawGapCount = starts0.length;

    const sampleTime = ArrayBuffer.isView(samples.time) ? samples.time : Float64Array.from(samples.time);
    const sampleValue = ArrayBuffer.isView(samples.value) ? samples.value : Float64Array.from(samples.value);
    if (sampleTime.length !== sampleValue.length) {
      throw new Error('sample time/value length mismatch');
    }
    const idx = Array.from({ length: sampleTime.length }, (_, i) => i).sort(
      (a, b) => sampleTime[a] - sampleTime[b]
    );
    const st = new Float64Array(idx.length);
    const sv = new Float64Array(idx.length);
    for (let i = 0; i < idx.length; i++) {
      st[i] = sampleTime[idx[i]];
      sv[i] = sampleValue[idx[i]];
    }
    this.sampleTime = st;
    this.sampleValue = sv;
  }

  // Build an engine around already-merged typed arrays (benchmark fast path,
  // shared-memory friendly). Same query semantics as the public constructor.
  static fromMerged(gapStart, gapEnd, sampleTime, sampleValue) {
    const engine = Object.create(IntervalEngine.prototype);
    engine.gapStart = gapStart;
    engine.gapEnd = gapEnd;
    engine.gapCount = gapStart.length;
    engine.rawGapCount = gapStart.length;
    engine.sampleTime = sampleTime;
    engine.sampleValue = sampleValue;
    return engine;
  }

  // The single query entry point. Both UI entries (day-overview brush and
  // zoomed-waveform brush) and every benchmark call go through this method,
  // which is why identical windows cannot produce different answers.
  query(windowStart, windowEnd) {
    if (!(windowEnd > windowStart)) {
      throw new Error(`invalid window [${windowStart}, ${windowEnd})`);
    }
    const { gapStart, gapEnd, gapCount } = this;
    const span = windowEnd - windowStart;

    // First gap that is not strictly before the window (gapEnd > windowStart).
    let i = lowerBound(gapEnd, windowStart);
    while (i < gapCount && gapEnd[i] <= windowStart) i++;

    const gaps = [];
    let missing = 0;
    while (i < gapCount && gapStart[i] < windowEnd) {
      const gs = gapStart[i] > windowStart ? gapStart[i] : windowStart;
      const ge = gapEnd[i] < windowEnd ? gapEnd[i] : windowEnd;
      if (ge > gs) {
        gaps.push({ start: gs, end: ge, clippedStart: gapStart[i] <= windowStart, clippedEnd: gapEnd[i] >= windowEnd });
        missing += ge - gs;
      }
      i++;
    }

    // Valid segments are the complement of the clipped gaps inside the window.
    const validSegments = [];
    let cursor = windowStart;
    for (const g of gaps) {
      if (g.start > cursor) validSegments.push({ start: cursor, end: g.start });
      cursor = g.end;
    }
    if (cursor < windowEnd) validSegments.push({ start: cursor, end: windowEnd });

    const validDuration = span - missing;
    const isolatedPoints = validSegments
      .filter((seg) => seg.end - seg.start === 1)
      .map((seg) => seg.start);

    return {
      windowStart,
      windowEnd,
      span,
      validDuration,
      missingDuration: missing,
      coverage: span === 0 ? 0 : validDuration / span,
      gaps,
      validSegments,
      isolatedPoints
    };
  }

  // Allocation-free query used by the hot benchmark loop. Returns only
  // primitive counters; the full query() is the same search logic but with
  // materialized result objects.
  lightQuery(windowStart, windowEnd) {
    const { gapStart, gapEnd, gapCount } = this;
    let i = lowerBound(gapEnd, windowStart);
    while (i < gapCount && gapEnd[i] <= windowStart) i++;
    let missing = 0;
    let gapHits = 0;
    while (i < gapCount && gapStart[i] < windowEnd) {
      const gs = gapStart[i] > windowStart ? gapStart[i] : windowStart;
      const ge = gapEnd[i] < windowEnd ? gapEnd[i] : windowEnd;
      if (ge > gs) {
        missing += ge - gs;
        gapHits++;
      }
      i++;
    }
    const span = windowEnd - windowStart;
    return { span, missing, valid: span - missing, gapHits };
  }

  // Valid observations intersecting the window. Zero readings are kept.
  samplesIn(windowStart, windowEnd) {
    const { sampleTime, sampleValue } = this;
    const lo = lowerBound(sampleTime, windowStart);
    const hi = lowerBound(sampleTime, windowEnd, lo);
    const time = sampleTime.subarray(lo, hi);
    const value = sampleValue.subarray(lo, hi);
    const zeros = [];
    for (let k = 0; k < value.length; k++) {
      if (value[k] === 0) zeros.push(time[k]);
    }
    return { time, value, zeroReadings: zeros };
  }

  // Combined view used by the analysis panel.
  analyze(windowStart, windowEnd) {
    const result = this.query(windowStart, windowEnd);
    const samples = this.samplesIn(windowStart, windowEnd);
    return { ...result, samples };
  }
}
