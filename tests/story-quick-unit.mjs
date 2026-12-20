import assert from 'node:assert/strict';
import { appendQuickInstruction,QUICK_INSTRUCTIONS } from '../src/quick-instructions.js';
import { intentInstruction } from '../src/intent.js';
for(const key of Object.keys(QUICK_INSTRUCTIONS)){
 const value=appendQuickInstruction('Keep my words.',key);assert(value.startsWith('Keep my words.\n'));assert(value.includes(QUICK_INSTRUCTIONS[key].text));assert.equal(appendQuickInstruction(value,key),value);
}
assert.equal(appendQuickInstruction('','line'),QUICK_INSTRUCTIONS.line.text);
assert.throws(()=>appendQuickInstruction('a'.repeat(1999),'line'),/full/);
assert.match(intentInstruction({type:'navigate',text:'Use this screen after clicking.',options:{destinationLabel:'Screenshot 2 — Settings'}}),/Click the marked control to open Screenshot 2 — Settings.*Use this screen/);
console.log('PASS quick instruction preservation/dedup/length and named navigation instructions');
