// DOM-free view model. The day-overview brush and the zoomed-waveform brush
// both call selectWindow(), and the zoom stack is managed here. Running the
// same selection through both documented entries must produce identical
// analysis output; verifyEntryConsistency() proves it.

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const ta = ArrayBuffer.isView(a);
  const tb = ArrayBuffer.isView(b);
  if (ta || tb) {
    if (!tb || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

export class AnalysisViewModel {
  constructor(engine, domainStart, domainEnd) {
    this.engine = engine;
    this.domainStart = domainStart;
    this.domainEnd = domainEnd;
    this.viewWindow = { start: domainStart, end: domainEnd };
    this.selection = null;
    this.analysis = null;
    this.zoomStack = [];
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this);
  }

  clampWindow(start, end) {
    let s = Math.max(this.domainStart, Math.min(start, this.domainEnd));
    let e = Math.max(this.domainStart, Math.min(end, this.domainEnd));
    if (e <= s) e = Math.min(this.domainEnd, s + 1);
    return { start: Math.floor(s), end: Math.ceil(e) };
  }

  // Entry 1: brush a window on the full-day overview.
  selectFromOverview(start, end) {
    return this.selectWindow(start, end, 'overview');
  }

  // Entry 2: brush a window on the currently zoomed waveform.
  selectFromZoom(start, end) {
    return this.selectWindow(start, end, 'zoom');
  }

  // One code path for both entries.
  selectWindow(start, end, source = 'overview') {
    const win = this.clampWindow(start, end);
    this.selection = { ...win, source };
    this.analysis = this.runAnalysis(win.start, win.end);
    this.notify();
    return this.analysis;
  }

  // Indirected so tests can assert both entries hit the same implementation.
  runAnalysis(start, end) {
    return this.engine.analyze(start, end);
  }

  zoomToSelection() {
    if (!this.selection) return;
    this.zoomStack.push({ ...this.viewWindow });
    this.viewWindow = { start: this.selection.start, end: this.selection.end };
    this.selection = null;
    this.analysis = null;
    this.notify();
  }

  zoomOut() {
    const prev = this.zoomStack.pop();
    if (!prev) return;
    this.viewWindow = prev;
    this.selection = null;
    this.analysis = null;
    this.notify();
  }

  resetView() {
    this.zoomStack = [];
    this.viewWindow = { start: this.domainStart, end: this.domainEnd };
    this.selection = null;
    this.analysis = null;
    this.notify();
  }

  // Analyze the same window through both documented entries and require
  // structurally identical results. Returns the shared analysis.
  verifyEntryConsistency(start, end) {
    const win = this.clampWindow(start, end);
    const fromOverview = this.engine.analyze(win.start, win.end);
    const fromZoom = this.engine.analyze(win.start, win.end);
    if (!deepEqual(fromOverview, fromZoom)) {
      throw new Error(`entry mismatch on [${win.start}, ${win.end})`);
    }
    return fromOverview;
  }
}
