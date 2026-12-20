import assert from 'node:assert/strict';
import { alignRectangles, distributeRectangles, snapRectangle, rectanglesBounds } from '../src/alignment.js';
import { resizeBox } from '../src/box-geometry.js';

const bounds={width:1000,height:700}, near=(value,target)=>assert(Math.abs(value-target)<1e-6,`${value} should equal ${target}`);
const source=[{id:'a',x:100,y:100,width:70,height:40,groupId:'region-1',moveRole:'source'},
  {id:'b',x:300,y:200,width:100,height:80,groupId:'region-1',moveRole:'destination',boxConstraints:{sizeLocked:true}},
  {id:'c',x:700,y:350,width:80,height:60,groupId:'region-2'}];
const frozen=source.map(rect=>Object.freeze({...rect,boxConstraints:rect.boxConstraints?Object.freeze({...rect.boxConstraints}):undefined}));
const original=structuredClone(frozen), outer=rectanglesBounds(frozen);
for(const action of ['left','center','right','top','middle','bottom']){
  const result=alignRectangles(frozen,action,bounds);assert(!result.error);
  for(const [index,rect] of result.rectangles.entries()){
    assert.equal(rect.width,frozen[index].width);assert.equal(rect.height,frozen[index].height);assert.equal(rect.id,frozen[index].id);assert.equal(rect.moveRole,frozen[index].moveRole);
    if(action==='left')near(rect.x,outer.x);if(action==='center')near(rect.x+rect.width/2,outer.x+outer.width/2);if(action==='right')near(rect.x+rect.width,outer.x+outer.width);
    if(action==='top')near(rect.y,outer.y);if(action==='middle')near(rect.y+rect.height/2,outer.y+outer.height/2);if(action==='bottom')near(rect.y+rect.height,outer.y+outer.height);
  }
}
assert.deepEqual(frozen,original);
near(alignRectangles([frozen[0]],'right',bounds).rectangles[0].x,930);
near(alignRectangles([frozen[0]],'middle',bounds).rectangles[0].y,330);
for(const axis of ['horizontal','vertical']){
  const result=distributeRectangles(frozen,axis,bounds);assert(!result.error);
  const key=axis==='horizontal'?'x':'y',size=key==='x'?'width':'height';
  const ordered=result.rectangles.toSorted((a,b)=>a[key]-b[key]);
  near(ordered[1][key]-ordered[0][key]-ordered[0][size],ordered[2][key]-ordered[1][key]-ordered[1][size]);
  near(ordered[0][key],outer[key]);near(ordered.at(-1)[key]+ordered.at(-1)[size],outer[key]+outer[size]);
  assert.deepEqual(result.rectangles.map(rect=>rect.id),['a','b','c']);
}
const overlapping=[{x:0,y:0,width:100,height:100},{x:20,y:20,width:100,height:100},{x:40,y:40,width:100,height:100}];
assert(distributeRectangles(overlapping,'horizontal',bounds).error);
assert(alignRectangles([],'center',bounds).error);assert(distributeRectangles([source[0]],'horizontal',bounds).error);
assert(alignRectangles([{x:999,y:0,width:100,height:50}],'left',bounds).error);

const other={id:'other',x:300,y:200,width:100,height:100};
let snapped=snapRectangle({id:'moving',x:198,y:102,width:100,height:50},[other],bounds,{tolerance:3});
near(snapped.rect.x,200);near(snapped.rect.y,102);assert(snapped.guides.some(guide=>guide.axis==='x'&&guide.value===300));
assert.equal(snapped.rect.width,100);assert.equal(snapped.rect.height,50);
snapped=snapRectangle({x:448,y:100,width:100,height:50},[],bounds,{tolerance:3});near(snapped.rect.x,450);assert.equal(snapped.guides[0].label,'screenshot center');
snapped=snapRectangle({x:198,y:102,width:100,height:50},[other],bounds,{tolerance:3,excludeIds:['other']});near(snapped.rect.x,198);
snapped=snapRectangle({x:100,y:100,width:198,height:50},[other],bounds,{mode:'resize',handle:'e',tolerance:3});near(snapped.rect.width,200);near(snapped.rect.x,100);
snapped=snapRectangle({x:402,y:200,width:198,height:50},[other],bounds,{mode:'draw',handle:'nw',tolerance:3});near(snapped.rect.x,400);near(snapped.rect.width,200);
const locked={x:100,y:100,width:100,height:50,boxConstraints:{sizeLocked:true}};
snapped=snapRectangle({...locked,x:80,width:120},[other],bounds,{mode:'resize',handle:'w',original:locked,tolerance:6});assert.deepEqual(snapped.rect,locked);
const ratio={x:100,y:100,width:100,height:50,boxConstraints:{aspectLocked:true}};
const ratioProposed={...ratio,...resizeBox(ratio,'e',98,0,bounds,1)};
snapped=snapRectangle(ratioProposed,[other],bounds,{mode:'resize',handle:'e',original:ratio,tolerance:3});near(snapped.rect.width,200);near(snapped.rect.height,100);near(snapped.rect.y,75);

let seed=793, cases=0;
const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/2**32;};
for(let index=0;index<1000;index++){
  const rect=Object.freeze({id:'moving',x:random()*800,y:random()*500,width:20+random()*170,height:20+random()*170});
  const refs=Array.from({length:5},(_,id)=>({id,x:random()*800,y:random()*500,width:20+random()*170,height:20+random()*170}));
  const result=snapRectangle(rect,refs,bounds,{tolerance:8});
  assert.equal(result.rect.width,rect.width);assert.equal(result.rect.height,rect.height);assert(result.rect.x>=-1e-6&&result.rect.y>=-1e-6);
  assert(result.rect.x+result.rect.width<=1000.000001&&result.rect.y+result.rect.height<=700.000001);
  assert(Math.abs(result.rect.x-rect.x)<=8.000001&&Math.abs(result.rect.y-rect.y)<=8.000001);
  for(const guide of result.guides){assert(Number.isFinite(guide.value)&&Number.isFinite(guide.from)&&Number.isFinite(guide.to));}
  cases++;
}
for(const handle of ['nw','ne','sw','se','n','s','w','e'])for(let index=0;index<30;index++){
  const original=Object.freeze({id:'resizing',x:200,y:200,width:200,height:100,boxConstraints:Object.freeze({aspectLocked:true})});
  const proposed={...original,...resizeBox(original,handle,(random()-.5)*600,(random()-.5)*600,bounds,1)};
  const refs=Array.from({length:5},(_,id)=>({id,x:random()*800,y:random()*500,width:20+random()*170,height:20+random()*170}));
  const result=snapRectangle(proposed,refs,bounds,{mode:'resize',handle,original,tolerance:10});
  near(result.rect.width/result.rect.height,2);assert(result.rect.x>=-1e-6&&result.rect.y>=-1e-6);
  assert(result.rect.x+result.rect.width<=1000.000001&&result.rect.y+result.rect.height<=700.000001);cases++;
}
console.log(`PASS align/distribute positions, metadata and bounds; snap exclusions, move/resize/draw, size/aspect locks; ${cases} deterministic geometry cases`);
