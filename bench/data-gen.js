// Synthetic dataset generation for scale tests.
// Produces ~targetGapCount merged gaps laid out on a long integer timeline,
// plus per-second samples outside the gaps (a small representative subset;
// benchmark queries only exercise gap logic).

export function buildGapDataset(targetGapCount, options = {}) {
  const gapRatio = options.gapRatio ?? 0.45;
  const avgGap = options.avgGap ?? 40;
  const avgValid = Math.round(avgGap * (1 - gapRatio) / gapRatio);

  const starts = new Float64Array(targetGapCount);
  const ends = new Float64Array(targetGapCount);
  let t = 0;
  for (let i = 0; i < targetGapCount; i++) {
    const gapLen = avgGap + (i % 7) - 3 + (i % 3);
    starts[i] = t;
    ends[i] = t + Math.max(1, gapLen);
    t = ends[i] + avgValid + (i % 5);
  }
  return { gapStart: starts, gapEnd: ends, timelineEnd: t };
}

export function buildSamplesFor(gapStart, gapEnd, timelineEnd) {
  const cap = timelineEnd;
  const time = new Float64Array(cap);
  const value = new Float64Array(cap);
  let n = 0;
  let gi = 0;
  for (let s = 0; s < timelineEnd; s++) {
    while (gi < gapStart.length && gapEnd[gi] <= s) gi++;
    const inGap = gi < gapStart.length && s >= gapStart[gi] && s < gapEnd[gi];
    if (inGap) continue;
    time[n] = s;
    value[n] = Math.sin(s / 37) * 10 + 5;
    n++;
  }
  return { time: time.subarray(0, n), value: value.subarray(0, n) };
}

// Deterministic pseudo-random query windows.
export function buildQueries(count, timelineEnd, maxWindow = 20000, seed = 1) {
  let s = seed;
  const rand = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const qs = new Float64Array(count);
  const qe = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = Math.floor(rand() * (timelineEnd - maxWindow - 1));
    const span = 2 + Math.floor(rand() * maxWindow);
    qs[i] = a;
    qe[i] = Math.min(timelineEnd, a + span);
  }
  return { qStart: qs, qEnd: qe };
}
