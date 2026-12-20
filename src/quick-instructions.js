export const QUICK_INSTRUCTIONS=Object.freeze({
  larger:{label:'Larger text',text:'Increase the text size within the marked area.'},
  padding:{label:'More padding',text:'Increase the padding inside the marked area.'},
  line:{label:'One line',text:'Keep the marked contents on one line.'},
  center:{label:'Center content',text:'Center the marked contents horizontally within the area.'}
});
export function appendQuickInstruction(existing,key){
  const action=QUICK_INSTRUCTIONS[key];if(!action)throw new Error('Unknown quick instruction.');
  const text=String(existing||'');if(text.includes(action.text))return text;
  const next=text.trim()?text+(text.endsWith('\n')?'':'\n')+action.text:action.text;
  if(next.length>2000)throw new Error('This instruction is full. Shorten it before adding another change.');
  return next;
}
