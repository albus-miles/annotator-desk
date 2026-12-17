export function renderProposed(base,state,target=null){
  const canvas=target||document.createElement('canvas');if(canvas.width!==base.width)canvas.width=base.width;if(canvas.height!==base.height)canvas.height=base.height;const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(base,0,0);
  for(const mask of state.masks||[]){ctx.fillStyle=/^#[0-9a-f]{6}$/i.test(mask.fill)?mask.fill:'#ffffff';ctx.fillRect(mask.x,mask.y,mask.width,mask.height);}
  for(const piece of state.pieces||[]){
    if(piece.hidden)continue;const r=piece.source;
    if(![r?.x,r?.y,r?.width,r?.height,piece.x,piece.y,piece.width,piece.height].every(Number.isFinite)||r.width<=0||r.height<=0||piece.width<=0||piece.height<=0)continue;
    ctx.drawImage(base,r.x,r.y,r.width,r.height,piece.x,piece.y,piece.width,piece.height);
  }
  return canvas;
}
function heading(ctx,text,x,width){ctx.fillStyle='#101522';ctx.fillRect(x,0,width,40);ctx.fillStyle='#f1f3ff';ctx.font='600 18px Segoe UI,Arial,sans-serif';ctx.textBaseline='middle';ctx.fillText(text,x+14,20,width-28);}
function sizedCanvas(width,height){if(width>32760||height>32760||width*height>200000000)throw new Error('This comparison is too large to export as one image. Use smaller sections.');const c=document.createElement('canvas');c.width=width;c.height=height;return c;}
export function renderLabeledProposal(base,state){const proposed=renderProposed(base,state),canvas=sizedCanvas(Math.max(320,base.width),base.height+40);const ctx=canvas.getContext('2d');ctx.fillStyle='#252b3c';ctx.fillRect(0,0,canvas.width,canvas.height);heading(ctx,'Proposed layout — manual mockup',0,canvas.width);ctx.drawImage(proposed,0,40);return canvas;}
export function renderMockupPair(base,state,{originalRole='captured'}={}){const proposed=renderProposed(base,state),column=Math.max(320,base.width),canvas=sizedCanvas(column*2+20,base.height+40);const ctx=canvas.getContext('2d');ctx.fillStyle='#252b3c';ctx.fillRect(0,0,canvas.width,canvas.height);heading(ctx,originalRole==='proposed'?'Source proposed mockup':'Original capture',0,column);heading(ctx,'Proposed layout — manual mockup',column+20,column);ctx.drawImage(base,0,40);ctx.drawImage(proposed,column+20,40);return canvas;}
export function renderReviewPair(original,updated,{originalName='',updatedName='',originalRole='captured',updatedRole='captured',references=[]}={}){const left=Math.max(320,original.width),right=Math.max(320,updated.width),canvas=sizedCanvas(left+right+20,Math.max(original.height,updated.height)+40),ctx=canvas.getContext('2d');ctx.fillStyle='#252b3c';ctx.fillRect(0,0,canvas.width,canvas.height);heading(ctx,`${originalRole==='proposed'?'Source proposed mockup':'Original'}${references.length?' (reference boxes)':''} — ${originalName}`,0,left);heading(ctx,`${updatedRole==='proposed'?'Proposed mockup':'Updated capture'} — ${updatedName}`,left+20,right);ctx.drawImage(original,0,40);ctx.drawImage(updated,left+20,40);
  ctx.save();ctx.beginPath();ctx.rect(0,40,original.width,original.height);ctx.clip();const scale=Math.max(1,Math.min(original.width,original.height)/720);
  for(const ref of references){ctx.strokeStyle=ref.color;ctx.lineWidth=2*scale;ctx.setLineDash([8*scale,5*scale]);ctx.strokeRect(ref.x,ref.y+40,ref.width,ref.height);ctx.setLineDash([]);ctx.fillStyle=ref.color;ctx.fillRect(ref.x,Math.max(40,ref.y+40-20*scale),Math.max(24,String(ref.number).length*8+10)*scale,20*scale);ctx.fillStyle='#fff';ctx.font=`bold ${13*scale}px sans-serif`;ctx.textBaseline='middle';ctx.fillText(String(ref.number),ref.x+6*scale,Math.max(40,ref.y+40-20*scale)+10*scale);}
  ctx.restore();return canvas;
}
