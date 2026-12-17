import assert from 'node:assert/strict';
import { measureBoxRatio, drawMeasurementBox } from '../src/box-geometry.js';

for (const [width, height, label, exact] of [[1920,1080,'16:9','16:9'],[1080,1920,'9:16','9:16'],[800,600,'4:3','4:3'],[500,500,'1:1','1:1'],[1920,1200,'16:10','8:5'],[2100,900,'21:9','7:3'],[160,90,'16:9','16:9'],[160.0000000001,90,'16:9','16:9'],[160.5,90.28125,'16:9','16:9'],[319,180,'≈ 16:9','319:180'],[123,100,'123:100','123:100']]) {
  const source = Object.freeze({ width, height }), ratio = measureBoxRatio(source);
  assert.equal(ratio.label, label); assert.equal(ratio.exact, exact);
  assert(Math.abs(ratio.value - width / height) < .00001);
  if (label.startsWith('≈')) { assert(ratio.approximate); assert(ratio.copy.includes(exact)); }
  else assert.equal(ratio.copy, label);
}
for (const rect of [{width:0,height:20},{width:1,height:0},{width:-1,height:20},{width:NaN,height:20},{width:20,height:Infinity}]) assert.equal(measureBoxRatio(rect), null);
assert.equal(measureBoxRatio({width:389.25,height:218.953125}).label, '16:9');
for (const start of [{x:100,y:100},{x:-20,y:100},{x:999,y:699}]) for (const end of [{x:500,y:500},{x:-400,y:-100},{x:2000,y:2000}]) {
  const rect = drawMeasurementBox(start,end,{width:1000,height:700},[16,9]);
  assert(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=1000.0001&&rect.y+rect.height<=700.0001);
  if(rect.height>0)assert(Math.abs(rect.width/rect.height-16/9)<1e-9);
}
console.log('PASS standard/portrait/custom ratios, honest near-match labels, fractional source pixels, floating-point noise and invalid measurements');
