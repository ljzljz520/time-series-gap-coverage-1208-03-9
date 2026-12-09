// 200 zoom-in / zoom-out cycles with RSS accounting.
// The view model and a fake canvas renderer are created once; every cycle
// selects a window, renders, zooms in, selects again, then zooms back out.
// Analysis objects are dropped at the end of each cycle exactly as the
// browser drops panel DOM / canvas backing on redraw.
//
// Acceptance:
//   1. RSS after the final cycle <= RSS after the first cycle + 16 MiB
//   2. Peaks must not climb cycle over cycle: the maximum of the last
//      quarter of cycles must not exceed the maximum of the first quarter
//      beyond a 2 MiB measurement slack.

import { IntervalEngine } from '../src/engine.js';
import { AnalysisViewModel } from '../src/view-model.js';
import { buildGapDataset, buildSamplesFor } from './data-gen.js';

const CYCLES = Number(process.env.CYCLES || 200);
const RSS_BUDGET = 16 * 1024 * 1024;
const PEAK_SLACK = 2 * 1024 * 1024;

// Stand-in for the canvas renderer: exercises the same read paths
// (query + samplesIn) and retains nothing beyond the call.
class FakeChart {
  constructor(engine) {
    this.engine = engine;
    this.draws = 0;
  }

  render(windowStart, windowEnd) {
    const q = this.engine.query(windowStart, windowEnd);
    const s = this.engine.samplesIn(windowStart, windowEnd);
    // Touch every returned element so nothing is optimized away.
    let touched = q.gaps.length + q.validSegments.length + s.time.length;
    this.draws++;
    this.lastTouched = touched;
    return touched;
  }
}

function forceGC() {
  for (let i = 0; i < 3; i++) global.gc();
}

async function main() {
  const { gapStart, gapEnd, timelineEnd } = buildGapDataset(500_000, { gapRatio: 0.4 });
  const samples = buildSamplesFor(gapStart, gapEnd, Math.min(timelineEnd, 4_000_000));
  const engine = IntervalEngine.fromMerged(gapStart, gapEnd, samples.time, samples.value);
  const vm = new AnalysisViewModel(engine, 0, timelineEnd);
  const chart = new FakeChart(engine);

  // Warm up allocators and baseline the first cycle.
  vm.selectFromOverview(1000, 9000);
  chart.render(1000, 9000);
  vm.zoomToSelection();
  vm.selectFromZoom(2000, 4000);
  chart.render(2000, 4000);
  vm.resetView();
  forceGC();

  const rssSeries = new Float64Array(CYCLES);
  const heapSeries = new Float64Array(CYCLES);

  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

  for (let c = 0; c < CYCLES; c++) {
    const a = Math.floor(rand() * (timelineEnd - 20000));
    const b = a + 2000 + Math.floor(rand() * 18000);

    // Overview entry: select + render + zoom in.
    vm.selectFromOverview(a, b);
    chart.render(a, b);
    vm.zoomToSelection();

    // Zoomed-waveform entry: narrower select + render inside the zoom.
    const za = a + Math.floor((b - a) * 0.2);
    const zb = a + Math.floor((b - a) * 0.7);
    vm.selectFromZoom(za, zb);
    chart.render(za, zb);

    // Back out and drop the selection.
    vm.zoomOut();
    vm.resetView();

    forceGC();
    rssSeries[c] = process.memoryUsage.rss();
    heapSeries[c] = process.memoryUsage().heapUsed;
  }

  const firstRss = rssSeries[0];
  const lastRss = rssSeries[CYCLES - 1];
  const rssGrowth = lastRss - firstRss;

  const quarter = Math.floor(CYCLES / 4);
  const peakFirst = Math.max(...rssSeries.subarray(0, quarter));
  const peakLast = Math.max(...rssSeries.subarray(CYCLES - quarter));
  const peakDrift = peakLast - peakFirst;

  const mib = (n) => (n / 1048576).toFixed(2);
  const maxRss = Math.max(...rssSeries);
  const minRss = Math.min(...rssSeries);

  console.log('=== 放大/回退内存测试 ===');
  console.log(`周期数: ${CYCLES}  渲染调用: ${chart.draws}`);
  console.log(`初次 RSS: ${mib(firstRss)} MiB  末次 RSS: ${mib(lastRss)} MiB`);
  console.log(`RSS 区间: ${mib(minRss)} – ${mib(maxRss)} MiB`);
  console.log(`相对初次增长: ${mib(rssGrowth)} MiB (预算 16 MiB)`);
  console.log(`前 1/4 峰值: ${mib(peakFirst)} MiB  后 1/4 峰值: ${mib(peakLast)} MiB`);
  console.log(`峰值漂移: ${mib(peakDrift)} MiB (松弛 ${mib(PEAK_SLACK)} MiB)`);
  console.log(`堆内存: ${mib(heapSeries[0])} -> ${mib(heapSeries[CYCLES - 1])} MiB`);

  const passGrowth = rssGrowth <= RSS_BUDGET;
  const passPeak = peakDrift <= PEAK_SLACK;
  console.log(passGrowth ? 'PASS: RSS 增长在 16 MiB 内' : 'FAIL: RSS 增长超过 16 MiB');
  console.log(passPeak ? 'PASS: 峰值未逐次抬升' : 'FAIL: 峰值逐次抬升');
  if (!passGrowth || !passPeak) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
