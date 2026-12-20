// This function is injected into Chrome's isolated world. It never replaces the
// page or reads form values; its transparent shield receives selection clicks.
export async function elementPickerStep(phase, token) {
  const key = '__annotatorElementPicker';
  const previous = globalThis[key];
  if (phase !== 'start') {
    if (!previous || previous.token !== token) return null;
    if (phase === 'cancel' || phase === 'clear') { previous.cancel(); return null; }
    if (phase === 'measure') return previous.measure();
    return null;
  }
  if(document.hidden)return{cancelled:true};
  previous?.cancel();
  const originalFocus = document.activeElement;
  const originalSelection = originalFocus && typeof originalFocus.selectionStart === 'number'
    ? [originalFocus.selectionStart, originalFocus.selectionEnd, originalFocus.selectionDirection] : null;
  const startedUrl = location.href;
  const host = document.createElement('div');
  host.dataset.annotatorElementPicker = token;
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;';
  const shadow = host.attachShadow({ mode: 'open' });
  const shield = document.createElement('div'); shield.dataset.pickerShield = '';
  shield.style.cssText = 'position:fixed;inset:0;pointer-events:auto;cursor:crosshair;background:transparent;';
  const outline = document.createElement('div'); outline.dataset.pickerOutline = '';
  outline.style.cssText = 'position:fixed;pointer-events:none;box-sizing:border-box;border:2px solid #ff714e;background:rgba(255,113,78,.07);display:none;';
  const controls = document.createElement('div'); controls.dataset.pickerControls = '';
  controls.style.cssText = 'position:fixed;bottom:12px;left:12px;pointer-events:auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:10px 12px;background:#191a1e;color:#f0f3ff;border:1px solid #484a53;border-radius:10px;box-shadow:0 8px 30px #0008;font:13px Segoe UI,Arial,sans-serif;';
  controls.setAttribute('role','dialog'); controls.setAttribute('aria-label','Annotator Desk element selection');
  const status = document.createElement('span'); status.dataset.pickerStatus = ''; status.textContent = 'Click an element, then Capture';
  status.style.cssText = 'max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  controls.append(status);
  const buttons = new Map();
  for (const [action, text] of [['parent','Parent'],['child','Child'],['capture','Capture element'],['move','Move controls'],['cancel','Cancel']]) {
    const button = document.createElement('button'); button.type='button'; button.textContent=text; button.dataset.pickerAction=action;
    button.style.cssText='all:initial;box-sizing:border-box;padding:7px 10px;cursor:pointer;font:600 12px Segoe UI,Arial,sans-serif;border:1px solid #484a53;border-radius:5px;background:#2c2e34;color:#f0f3ff;';
    if(action==='capture')Object.assign(button.style,{background:'#ff794f',color:'#20140e',borderColor:'#ff794f'});
    button.addEventListener('focus',()=>button.style.outline='2px solid #ff976f');
    button.addEventListener('blur',()=>button.style.outline='none');
    controls.append(button); buttons.set(action,button);
  }
  shadow.append(shield,outline,controls); document.documentElement.append(host);
  let target=null, pinned=false, done=false, released=false, parentTrail=[], top=false, resolveSelection;
  const completion=new Promise(resolve=>resolveSelection=resolve);
  const listeners=[];
  const listen=(type,handler,options=true)=>{window.addEventListener(type,handler,options);listeners.push([type,handler,options]);};
  const clippedRect=element=>{
    if(!element?.isConnected)return null;
    const r=element.getBoundingClientRect(),visibleWidth=Math.min(innerWidth,document.documentElement.clientWidth||innerWidth),visibleHeight=Math.min(innerHeight,document.documentElement.clientHeight||innerHeight);
    const x=Math.max(0,r.left),y=Math.max(0,r.top),right=Math.min(visibleWidth,r.right),bottom=Math.min(visibleHeight,r.bottom);
    return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;
  };
  const measure=()=>{
    const rect=clippedRect(target);
    if(!rect || location.href!==startedUrl)return null;
    return { rect,url:location.href,pageTitle:document.title||'Untitled page',viewport:{width:innerWidth,height:innerHeight},
      scroll:{x:scrollX,y:scrollY},devicePixelRatio,context:{tag:target.tagName.toLowerCase(),label:String(target.getAttribute('aria-label')||target.getAttribute('alt')||'').slice(0,160)} };
  };
  const update=()=>{
    const rect=clippedRect(target);
    outline.style.display=rect?'block':'none';
    if(rect)Object.assign(outline.style,{left:`${rect.x}px`,top:`${rect.y}px`,width:`${rect.width}px`,height:`${rect.height}px`});
    status.textContent=rect?`${pinned?'Selected':'Hover'} ${target.tagName.toLowerCase()} · ${Math.round(rect.width)} × ${Math.round(rect.height)} px`:'Click an element, then Capture';
    for(const [action,button]of buttons){
      button.disabled=action==='capture'?!rect:action==='parent'?!target?.parentElement:action==='child'?!target||![...target.children].some(child=>clippedRect(child)):false;
      button.style.opacity=button.disabled?'.4':'1';
    }
  };
  const atPoint=(x,y)=>{
    shield.style.pointerEvents='none';
    let element=document.elementFromPoint(x,y);
    for(let depth=0;element?.shadowRoot&&depth<12;depth++){
      const nested=element.shadowRoot.elementFromPoint(x,y);if(!nested||nested===element)break;element=nested;
    }
    shield.style.pointerEvents='auto';
    return element&&element!==host&&!host.contains(element)&&!shadow.contains(element)?element:null;
  };
  const removeUi=()=>{
    if(released)return;released=true;
    clearTimeout(timeout);clearInterval(watchdog);
    for(const [type,handler,options]of listeners)window.removeEventListener(type,handler,options);
    host.remove();
    if(originalFocus?.isConnected){
      originalFocus.focus({preventScroll:true});
      if(originalSelection)try{originalFocus.setSelectionRange(...originalSelection);}catch{}
    }
  };
  const cancel=()=>{
    removeUi();clearTimeout(retention);
    if(globalThis[key]?.token===token)delete globalThis[key];
    if(!done){done=true;resolveSelection({cancelled:true});}
  };
  let retention;
  const finish=async()=>{
    if(done)return;
    const selected=measure();if(!selected){cancel();return;}
    done=true;removeUi();
    // No selector paint is allowed into the screenshot.
    await Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),new Promise(resolve=>setTimeout(resolve,300))]);
    retention=setTimeout(cancel,15000);
    resolveSelection({selected:true});
  };
  const activate=action=>{
    if(buttons.get(action)?.disabled)return;
    if(action==='cancel'){cancel();return;}
    if(action==='capture'){void finish();return;}
    if(action==='move'){top=!top;controls.style.top=top?'12px':'auto';controls.style.bottom=top?'auto':'12px';return;}
    if(action==='parent'&&target?.parentElement){parentTrail.push(target);target=target.parentElement;pinned=true;}
    if(action==='child'&&target){const prior=parentTrail.at(-1);target=prior?.parentElement===target?parentTrail.pop():[...target.children].find(child=>clippedRect(child))||target;pinned=true;}
    update();
  };
  const intercept=event=>{
    if(!event.isTrusted)return;
    const control=event.composedPath().find(node=>[...buttons.values()].includes(node));
    const action=control?.dataset.pickerAction;
    event.preventDefault();event.stopImmediatePropagation();
    if(action){if(event.type==='pointerdown')buttons.get(action)?.focus({preventScroll:true});if(event.type==='click')activate(action);return;}
    if(event.composedPath().includes(controls))return;
    if(event.type==='click'){const element=atPoint(event.clientX,event.clientY);if(element){target=element;pinned=true;parentTrail=[];update();}}
  };
  const move=event=>{
    if(!event.isTrusted||pinned||event.composedPath().includes(controls))return;
    target=atPoint(event.clientX,event.clientY);parentTrail=[];update();
  };
  for(const type of ['pointerdown','pointerup','mousedown','mouseup','click','dblclick','auxclick','contextmenu','touchstart','touchend'])listen(type,intercept,{capture:true,passive:false});
  listen('pointermove',move);listen('scroll',update);listen('resize',update);listen('pagehide',cancel);
  listen('visibilitychange',()=>{if(document.hidden)cancel();});
  const timeout=setTimeout(cancel,120000),watchdog=setInterval(()=>{if(!host.isConnected||location.href!==startedUrl)cancel();},400);
  globalThis[key]={token,cancel,measure};update();buttons.get('cancel').focus({preventScroll:true});
  return completion;
}

