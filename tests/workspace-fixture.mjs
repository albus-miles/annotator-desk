// Only synthetic content. Runs inside a test page with an isolated profile.
export async function seedWorkspace({ count = 4, shotCount = 3, withLists = false, id = 'desk' } = {}) {
  const db = await import('../src/db.js');
  const drafts = await import('../src/editor-drafts.js');
  const capturedAt = '2026-12-09T17:42:00Z';
  const image = async (index) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1440; canvas.height = 900;
    const ctx = canvas.getContext('2d');
    const accent = ['#305c49','#315794','#8a463a'][index%3];
    const text = (label,x,y,size=18,bold=500,fill='#28312f') => {
      ctx.fillStyle = fill;
      ctx.font = bold+' '+size+'px "Segoe UI", sans-serif';
      ctx.fillText(label,x,y);
    };
    const rect = (x,y,w,h,fill,r=0) => {
      ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fillStyle=fill; ctx.fill();
    };
    rect(0,0,1440,900,'#f5f6f1'); rect(0,0,1440,90,'#ffffff');
    rect(58,28,34,34,accent,10); text('D',66,53,24,700,'#fff');text('Demo shop',104,55,26,680);
    ['Overview','Orders','Customers','Settings'].forEach((label,i)=>text(label,425+i*158,53,18,620,i===index?accent:'#737873'));
    rect(425+index%4*158,86,78,4,accent);
    rect(1300,25,78,41,'#edf1eb',21); text('JD',1326,51,16,700,accent);
    const name = ['Overview','Orders','Customers','Inventory'][index%4];
    text(name,64,183,44,640);text('December 2026',64,219,19,450,'#5a6862');
    rect(1170,153,203,55,accent,12); text('Export report',1211,188,18,600,'#fff');
    ['Gross sales','Orders','Returning customers'].forEach((label,i)=>{
      const x=64+445*i;
      rect(x,262,421,163,'#fff',18);text(label,x+28,309,19,500,'#5a6862');text(['$62,410','1,829','46.8%'][i],x+28,372,42,640);
      rect(x+298,336,92,42,'#ebf4ee',22);text(['+ 14%','+ 22%','+ 8%'][i],x+316,363,17,650,accent);
    });
    rect(64,454,856,388,'#fff',18);text('Sales by week',96,506,24,620);
    for(let i=0;i<5;i++){
      const y=566+i*50; rect(172,y,700,1,'#e8ebe7'); text(['$20k','$15k','$10k','$5k','0'][i],97,y+4,15,500,'#738078');
    }
    [84,109,68,143,127,164,117,108,125,178,197,161].forEach((h,i)=>{
      rect(187+i*57,766-h,32,h,i===10?'#dfa855':accent,5);
      if(i%3===0)text(['Sep','Oct','Nov','Dec'][i/3],187+i*57,803,16,500,'#738078');
    });
    rect(948,454,428,388,'#fff',18);text('Top products',979,506,24,620);
    ['Field journal','Canvas tote','Weekly planner','Desk mat'].forEach((name,i)=>{
      const y=542+i*69; rect(979,y,50,50,['#ebdfc5','#e3ebdc','#e2e8f2','#f4e2d9'][i],10);
      rect(995,y+10,19,30,accent,3);text(name,1049,y+32,18,580);text(['412','348','297','105'][i],1302,y+32,18,590);
    });
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    return {id:id+'-screen-'+index,name,pageTitle:'Demo shop · '+name, url:'https://example.org/reports/'+name.toLowerCase(),
      width:canvas.width,height:canvas.height,originalBlob:blob,baseBlob:blob,annotatedBlob:blob,capturedAt,devicePixelRatio:1};
  };
  const screenshots = await Promise.all(Array.from({ length:shotCount },(_,i)=>image(i)));
  if (withLists) for (const name of ['Checkout','Mobile','Release review']) await db.createSession(name);
  const list = await db.createSession('Demo shop');
  const capture = {...screenshots[0],id,initialScreenshots:screenshots,sessionId:list.id};
  const shapes=[], comments={}, regionOptions={};
  const specs=[
    [1152,138,242,84,'Move the export button beside the date range.'],
    [945,451,434,395,'Show revenue next to units sold.'],
    [46,245,448,198,'Compare sales against the previous month.'],
    [216,155,296,90,'Add a date range picker.','add',1],
  ];
  for (let i=0;i<count;i++) {
    const groupId='region-'+(i+1);
    const [x,y,width,height,instruction,action,shot=0] = count<=4 ? specs[i] :
      [46+i%10*136,40+Math.floor(i/10)%8*105,98,66,'Review spacing for item '+(i+1)+'.'];
    shapes.push({ type:'region', groupId, x,y,width,height, screenshotId:screenshots[shot%shotCount].id,
      treatment:'outline', ...(action ? {action} : {}) });
    comments[groupId]=instruction; regionOptions[groupId]={ changeId:groupId };
  }
  await db.saveCapture(capture);
  await drafts.saveEditorDraft(id, { capture, targetListId:list.id, generalComment:'',
    state:{ screenshots, activeScreenshotId:screenshots[0].id, shapes, comments, regionOptions,
      moveDraft:null,moveOptions:{},repeatDraft:null,selectedShapeIndices:count?[0]:[],currentTool:'select',currentTreatment:'outline',nextGroupId:count+1 } });
  if (withLists) {
    for (const [i, shot] of screenshots.entries()) {
      const {id:shotId,...meta}=shot;
      await db.saveNote({...meta,sessionId:list.id,comment:specs[i%4][4],annotations:[],comments:[],
        screenshots:i ? [shot] : screenshots});
    }
  }
  return {id, listId:list.id};
}
