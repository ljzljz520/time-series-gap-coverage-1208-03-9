import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IntervalEngine } from '../src/engine.js';
import { AnalysisViewModel } from '../src/view-model.js';
import { RAW_GAPS, DAY_START, DAY_END, buildDemoSamples, PRESET_WINDOWS } from '../src/demo-data.js';

function makeEngine(gaps, samples) {
  return new IntervalEngine(gaps, samples);
}

test('overlapping, nested and touching gaps merge into one union', () => {
  const engine = makeEngine([
    [10, 20], [15, 25], [25, 30], [100, 102], [101, 101], [50, 50]
  ]);
  assert.deepEqual(
    Array.from(engine.gapStart).map((s, i) => [s, engine.gapEnd[i]]),
    [[10, 30], [100, 102]]
  );
});

test('unsorted input produces the same merged result as sorted input', () => {
  const a = makeEngine([[30, 40], [0, 10], [5, 15], [20, 22]]);
  const b = makeEngine([[0, 10], [5, 15], [20, 22], [30, 40]]);
  assert.deepEqual(Array.from(a.gapStart), Array.from(b.gapStart));
  assert.deepEqual(Array.from(a.gapEnd), Array.from(b.gapEnd));
});

test('window fully inside a gap reports zero coverage', () => {
  const engine = makeEngine([[0, 100]]);
  const r = engine.query(10, 20);
  assert.equal(r.coverage, 0);
  assert.equal(r.validDuration, 0);
  assert.equal(r.missingDuration, 10);
  assert.equal(r.gaps.length, 1);
  assert.deepEqual(r.gaps[0], { start: 10, end: 20, clippedStart: true, clippedEnd: true });
  assert.deepEqual(r.validSegments, []);
});

test('gap ending at the window edge clips only the left boundary', () => {
  const engine = makeEngine([[0, 50]]);
  const r = engine.query(20, 80);
  assert.equal(r.gaps.length, 1);
  assert.deepEqual(r.gaps[0], { start: 20, end: 50, clippedStart: true, clippedEnd: false });
  assert.equal(r.missingDuration, 30);
  assert.equal(r.validDuration, 30);
  assert.deepEqual(r.validSegments, [{ start: 50, end: 80 }]);
});

test('gap touching both day edges is reported with clipped flags', () => {
  const engine = makeEngine([[0, 100], [900, 1000]]);
  const r = engine.query(0, 1000);
  assert.equal(r.gaps[0].clippedStart, true);
  assert.equal(r.gaps[1].clippedEnd, true);
  assert.equal(r.coverage, (1000 - 200) / 1000);
});

test('gaps overlapping the window are clipped on both sides', () => {
  const engine = makeEngine([[0, 40], [60, 120]]);
  const r = engine.query(20, 100);
  assert.deepEqual(r.gaps, [
    { start: 20, end: 40, clippedStart: true, clippedEnd: false },
    { start: 60, end: 100, clippedStart: false, clippedEnd: true }
  ]);
});

test('valid complement segments and isolated 1-second points are detected', () => {
  const engine = makeEngine([[10, 20], [21, 30]]);
  const r = engine.query(0, 40);
  assert.deepEqual(r.validSegments, [
    { start: 0, end: 10 },
    { start: 20, end: 21 },
    { start: 30, end: 40 }
  ]);
  assert.deepEqual(r.isolatedPoints, [20]);
  assert.equal(r.validDuration, 21);
  assert.equal(r.coverage, 21 / 40);
});

test('periods without sampling carry no samples; zero readings remain valid', () => {
  const engine = makeEngine(
    [[5, 8]],
    { time: [0, 1, 2, 3, 4, 8, 9], value: [1, 0, 2, 0, 3, 4, 0] }
  );
  const got = engine.samplesIn(0, 10);
  assert.deepEqual(Array.from(got.time), [0, 1, 2, 3, 4, 8, 9]);
  assert.deepEqual(Array.from(got.value), [1, 0, 2, 0, 3, 4, 0]);
  assert.deepEqual(got.zeroReadings, [1, 3, 9]);
  const empty = engine.samplesIn(5, 8);
  assert.equal(empty.time.length, 0);
  assert.equal(empty.zeroReadings.length, 0);
});

test('empty-gap engine treats the whole window as valid', () => {
  const engine = makeEngine([], { time: [1, 2], value: [5, 6] });
  const r = engine.query(0, 10);
  assert.equal(r.coverage, 1);
  assert.deepEqual(r.gaps, []);
  assert.deepEqual(r.validSegments, [{ start: 0, end: 10 }]);
});

test('query rejects non-positive spans', () => {
  const engine = makeEngine([[0, 5]]);
  assert.throws(() => engine.query(5, 5));
  assert.throws(() => engine.query(6, 4));
});

