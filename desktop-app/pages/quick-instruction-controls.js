import { QUICK_INSTRUCTIONS } from '../src/quick-instructions.js';
export function appendQuickInstructionControls(card,{number,onApply}){
  const details=document.createElement('details');details.className='quick-instructions';
  const summary=document.createElement('summary');summary.textContent='Quick instruction';details.append(summary);
  const actions=document.createElement('div');actions.className='quick-instruction-actions';
  for(const[key,action]of Object.entries(QUICK_INSTRUCTIONS)){
    const button=document.createElement('button');button.type='button';button.className='redraw-button';button.textContent=action.label;
    button.setAttribute('aria-label',`${action.label} for box ${number}`);button.addEventListener('click',()=>onApply(key));actions.append(button);
  }
  details.addEventListener('toggle', () => {
    if (!details.open || !details.isConnected) return;
    const panel = card.closest('.panel-scroll')?.getBoundingClientRect();
    const button = summary.getBoundingClientRect();
    if (!panel) return;
    const height = actions.offsetHeight + 8;
    const above = panel.bottom - button.bottom < height && button.top - panel.top >= height;
    details.classList.toggle('above',above);
    actions.scrollIntoView({block:'nearest',inline:'nearest'});
  });
  details.append(actions);(card.querySelector('.intent-controls')||card).append(details);return details;
}
