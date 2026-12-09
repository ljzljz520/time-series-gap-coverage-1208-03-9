// Four-worker benchmark: 2,000,000 gaps, 200,000 queries, budget 1.4 s.
// Gap/query arrays live in SharedArrayBuffers so workers start with zero
// copy. A single-thread baseline is measured first for comparison.

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { IntervalEngine } from '../src/engine.js';
import { buildGapDataset, buildQueries } from './data-gen.js';

const GAP_COUNT = Number(process.env.GAP_COUNT || 2_000_000);
const QUERY_COUNT = Number(process.env.QUERY_COUNT || 200_000);
const WORKERS = Number(process.env.WORKERS || 4);
const BUDGET_MS = 1400;
const WORKER_URL = fileURLToPath(new URL('./query-worker.js', import.meta.url));

function shared(tarray) {
  const sab = new SharedArrayBuffer(tarray.byteLength);
  new Float64Array(sab).set(tarray);
  return sab;
}

async function main() {
  const buildT0 = performance.now();
  const { gapStart, gapEnd, timelineEnd } = buildGapDataset(GAP_COUNT);
  const { qStart, qEnd } = buildQueries(QUERY_COUNT, timelineEnd);
  const buildMs = performance.now() - buildT0;

  // ---- single-thread baseline over the same engine and queries ----
  const engine = IntervalEngine.fromMerged(gapStart, gapEnd, new Float64Array(0), new Float64Array(0));
  const singleT0 = performance.now();
  let checksum = 0;
  for (let i = 0; i < QUERY_COUNT; i++) {
    const r = engine.lightQuery(qStart[i], qEnd[i]);
    checksum += r.missing + r.valid + r.gapHits;
  }
  const singleMs = performance.now() - singleT0;

  // ---- 4-worker run over shared memory ----
  const gapStartBuffer = shared(gapStart);
  const gapEndBuffer = shared(gapEnd);
  const qStartBuffer = shared(qStart);
  const qEndBuffer = shared(qEnd);

  const parallelT0 = performance.now();
  const chunk = Math.ceil(QUERY_COUNT / WORKERS);
  const workers = [];
  for (let w = 0; w < WORKERS; w++) {
    const from = w * chunk;
    const to = Math.min(QUERY_COUNT, from + chunk);
    if (from >= to) continue;
    workers.push(new Worker(WORKER_URL, {
      workerData: { gapStartBuffer, gapEndBuffer, gapCount: GAP_COUNT, qStartBuffer, qEndBuffer, from, to }
    }));
  }

  const perWorker = await Promise.all(workers.map((w) => new Promise((resolve, reject) => {
    w.once('message', resolve);
    w.once('error', reject);
  })));
  const parallelMs = performance.now() - parallelT0;
  await Promise.all(workers.map((w) => w.terminate()));

  const parallelChecksum = perWorker.reduce((a, m) => a + m.checksum, 0);
  if (parallelChecksum !== checksum) {
    throw new Error(`checksum mismatch: single=${checksum} parallel=${parallelChecksum}`);
  }

  const rss = process.memoryUsage.rss();
  console.log('=== 缺测查询性能基准 ===');
  console.log(`缺口数: ${GAP_COUNT.toLocaleString()}  查询数: ${QUERY_COUNT.toLocaleString()}  线程: ${workers.length}`);
  console.log(`数据构建: ${buildMs.toFixed(1)} ms (不计入 1.4s 预算)`);
  console.log(`单线程基线: ${singleMs.toFixed(1)} ms`);
  console.log(`四线程整批: ${parallelMs.toFixed(1)} ms (含 worker 启动)`);
  console.log(`  最慢 worker: ${Math.max(...perWorker.map((m) => m.elapsedMs)).toFixed(1)} ms`);
  console.log(`  吞吐: ${Math.round(QUERY_COUNT / parallelMs * 1000).toLocaleString()} queries/s`);
  console.log(`校验和: ${checksum} (单/并行一致)`);
  console.log(`主进程 RSS: ${(rss / 1048576).toFixed(1)} MiB`);
  console.log(parallelMs < BUDGET_MS
    ? `PASS: ${parallelMs.toFixed(1)} ms < ${BUDGET_MS} ms 预算`
    : `FAIL: ${parallelMs.toFixed(1)} ms >= ${BUDGET_MS} ms 预算`);
  if (!(parallelMs < BUDGET_MS)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
