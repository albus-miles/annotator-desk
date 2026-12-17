import {sharedLocation,archiveName} from '../src/export.js';
import assert from 'node:assert/strict';
import { duplicateInstruction } from '../src/duplicate.js';
import { intentInstruction } from '../src/intent.js';
import { collectCards } from '../pages/card-list.js';

const fixture = {
  groupId:'region-2', nextGroupId:3,
  screenshots:[{id:'a',width:400,height:300},{id:'b',width:300,height:300}],
  shapes:[
    {screenshotId:'a',groupId:'region-1',x:0,y:220,width:150,height:80,moveRole:'source'},
    {screenshotId:'b',groupId:'region-1',x:220,y:30,width:80,height:50,moveRole:'destination'},
    {screenshotId:'a',groupId:'region-3',x:2,y:4,width:150,height:25},
    {screenshotId:'a',groupId:'region-2',x:275,y:120,width:110,height:45,moveRole:'source'},
    {screenshotId:'b',groupId:'region-2',x:30,y:130,width:110,height:45,moveRole:'destination',boxConstraints:{aspectLocked:true}}
  ],
  options:{
    'region-1':{ changeId:'together', grid:{columns:4,rows:1} },
    'region-2':{ changeId:'together', grid:{columns:4,rows:1} },
    'region-3':{ changeId:'region-3' }
  },
  comments:{'region-1':'Keep alignment','region-2':'Keep alignment','region-3':'Separate'}
};
const original=structuredClone(fixture);
const rows=collectCards(fixture.shapes,fixture.options);
assert.equal(rows.length,2);
assert.deepEqual(rows[0].numbers,[1,3]);
assert.deepEqual(rows[0].boxIndices,[0,1,3,4]);
const copy=duplicateInstruction(fixture);
assert.equal(copy.changeId,'region-4');
assert.equal(copy.nextGroupId,6);
assert.deepEqual(copy.copies.map(shape=>shape.groupId),['region-4','region-4','region-5','region-5']);
assert.deepEqual(copy.copies.map(shape=>[shape.x,shape.y]),[[15,200],[200,50],[290,100],[10,150]]);
assert(copy.copies[3].boxConstraints.aspectLocked);
assert.equal(copy.copiedComments['region-5'],'Keep alignment');
assert.equal(copy.copiedOptions['region-5'].changeId,copy.changeId);
copy.copiedOptions[copy.changeId].grid.columns=2;
copy.copies[3].boxConstraints.aspectLocked=false;
assert.deepEqual(fixture,original);
const both=collectCards([...fixture.shapes,...copy.copies],{...fixture.options,...copy.copiedOptions});
assert.equal(both.length,3);
assert.throws(()=>duplicateInstruction({...fixture, groupId:'missing'}),/Select/);
assert.throws(()=>duplicateInstruction({...fixture,screenshots:[]}),/Open each/);
console.log('PASS linked groups, Move roles, independent copies, source boundaries and ID allocation');


assert.equal(intentInstruction({type:'add',text:'Add a date range picker.'}),'Add a date range picker.');
assert.equal(intentInstruction({type:'add',text:'a date range picker.'}),'Add a date range picker in the marked area.');
assert.equal(intentInstruction({type:'replace',text:'Replace this with the total.'}),'Replace this with the total.');

assert.equal(sharedLocation('https://example.org/shop?query=private#page'),'https://example.org/shop');
assert.equal(sharedLocation('file:///example/test.png'),'');
assert.equal(sharedLocation('about:blank'),'');
assert.equal(archiveName('temp/reviews/file.zip'),'file.zip');
assert.equal(archiveName('temp\\reviews\\file.zip'),'file.zip');
console.log('PASS portable filenames and reduced URL metadata');
