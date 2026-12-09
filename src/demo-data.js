// One day of 1-second observations: 86400 integer seconds.
// The raw gap list is deliberately unsorted and contains overlaps, nested
// intervals, an isolated 1 s valid point, and gaps touching both day edges.
// Unsampled periods have no samples at all; zero readings are real samples.

export const DAY_START = 0;
export const DAY_END = 86400;

export const RAW_GAPS = [
  [0, 1800],            // gap touching the left window edge (00:00-00:30)
  [85200, 86400],       // gap touching the right window edge (23:40-24:00)
  [10000, 10600],
  [10200, 10800],       // overlaps the previous gap
  [10400, 10500],       // nested inside both
  [20000, 20060],
  [20061, 20090],       // isolated 1 s valid point at second 20060
  [36000, 36900],
  [36300, 37200],       // overlaps, merged span 36000-37200
  [50000, 50001],       // 1 s gap
  [60000, 60600],
  [60599, 61200],       // touching (60600/60599 boundary), merges to 60000-61200
  [70000, 70100],
  [72000, 72000]        // zero-length, must be ignored
];

// Preset analysis windows; the UI also allows free brushing.
export const PRESET_WINDOWS = [
  { label: '重叠缺口时段', start: 9800, end: 11200 },
  { label: '窗边缺口时段', start: 0, end: 3600 },
  { label: '孤立有效点时段', start: 19900, end: 20200 },
  { label: '跨多个缺口', start: 35000, end: 38000 },
  { label: '整日', start: DAY_START, end: DAY_END }
];

// Build the per-second sample stream: one sample for every non-gap second.
export function buildDemoSamples(mergedGapStart, mergedGapEnd) {
  const time = new Float64Array(DAY_END);
  const value = new Float64Array(DAY_END);
  let n = 0;
  let gapIdx = 0;
  for (let t = DAY_START; t < DAY_END; t++) {
    while (gapIdx < mergedGapStart.length && mergedGapEnd[gapIdx] <= t) gapIdx++;
    const inGap = gapIdx < mergedGapStart.length && t >= mergedGapStart[gapIdx] && t < mergedGapEnd[gapIdx];
    if (inGap) continue;
    time[n] = t;
    value[n] = demoValue(t);
    n++;
  }
  return { time: time.subarray(0, n), value: value.subarray(0, n) };
}

// Deterministic synthetic waveform. A handful of genuine zero readings are
// emitted inside otherwise valid periods to prove zeros stay valid.
function demoValue(t) {
  const zeroSeconds = new Set([5000, 15000, 25000, 45000, 65000, 80000]);
  if (zeroSeconds.has(t)) return 0;
  const base = 12 + 6 * Math.sin(t / 900) + 3 * Math.sin(t / 61);
  const noise = ((t * 1103515245 + 12345) % 1000) / 500 - 1;
  return Number((base + noise).toFixed(3));
}

export function formatClock(second) {
  const s = Math.max(0, Math.floor(second));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${sec}`;
}

export function formatDuration(seconds) {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${r}s`);
  return parts.join(' ');
}
