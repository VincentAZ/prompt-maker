// Pictures in rows that fill the width, whatever their shapes: every picture in a row is equally tall, about as tall
// as asked for, and none is cropped.
const gapOf = el => parseFloat(getComputedStyle(el).columnGap) || 0;

// shapes: width / height of each picture. → the height of each one's row.
export function rowHeights(shapes, { width, gap, height, most = Infinity }) {
  const heights = [], full = (n, sum) => (width - gap * (n - 1)) / sum; // the height at which n pictures fill the row
  let start = 0, sum = 0;
  const close = (end, h) => { for (let i = start; i < end; i++) heights[i] = h; start = end; sum = 0; };
  shapes.forEach((shape, i) => {
    const n = i - start, without = n ? full(n, sum) : Infinity, along = full(n + 1, sum + shape);
    // One more would make the row lower than asked: it joins when that is nearer to it than leaving it for the next. A row
    // that can't be filled without it: when it costs less of the height than the gap would of the width.
    if (n && along < height && height / along > without / (without <= most ? height : most)) close(i, Math.min(without, most));
    sum += shape;
    const h = full(i - start + 1, sum);
    if (h <= height) close(i + 1, h);
  });
  if (start < shapes.length) close(shapes.length, Math.min(height, full(shapes.length - start, sum))); // the last row isn't stretched
  return heights;
}

// grid: a flex box that wraps, its pictures with --ar (their shape); each gets --w. size: () => ({ height, most }).
export function justified(grid, size) {
  let queued = 0;
  function lay() {
    const width = grid.clientWidth - parseFloat(getComputedStyle(grid).paddingLeft) - parseFloat(getComputedStyle(grid).paddingRight) - 0.5;
    if (width <= 0) return;
    const { height, most } = size(), gap = gapOf(grid);
    let run = [];
    const flush = () => {
      const shapes = run.map(el => parseFloat(el.style.getPropertyValue('--ar')) || 1);
      rowHeights(shapes, { width, gap, height, most }).forEach((h, i) => {
        const w = `${Math.floor(Math.min(width, h * shapes[i]) * 100) / 100}px`;
        if (run[i].style.getPropertyValue('--w') !== w) run[i].style.setProperty('--w', w);
      });
      run = [];
    };
    for (const el of grid.children) {
      if (el.hidden) continue;
      if (el.matches('.reel-cell, .rtile')) run.push(el); else flush(); // (a heading starts a new row)
    }
    flush();
  }
  new MutationObserver(lay).observe(grid, { childList: true });
  let was = 0;
  new ResizeObserver(() => { if (grid.clientWidth !== was) { was = grid.clientWidth; lay(); } }).observe(grid);
  return { lay, soon() { queued ||= requestAnimationFrame(() => { queued = 0; lay(); }); } };
}