export async function captureSelectedElement(tab) {
  if(!tab?.id||!tab.windowId)throw new Error('No active browser tab is available.');
  const token=crypto.randomUUID();let switched=false;
  const run=async phase=>{
    const [reply]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:elementPickerStep,args:[phase,token]});
    return reply?.result;
  };
  const deactivate=info=>{if(info.windowId===tab.windowId&&info.tabId!==tab.id){switched=true;void run('cancel').catch(()=>{});}};
  chrome.tabs.onActivated.addListener(deactivate);
  try{
    const started=await run('start');if(!started||started.cancelled||switched)return null;
    const before=await run('measure'),current=await chrome.tabs.get(tab.id);
    if(!before||!current.active||current.windowId!==tab.windowId)throw new Error('The selected element is no longer available. Select it again.');
    const dataUrl=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
    const after=await run('measure'),last=await chrome.tabs.get(tab.id);
    if(switched||!last.active||!after||before.url!==after.url||['width','height'].some(key=>before.viewport[key]!==after.viewport[key])||['x','y'].some(key=>before.scroll[key]!==after.scroll[key])||['x','y','width','height'].some(key=>Math.abs(before.rect[key]-after.rect[key])>.25))throw new Error('The page changed during element capture. Try again without scrolling or switching tabs.');
    const bitmap=await createImageBitmap(await(await fetch(dataUrl)).blob());
    const sx=bitmap.width/before.viewport.width,sy=bitmap.height/before.viewport.height;
    const initialSelection={x:before.rect.x*sx,y:before.rect.y*sy,width:before.rect.width*sx,height:before.rect.height*sy};bitmap.close();
    return{dataUrl,metadata:{url:before.url,pageTitle:before.pageTitle,viewport:before.viewport,scroll:before.scroll,devicePixelRatio:before.devicePixelRatio,initialSelection,initialSelectionContext:before.context}};
  }finally{chrome.tabs.onActivated.removeListener(deactivate);await run('clear').catch(()=>{});}
}
