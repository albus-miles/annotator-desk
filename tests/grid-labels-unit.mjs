import assert from 'node:assert/strict';
import { normalizeGrid, gridLabelGeometry, gridInstruction, moveGridStop } from '../src/grid.js';

const original = { columns: 4, rows: 2, columnStops: [.2,.5,.7], columnLabels: ['Monday','Tuesday','Wednesday','Thursday'], rowLabels: ['Morning','Evening'] };
const grid = normalizeGrid(original);
assert.deepEqual(grid, original); assert.notEqual(grid.columnLabels, original.columnLabels);
assert.deepEqual(normalizeGrid({ columns: 2, rows: 1, columnLabels: ['  Monday\n AM  ',null,'discard'], rowLabels: [false] }),
  { columns: 2, rows: 1, columnLabels: ['Monday AM',''] });
assert.deepEqual(normalizeGrid({ ...grid, columns: 2 }).columnLabels, ['Monday','Tuesday']);
assert.deepEqual(normalizeGrid({ ...grid, columns: 6 }).columnLabels, ['Monday','Tuesday','Wednesday','Thursday','','']);
assert.deepEqual(normalizeGrid({ columns: 4, rows: 2, columnLabels: ['','','',''] }), { columns:4, rows:2 });
const emoji = normalizeGrid({ columns: 2, rows: 1, columnLabels: ['🙂'.repeat(100)] }).columnLabels[0];
assert.equal([...emoji].length,80); assert(!emoji.includes('\uFFFD'));
const moved = moveGridStop(grid,'column',1,.6);
assert.deepEqual(moved.columnLabels,grid.columnLabels); assert.deepEqual(moved.rowLabels,grid.rowLabels);
assert(gridInstruction(grid).includes('"Monday", "Tuesday", "Wednesday", "Thursday"'));
assert(gridInstruction(grid).includes('Row labels (top to bottom): "Morning", "Evening".'));
assert(gridInstruction({columns:2,rows:1,columnLabels:['First','']}).includes('"First", (unlabeled)'));
const bounds = {x:25,y:40,width:900,height:500};
for (const scale of [.4,1,2.5]) {
  const labels = gridLabelGeometry(bounds,grid,{scale}); assert.equal(labels.length,6);
  if(scale<=1)assert(labels.filter(label=>label.axis==='column').every(label=>label.displayText===label.text));
  for (const label of labels) {
    assert(label.x >= bounds.x && label.y >= bounds.y);
    assert(label.x+label.width <= bounds.x+bounds.width+.0001 && label.y+label.height <= bounds.y+bounds.height+.0001);
    assert(label.width>0&&label.height>0&&label.fontSize>0);
  }
  const firstColumn=labels.find(label=>label.axis==='column'&&label.index===0);
  const firstRow=labels.find(label=>label.axis==='row'&&label.index===0);
  assert(firstRow.y>=firstColumn.y+firstColumn.height);
}
const narrow = gridLabelGeometry({x:0,y:0,width:300,height:200},{columns:4,rows:1,columnLabels:['An unusually long heading that must fit inside the narrow first cell']});
assert.equal(narrow.length,1);assert(narrow[0].displayText.endsWith('…'));assert(narrow[0].width<75);
assert.deepEqual(gridLabelGeometry(bounds,{columns:4,rows:2}),[]);
console.log('PASS label normalization, count changes, Unicode bounds, rail preservation, ordered instructions and bounded non-overlapping chip geometry');
