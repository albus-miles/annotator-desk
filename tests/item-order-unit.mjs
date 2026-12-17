import assert from 'node:assert/strict';
import { instructionCards, reorderItemShapes } from '../src/item-order.js';
import { normalizeScreenshotName, screenshotDisplayLabel } from '../pages/screenshot-name-controls.js';

const a=Object.freeze({groupId:'a',x:10,y:20,width:100,height:80,screenshotId:'shot-one'});
const source=Object.freeze({groupId:'move-b',moveRole:'source',x:50,y:60,width:200,height:100,screenshotId:'shot-one'});
const c=Object.freeze({groupId:'c',action:'remove',x:20,y:30,width:70,height:50,screenshotId:'shot-two'});
const linked=Object.freeze({groupId:'a-linked',x:300,y:200,width:80,height:120,screenshotId:'shot-two'});
const destination=Object.freeze({groupId:'move-b',moveRole:'destination',x:400,y:300,width:100,height:80,screenshotId:'shot-two'});
const overlay=Object.freeze({type:'unknown-overlay',label:'Preserve my slot'});
const shapes=Object.freeze([a,source,overlay,c,linked,destination]);
const options=Object.freeze({a:Object.freeze({changeId:'instruction-a',grid:{columns:4,rows:1}}),'a-linked':Object.freeze({changeId:'instruction-a'}),'move-b':Object.freeze({changeId:'instruction-b',sizing:'fit'}),c:Object.freeze({changeId:'instruction-c'})});
assert.deepEqual(instructionCards(shapes,options).map(card=>card.groupIds),[['a','a-linked'],['move-b'],['c']]);
const before=JSON.stringify({shapes,options});
const result=reorderItemShapes(shapes,options,'a-linked','c','after');
assert(result.changed);assert.deepEqual(result.groupOrder,['move-b','c','a','a-linked']);
assert.deepEqual(result.shapes,[source,destination,overlay,c,a,linked]);assert.equal(result.shapes[2],overlay);
for(const shape of result.shapes)assert(shapes.includes(shape),'Shape objects must retain stable identity');
assert.equal(JSON.stringify({shapes,options}),before);
const move=reorderItemShapes(shapes,options,'move-b','c','after');
assert.deepEqual(move.shapes,[a,linked,overlay,c,source,destination]);assert.equal(move.shapes.at(-2).moveRole,'source');assert.equal(move.shapes.at(-1).moveRole,'destination');
for(const args of [['a','a-linked','after'],['missing','c','before'],['a','missing','after'],['a','c','unknown'],['a','move-b','before']]){
  const unchanged=reorderItemShapes(shapes,options,...args);assert(!unchanged.changed);assert.equal(unchanged.shapes,shapes);
}
assert.deepEqual(normalizeScreenshotName('  Calendar\n desktop\u0000  '),'Calendar desktop');
assert.equal(normalizeScreenshotName({name:'not text'}),'');assert.equal([...normalizeScreenshotName('🙂'.repeat(130))].length,120);
assert.equal(screenshotDisplayLabel(2,'  Calendar  '),'Screenshot 2 — Calendar');assert.equal(screenshotDisplayLabel(2,''),'Screenshot 2');
console.log('PASS linked-card reorder, cross-image Move preservation, object identity/non-item slots, no-ops, bounded names and numbered labels');
