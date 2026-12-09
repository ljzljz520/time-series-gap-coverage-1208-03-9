// Canvas rendering. Unsampled gap periods are drawn as hatched empty bands;
// valid samples draw as a polyline that breaks across gaps instead of
// interpolating across them. Zero readings are marked with explicit dots.

const GAP_COLOR = 'rgba(220, 84, 60, 0.16)';
const GAP_HATCH = 'rgba(220, 84, 60, 0.55)';
const LINE_COLOR = '#2563eb';
const ZERO_COLOR = '#f59e0b';
const BRUSH_COLOR = 'rgba(37, 99, 235, 0.18)';
const BRUSH_BORDER = '#2563eb';
const GRID_COLOR = 'rgba(15, 23, 42, 0.08)';

export class WaveformChart {
  constructor(canvas, vm) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.vm = vm;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.onBrush = null;
    this.brushStart = null;
    this.brushEnd = null;
    this.bindEvents();
  }

  resize() {
    const { canvas, dpr } = this;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  get width() {
    return this.canvas.width / this.dpr;
  }

  get height() {
    return this.canvas.height / this.dpr;
  }

  timeToX(t) {
    const { start, end } = this.vm.viewWindow;
    return ((t - start) / (end - start)) * this.width;
  }

  xToTime(x) {
    const { start, end } = this.vm.viewWindow;
    return start + (x / this.width) * (end - start);
  }

  bindEvents() {
    const toX = (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      return Math.max(0, Math.min(this.width, ev.clientX - rect.left));
    };
    this.canvas.addEventListener('pointerdown', (ev) => {
      this.canvas.setPointerCapture(ev.pointerId);
      this.brushStart = toX(ev);
      this.brushEnd = this.brushStart;
      this.render();
    });
    this.canvas.addEventListener('pointermove', (ev) => {
      if (this.brushStart === null) return;
      this.brushEnd = toX(ev);
      this.render();
    });
    const finish = (ev) => {
      if (this.brushStart === null) return;
      const x0 = Math.min(this.brushStart, this.brushEnd);
      const x1 = Math.max(this.brushStart, this.brushEnd);
      this.brushStart = null;
      this.brushEnd = null;
      if (x1 - x0 < 3) return; // click, not a brush
      const t0 = Math.round(this.xToTime(x0));
      const t1 = Math.round(this.xToTime(x1));
      if (this.onBrush) this.onBrush(t0, t1);
      this.render();
    };
    this.canvas.addEventListener('pointerup', finish);
    this.canvas.addEventListener('pointercancel', finish);
  }

  render() {
    const { ctx, width, height } = this;
    const vm = this.vm;
    const { start, end } = vm.viewWindow;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    this.drawGrid();
    this.drawGaps(start, end);

    const { time, value, zeroReadings } = vm.engine.samplesIn(start, end);
    let minV = 0;
    let maxV = 1;
    for (let i = 0; i < value.length; i++) {
      if (value[i] < minV) minV = value[i];
      if (value[i] > maxV) maxV = value[i];
    }
    const pad = 14;
    const yOf = (v) => height - pad - ((v - minV) / (maxV - minV)) * (height - 2 * pad);

    this.drawWave(time, value, yOf);
    this.drawZeroDots(zeroReadings, yOf);
    this.drawSelection();
    this.drawLiveBrush();
  }

  drawGrid() {
    const { ctx, width, height } = this;
    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = 1;
    const rows = 4;
    for (let r = 1; r < rows; r++) {
      const y = (r / rows) * height;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  }

  drawGaps(start, end) {
    const { ctx, height } = this;
    const q = this.vm.engine.query(start, end);
    for (const g of q.gaps) {
      const x0 = this.timeToX(g.start);
      const x1 = this.timeToX(g.end);
      ctx.fillStyle = GAP_COLOR;
      ctx.fillRect(x0, 0, x1 - x0, height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, x1 - x0, height);
      ctx.clip();
      ctx.strokeStyle = GAP_HATCH;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = x0 - height; x < x1; x += 8) {
        ctx.moveTo(x, height);
        ctx.lineTo(x + height, 0);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  drawWave(time, value, yOf) {
    const { ctx } = this;
    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = 1.25;
    let pen = false;
    let prevT = -2;
    ctx.beginPath();
    for (let i = 0; i < time.length; i++) {
      const t = time[i];
      const x = this.timeToX(t);
      const y = yOf(value[i]);
      // Break the polyline whenever adjacent samples are not consecutive
      // seconds: that span is an unsampled gap, never an interpolation.
      if (!pen || t !== prevT + 1) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      pen = true;
      prevT = t;
    }
    ctx.stroke();
  }

  drawZeroDots(zeroReadings, yOf) {
    const { ctx } = this;
    ctx.fillStyle = ZERO_COLOR;
    const y0 = yOf(0);
    for (const t of zeroReadings) {
      ctx.beginPath();
      ctx.arc(this.timeToX(t), y0, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawSelection() {
    const sel = this.vm.selection;
    if (!sel) return;
    const { ctx, height } = this;
    const x0 = this.timeToX(sel.start);
    const x1 = this.timeToX(sel.end);
    ctx.fillStyle = BRUSH_COLOR;
    ctx.fillRect(x0, 0, x1 - x0, height);
    ctx.strokeStyle = BRUSH_BORDER;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0 + 0.5, 0.5, x1 - x0 - 1, height - 1);
  }

  drawLiveBrush() {
    if (this.brushStart === null) return;
    const { ctx, height } = this;
    const x0 = Math.min(this.brushStart, this.brushEnd);
    const x1 = Math.max(this.brushStart, this.brushEnd);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
    ctx.fillRect(x0, 0, x1 - x0, height);
    ctx.strokeStyle = BRUSH_BORDER;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(x0 + 0.5, 0.5, x1 - x0 - 1, height - 1);
    ctx.setLineDash([]);
  }
}