test('day dataset: merged gap inventory matches hand-computed expectation', () => {
  const engine = makeEngine(RAW_GAPS);
  const got = Array.from(engine.gapStart).map((s, i) => [s, engine.gapEnd[i]]);
  assert.deepEqual(got, [
    [0, 1800],
    [10000, 10800],
    [20000, 20060],
    [20061, 20090],
    [36000, 37200],
    [50000, 50001],
    [60000, 61200],
    [70000, 70100],
    [85200, 86400]
  ]);
});

test('day dataset: isolated valid point sits between the two 20xxx gaps', () => {
  const engine = makeEngine(RAW_GAPS);
  const r = engine.query(19900, 20200);
  // [20000,20060) and [20061,20090) leave exactly one valid second, 20060.
  assert.deepEqual(r.isolatedPoints, [20060]);
  assert.deepEqual(r.validSegments, [
    { start: 19900, end: 20000 },
    { start: 20060, end: 20061 },
    { start: 20090, end: 20200 }
  ]);
});

test('day dataset: samples exist exactly on non-gap seconds and include zeros', () => {
  const probe = makeEngine(RAW_GAPS);
  const samples = buildDemoSamples(probe.gapStart, probe.gapEnd);
  const expected = DAY_END - probe.gapEnd.reduce((acc, e, i) => acc + (e - probe.gapStart[i]), 0);
  assert.equal(samples.time.length, expected);
  const engine = makeEngine(RAW_GAPS, samples);
  // Every sample lies outside every gap.
  for (let i = 0; i < engine.sampleTime.length; i++) {
    const t = engine.sampleTime[i];
    const r = engine.query(t, t + 1);
    assert.equal(r.validDuration, 1, `second ${t} should be valid`);
  }
  const zeros = engine.samplesIn(DAY_START, DAY_END).zeroReadings;
  assert.ok(zeros.includes(5000));
  assert.ok(zeros.includes(80000));
});

test('both UI entries return identical analysis for every preset window', () => {
  const probe = makeEngine(RAW_GAPS);
  const samples = buildDemoSamples(probe.gapStart, probe.gapEnd);
  const engine = makeEngine(RAW_GAPS, samples);
  const vm = new AnalysisViewModel(engine, DAY_START, DAY_END);
  for (const p of PRESET_WINDOWS) {
    const shared = vm.verifyEntryConsistency(p.start, p.end);
    const viaOverview = vm.selectFromOverview(p.start, p.end);
    const viaZoom = vm.selectFromZoom(p.start, p.end);
    assert.equal(JSON.stringify(viaOverview), JSON.stringify(shared));
    assert.equal(JSON.stringify(viaZoom), JSON.stringify(shared));
  }
});

test('random windows: the two entries never disagree, including edge windows', () => {
  const probe = makeEngine(RAW_GAPS);
  const samples = buildDemoSamples(probe.gapStart, probe.gapEnd);
  const engine = makeEngine(RAW_GAPS, samples);
  const vm = new AnalysisViewModel(engine, DAY_START, DAY_END);
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 500; k++) {
    const a = Math.floor(rand() * (DAY_END - 2));
    const b = Math.min(DAY_END, a + 1 + Math.floor(rand() * 4000));
    const shared = vm.verifyEntryConsistency(a, b);
    const r1 = vm.selectFromOverview(a, b);
    const r2 = vm.selectFromZoom(a, b);
    assert.deepEqual(r1.gaps, shared.gaps);
    assert.deepEqual(r2.gaps, shared.gaps);
    assert.equal(r1.coverage, r2.coverage);
  }
  // Edge windows explicitly.
  assert.doesNotThrow(() => vm.verifyEntryConsistency(0, 86400));
  assert.doesNotThrow(() => vm.verifyEntryConsistency(85000, 86400));
  assert.doesNotThrow(() => vm.verifyEntryConsistency(0, 2000));
});

test('zoom stack: zoom into selection then back restores the prior window', () => {
  const engine = makeEngine(RAW_GAPS);
  const vm = new AnalysisViewModel(engine, DAY_START, DAY_END);
  vm.selectFromOverview(10000, 11000);
  vm.zoomToSelection();
  assert.deepEqual(vm.viewWindow, { start: 10000, end: 11000 });
  vm.selectFromZoom(10200, 10400);
  vm.zoomToSelection();
  assert.deepEqual(vm.viewWindow, { start: 10200, end: 10400 });
  vm.zoomOut();
  assert.deepEqual(vm.viewWindow, { start: 10000, end: 11000 });
  vm.zoomOut();
  assert.deepEqual(vm.viewWindow, { start: 0, end: 86400 });
  assert.equal(vm.zoomStack.length, 0);
});

test('coverage arithmetic: full-day numbers reconcile to the whole day', () => {
  const engine = makeEngine(RAW_GAPS);
  const r = engine.query(DAY_START, DAY_END);
  let gapTotal = 0;
  for (const g of r.gaps) gapTotal += g.end - g.start;
  assert.equal(r.missingDuration, gapTotal);
  assert.equal(r.validDuration + r.missingDuration, DAY_END);
  assert.ok(Math.abs(r.coverage - r.validDuration / DAY_END) < 1e-12);
});
