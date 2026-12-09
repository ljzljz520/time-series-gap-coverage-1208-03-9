import { parentPort, workerData } from 'node:worker_threads';
import { IntervalEngine } from '../src/engine.js';

const { gapStartBuffer, gapEndBuffer, gapCount, qStartBuffer, qEndBuffer, from, to } = workerData;

const gapStart = new Float64Array(gapStartBuffer);
const gapEnd = new Float64Array(gapEndBuffer);
const qStart = new Float64Array(qStartBuffer);
const qEnd = new Float64Array(qEndBuffer);
const emptySamples = new Float64Array(0);
const engine = IntervalEngine.fromMerged(gapStart, gapEnd, emptySamples, emptySamples);

let checksum = 0;
const t0 = performance.now();
for (let i = from; i < to; i++) {
  const r = engine.lightQuery(qStart[i], qEnd[i]);
  checksum += r.missing + r.valid + r.gapHits;
}
const elapsedMs = performance.now() - t0;

parentPort.postMessage({ from, to, elapsedMs, checksum, gapCount });
