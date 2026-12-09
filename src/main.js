import { IntervalEngine } from './engine.js';
import { AnalysisViewModel } from './view-model.js';
import { WaveformChart } from './chart.js';
import {
  RAW_GAPS, PRESET_WINDOWS, DAY_START, DAY_END, buildDemoSamples,
  formatClock, formatDuration
} from './demo-data.js';

const $ = (id) => document.getElementById(id);

async function boot() {
  // Merge once; samples are built from the merged gaps so unsampled seconds
  // simply do not exist in the sample arrays.
  const probe = new IntervalEngine(RAW_GAPS);
  const samples = buildDemoSamples(probe.gapStart, probe.gapEnd);
  const engine = new IntervalEngine(RAW_GAPS, samples);
  const vm = new AnalysisViewModel(engine, DAY_START, DAY_END);

  const mainChart = new WaveformChart($('main-canvas'), vm);
  window.__vmForTest = vm;
  const overviewChart = new WaveformChart($('overview-canvas'), vm);

  // Overview always renders the whole day regardless of zoom level.
  overviewChart.timeToX = function (t) {
    return ((t - DAY_START) / (DAY_END - DAY_START)) * this.width;
  };
  overviewChart.xToTime = function (x) {
    return DAY_START + (x / this.width) * (DAY_END - DAY_START);
  };

  let lastConsistency = null;

  function renderAll() {
    mainChart.resize();
    overviewChart.resize();
    mainChart.render();
    overviewChart.render();
    drawViewportFrame();
    renderPanel();
    renderZoomState();
  }

  function drawViewportFrame() {
    const ctx = overviewChart.ctx;
    const x0 = overviewChart.timeToX(vm.viewWindow.start);
    const x1 = overviewChart.timeToX(vm.viewWindow.end);
    ctx.save();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0 + 0.5, 0.5, Math.max(1, x1 - x0 - 1), overviewChart.height - 1);
    ctx.restore();
  }

  // Entry 1: day-overview brush.
  overviewChart.onBrush = (t0, t1) => {
    const result = vm.selectFromOverview(t0, t1);
    assertConsistency(t0, t1, result);
  };

  // Entry 2: zoomed-waveform brush (also valid at day level).
  mainChart.onBrush = (t0, t1) => {
    const result = vm.selectFromZoom(t0, t1);
    assertConsistency(t0, t1, result);
  };

  function assertConsistency(t0, t1, result) {
    const shared = vm.verifyEntryConsistency(t0, t1);
    const ok = JSON.stringify(shared.gaps) === JSON.stringify(result.gaps);
    lastConsistency = { start: result.windowStart, end: result.windowEnd, ok };
    renderConsistency();
  }

  function renderConsistency() {
    const el = $('consistency');
    if (!lastConsistency) {
      el.textContent = '两入口尚未对比';
      el.className = 'badge neutral';
      return;
    }
    const { start, end, ok } = lastConsistency;
    el.textContent = ok
      ? `✓ [${formatClock(start)}–${formatClock(end)}) 日总览与放大波形结果一致`
      : '✗ 两入口结果不一致';
    el.className = `badge ${ok ? 'ok' : 'fail'}`;
  }

  function renderPanel() {
    const a = vm.analysis;
    if (!a) {
      $('panel').innerHTML = '<p class="hint">在上方任意图表中拖拽选取时段，查看覆盖率、有效时长与缺口边界。</p>';
      return;
    }
    const rows = a.gaps.map((g) => {
      const flags = [
        g.clippedStart ? '贴左窗沿' : null,
        g.clippedEnd ? '贴右窗沿' : null
      ].filter(Boolean).join('，');
      return `<tr>
        <td>${formatClock(g.start)} – ${formatClock(g.end)}</td>
        <td>${formatDuration(g.end - g.start)}</td>
        <td>${flags || '完整缺口'}</td>
      </tr>`;
    }).join('');

    $('panel').innerHTML = `
      <div class="metrics">
        <div class="metric"><span>有效覆盖率</span><strong>${(a.coverage * 100).toFixed(2)}%</strong></div>
        <div class="metric"><span>有效时长</span><strong>${formatDuration(a.validDuration)}</strong></div>
        <div class="metric"><span>缺测时长</span><strong>${formatDuration(a.missingDuration)}</strong></div>
        <div class="metric"><span>缺口数</span><strong>${a.gaps.length}</strong></div>
        <div class="metric"><span>孤立有效点</span><strong>${a.isolatedPoints.length}</strong></div>
        <div class="metric"><span>零读数(有效)</span><strong>${a.samples.zeroReadings.length}</strong></div>
      </div>
      <h3>各缺口边界（半开区间 [start, end)）</h3>
      <table>
        <thead><tr><th>边界</th><th>时长</th><th>说明</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="3">该时段无缺口</td></tr>'}</tbody>
      </table>
      <p class="hint">选取窗口：[${formatClock(a.windowStart)}, ${formatClock(a.windowEnd)})，
      跨度 ${formatDuration(a.span)}；有效分段 ${a.validSegments.length} 段。</p>`;
  }

  function renderZoomState() {
    const v = vm.viewWindow;
    $('view-state').textContent = `当前视图：[${formatClock(v.start)} – ${formatClock(v.end)})` +
      (vm.zoomStack.length ? `（放大深度 ${vm.zoomStack.length}）` : '（日总览）');
    $('btn-back').disabled = vm.zoomStack.length === 0;
  }

  $('btn-zoom').addEventListener('click', () => vm.zoomToSelection());
  $('btn-back').addEventListener('click', () => vm.zoomOut());
  $('btn-reset').addEventListener('click', () => vm.resetView());

  const presetBar = $('presets');
  for (const p of PRESET_WINDOWS) {
    const btn = document.createElement('button');
    btn.textContent = p.label;
    btn.addEventListener('click', () => {
      const result = vm.selectFromOverview(p.start, p.end);
      assertConsistency(p.start, p.end, result);
    });
    presetBar.appendChild(btn);
  }

  vm.subscribe(renderAll);
  window.addEventListener('resize', renderAll);
  renderAll();
}

boot();
