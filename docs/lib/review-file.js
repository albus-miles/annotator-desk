// A read-only handoff. All copy is escaped and every pixel comes from the
// flattened annotation. No script, hidden source image, file path or URL.
const html = value => String(value ?? '').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[c]);

async function flattenedPng(blob) {
  if (!(blob instanceof Blob)) throw Error('Missing marked image. Reopen a copy and save it before sharing.');
  const image=await createImageBitmap(blob);
  const canvas=document.createElement('canvas');
  try {
    canvas.width=image.width;
    canvas.height=image.height;
    const context=canvas.getContext('2d');
    context.drawImage(image,0,0);
    const data=canvas.toDataURL('image/png');
    if (!data.startsWith('data:image/png;base64,')) throw Error('The marked image is too large.');
    return data;
  } finally { image.close(); canvas.width=canvas.height=1; }
}

const style = `
:root {color-scheme:light;font:16px/1.55 system-ui,sans-serif;color:#202126;background:#f5f4f0}
body {margin:0} header {display:flex;align-items:center;justify-content:space-between;gap:16px;background:#191a1e;color:white;padding:14px max(18px,4vw)}
strong {display:flex;align-items:center;gap:10px;font-size:18px;letter-spacing:-.04em}
strong:before{content:"";width:20px;height:20px;border-radius:6px;background:#ff794f}
main {max-width:1500px;margin:auto;padding:20px 4vw 44px}h1{font-size:clamp(26px,4vw,42px);margin:0;letter-spacing:-.04em}
nav{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 28px}a{color:inherit;background:white;border:1px solid #cac9c6;border-radius:8px;padding:6px 12px;text-decoration:none}
article{padding:clamp(14px,2.3vw,34px);margin-bottom:20px;background:white;border-radius:16px;border:1px solid #d9d8d6}
article:target{outline:2px solid #ed6a43}h2{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 12px;font-size:19px}
h2 a,figcaption{font-size:13px;font-weight:540;color:#515460}p{margin:0 0 14px;white-space:pre-wrap}
h1,p,figcaption{overflow-wrap:anywhere}figure{margin:20px 0 0;break-inside:avoid}figcaption{margin-bottom:7px}
input{position:absolute;width:1px;height:1px;opacity:0}label{display:block;border-radius:6px;border:1px solid #d9d8d6;overflow:auto;cursor:zoom-in;max-height:83vh;background:#fafafa}
img{display:block;max-width:100%;height:auto;margin:auto}input:checked+label{cursor:zoom-out}input:checked+label img{max-width:none}
input:focus-visible+label{outline:3px solid #b83915}
@media print{nav,h2 a,input{display:none}article,main{padding:0;border:0}article+article{break-before:page}label{max-height:none;overflow:visible}img,input:checked+label img{max-width:100%;max-height:75vh}}
`;

export async function buildReviewFile(list,notes) {
  if (!notes.length) throw Error('Add an item before exporting.');
  const parts=[
    '<!doctype html><html lang="en"><head><meta charset="UTF-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">',
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>'+html(list.name)+' · Annotator Desk</title><style>'+style+'</style></head>',
    '<body><header id="top"><strong>Annotator Desk</strong><span>Screenshot review</span></header><main><h1>'+html(list.name)+'</h1><nav aria-label="Items">',
    ...notes.map((_,i)=>'<a href="#item-'+(i+1)+'">Item '+(i+1)+'</a>'),'</nav>'
  ];
  let total=0;
  for(const [index,note] of notes.entries()){
    const n=index+1;
    const shots=note.screenshots?.length?note.screenshots:[note];
    parts.push('<article id="item-'+n+'"><h2>Item '+n+'<a href="#top">Back to top</a></h2><p>'+html(note.comment||note.generalComment)+'</p>');
    for(const [s,shot] of shots.entries()){
      const png=await flattenedPng(shot.annotatedBlob);
      total+=png.length;
      if(total>240*1024*1024)throw Error('Review too large. Split these items into smaller lists.');
      const id='screen-'+n+'-'+(s+1);
      const label='Screenshot '+(s+1)+(shot.name?' · '+shot.name:'')+(shot.imageRole==='proposed'?' · Proposed layout':'');
      parts.push('<figure><figcaption>'+html(label)+'</figcaption><input id="'+id+'" type="checkbox" aria-label="Toggle full size for '+html(label)+'">',
        '<label for="'+id+'"><img loading="lazy" alt="'+html(label)+'" src="',png,'"></label></figure>');
    }
    parts.push('</article>');
  }
  parts.push('</main></body></html>');
  return new Blob(parts,{type:'text/html;charset=utf-8'});
}
