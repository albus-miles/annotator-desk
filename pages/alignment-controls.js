import { alignRectangles, distributeRectangles } from '../src/alignment.js';

// The owner applies returned geometry and records one annotation history entry.
export function createAlignmentControls({ container, getSelection, getBounds, onCommit, onSnapChange=()=>{}, initialSnap=true }) {
  const element=document.createElement('details');element.className='alignment-controls';
  const summary=document.createElement('summary');summary.className='toolbar-button';summary.textContent='Align & snap';
  summary.setAttribute('aria-label','Alignment and snapping');element.append(summary);
  const menu=document.createElement('div');menu.className='alignment-menu';
  const label=document.createElement('label');label.className='alignment-snap-toggle';
  const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=initialSnap;toggle.setAttribute('aria-label','Snap boxes to guides');
  label.append(toggle,document.createTextNode('Snap to guides'));menu.append(label);
  toggle.addEventListener('change',()=>onSnapChange(toggle.checked));
  const actions=document.createElement('div');actions.className='alignment-actions';
  const buttons=[];
  for (const [action,text] of [['left','Align left'],['center','Center horizontally'],['right','Align right'],['top','Align top'],['middle','Center vertically'],['bottom','Align bottom'],['horizontal','Distribute horizontally'],['vertical','Distribute vertically']]) {
    const button=document.createElement('button');button.type='button';button.className='redraw-button';button.textContent=text;
    button.addEventListener('click',()=>{
      const selection=getSelection(),bounds=getBounds();
      const result=['horizontal','vertical'].includes(action)?distributeRectangles(selection,action,bounds):alignRectangles(selection,action,bounds);
      onCommit(result,action);refresh();
    });actions.append(button);buttons.push({button,action});
  }
  menu.append(actions);
  const hint=document.createElement('p');hint.className='alignment-hint';hint.textContent='Select boxes to align them. One box aligns to the screenshot; multiple boxes align to their outer bounds. Equal spacing needs three boxes.';menu.append(hint);
  element.append(menu);container?.append(element);
  function refresh(){
    const selection=getSelection()||[],count=selection.length;
    for(const {button,action} of buttons)button.disabled=count<(['horizontal','vertical'].includes(action)?3:1);
  }
  refresh();
  return {element,refresh,get enabled(){return toggle.checked;},set enabled(value){toggle.checked=!!value;onSnapChange(toggle.checked);}};
}
