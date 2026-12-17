import assert from 'node:assert/strict';
import { resizeBox, scaleBox, setBoxDimension } from '../src/box-geometry.js';
import { gridStops, moveGridStop, normalizeGrid, gridInstruction } from '../src/grid.js';

const bounds = { width: 1000, height: 700 };
const rect = { x: 200, y: 200, width: 400, height: 200, boxConstraints: { aspectLocked: true } };
let count = 0;
for (const handle of ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w']) {
  for (const dx of [-2000, -100, 0, 150, 3000]) for (const dy of [-2000, -100, 0, 150, 3000]) {
    const next = resizeBox(rect, handle, dx, dy, bounds, 6);
    assert(Math.abs(next.width / next.height - 2) < 1e-9);
    assert(next.width > 0 && next.height > 0 && next.x >= -1e-8 && next.y >= -1e-8);
    assert(next.x + next.width <= 1000.000001 && next.y + next.height <= 700.000001);
    if (handle.includes('w')) assert(Math.abs(next.x + next.width - 600) < 1e-8);
    if (handle.includes('n')) assert(Math.abs(next.y + next.height - 400) < 1e-8);
    count++;
  }
}
const locked = { ...rect, boxConstraints: { sizeLocked: true } }, unchanged = { x: 200, y: 200, width: 400, height: 200 };
assert.deepEqual(resizeBox(locked, 'se', 100, 100, bounds), unchanged);
assert.deepEqual(scaleBox(locked, .5, bounds), unchanged);
assert.deepEqual(setBoxDimension(locked, 'height', 400, bounds), unchanged);
assert.deepEqual(scaleBox(rect, .5, bounds), { x: 200, y: 200, width: 200, height: 100 });
assert.deepEqual(scaleBox(rect, 10, bounds), { x: 200, y: 200, width: 800, height: 400 });
assert.deepEqual(setBoxDimension(rect, 'width', 600, bounds), { x: 200, y: 200, width: 600, height: 300 });
assert.deepEqual(setBoxDimension({ ...rect, boxConstraints: {} }, 'height', 600, bounds), { x: 200, y: 200, width: 400, height: 500 });
const grid = { columns: 4, rows: 2 };
const adjusted = moveGridStop(grid, 'column', 1, .65);
assert.deepEqual(gridStops(adjusted, 'column'), [.25, .65, .75]);
assert.deepEqual(grid, { columns: 4, rows: 2 });
assert(Math.abs(gridStops(moveGridStop(adjusted, 'column', 1, 4), 'column')[1] - .745) < 1e-9);
assert(gridInstruction(adjusted).includes('25%, 40%, 10%, 25%'));
assert.equal(normalizeGrid({ columns: 3, rows: 2, columnStops: [.7, .6] }).columnStops, undefined);
assert.deepEqual(gridStops(normalizeGrid({ ...adjusted, columns: 3 }), 'column'), [1 / 3, 2 / 3]);
console.log(`PASS ${count} locked-ratio resize cases; size lock, uniform scaling, dimension bounds and ordered grid proportions`);
