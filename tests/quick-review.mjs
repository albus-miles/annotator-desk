import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';

export async function checkQuickReview(browser,url,output){
  const page=await browser.newPage({viewport:{width:1440,height:950},hasTouch:true,acceptDownloads:true});
  page.setDefaultTimeout(8500);
  const errors=[],requests=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',line=>{if(line.type()==='error')errors.push(line.text());});
  page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url());});
  page.on('response',response=>{if(response.status()>=400)errors.push(response.status()+' '+response.url());});
  try{
    await page.goto(url);
    const bytes=Buffer.from(await page.locator('#postcard').evaluate(el=>el.toDataURL().split(',')[1]),'base64');
    await page.click('#quick');
    await page.locator('#paper').waitFor();
    await page.waitForFunction(()=>document.querySelector('#image').width>0&&document.querySelector('#hint').textContent);
    await page.evaluate(()=>document.fonts.ready);
    const paper=page.locator('#paper'),count=async n=>assert.equal(await page.locator('#notes li').count(),n);
    for(const width of [1440,1024,900,761,760,550,390,360,320]){
      await page.setViewportSize({width,height:width>760?940:800});
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.equal(overflow,0,'Quick review overflow at '+width);
      assert((await paper.boundingBox()).width>210);
      if(width===1440||width===390)await page.screenshot({path:path.join(output,'start-'+width+'.png')});
    }
    await page.setViewportSize({width:1440,height:950});
    const file={name:'unused-source-name.png',mimeType:'image/png',buffer:bytes};
    const pick=input=>page.setInputFiles('#file',input);
    await page.waitForLoadState('networkidle');
    const baseline=requests.length;
    await pick({name:'not-a-photo.png',mimeType:'image/png',buffer:Buffer.from('unrecognized')});
    await page.waitForFunction(()=>document.querySelector('#hint').textContent.startsWith('Choose a PNG'));
    await pick(file);
    await page.waitForFunction(()=>document.querySelector('#kind').textContent==='1100 × 720'&&!document.querySelector('#choose').disabled);
    await count(0);
    const box=async()=>await paper.boundingBox();
    const point=async(x,y)=>{
      const b=await box();return [b.x+x*b.width/1100,b.y+y*b.height/720];
    };
    const drag=async(x,y,u,v)=>{
      const start=await point(x,y),end=await point(u,v);
      await page.mouse.move(...start);await page.mouse.down();
      await page.mouse.move(...end,{steps:6});await page.mouse.up();
    };
    const note=n=>page.getByLabel('Note '+n,{exact:true});
    const tool=name=>page.click('[data-tool="'+name+'"]');
    await drag(45,527,265,603);
    await count(1);await page.click('#copyContext');
    assert(await note(1).evaluate(el=>document.activeElement===el));
    await note(1).fill('Rename the button to “Find dates”.');
    const before=await page.locator('#outline').boundingBox();
    await drag(152,560,190,560);
    const after=await page.locator('#outline').boundingBox();
    assert(after.x>before.x+8);
    const handle=await page.locator('#grip').boundingBox();
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
    await page.mouse.down();await page.mouse.move(handle.x+40,handle.y+15,{steps:3});await page.mouse.up();
    assert((await page.locator('#outline').boundingBox()).width>after.width+15);
    await page.click('#undo');
    await page.getByLabel('Find mark 1').click();
    assert(Math.abs((await page.locator('#outline').boundingBox()).width-after.width)<1);
    await tool('move');await drag(671,13,802,64);
    assert(await page.isDisabled('#save'));
    await page.click('#undo');assert(!await page.isDisabled('#save'));
    await drag(671,13,802,64);
    await page.mouse.click(...await point(912,155));
    await count(2);await note(2).fill('Move Export here.');
    await tool('remove');await drag(47,628,403,698);await count(3);
    await page.screenshot({path:path.join(output,'quick-desktop.png')});
    await page.getByLabel('Delete change 2').click();
    await count(2);assert.equal(await note(2).inputValue(),'Remove the marked item.');
    await page.click('#undo');await count(3);
    await page.click('#redo');await count(2);
    await page.click('#undo');await count(3);
    await page.click('#clear');await count(0);await page.click('#undo');await count(3);
    const special='Keep the caption “<sample> & details”.';
    await note(3).fill(special);
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        async write(items){window.imageBytes=await items[0].getType('image/png');},
        async writeText(text){window.copiedInstructions=text;}
      }});
    });
    await note(3).press('Control+Shift+Enter');
    await page.waitForFunction(()=>window.imageBytes?.size>1000);
    assert.equal(await page.evaluate(()=>window.imageBytes.type),'image/png');
    await page.click('#moreContext');
    await page.click('[data-mode=text]');
    await page.waitForFunction(()=>window.copiedInstructions);
    const content=await page.evaluate(()=>window.copiedInstructions);
    assert(content.includes(special)&&!content.includes('unused-source-name')&&content.includes('From')&&content.includes('To'));
    await page.click('#moreContext');
    const imageSave=page.waitForEvent('download');
    await page.click('[data-mode=save]');
    const pngFile=await imageSave;
    assert.equal(pngFile.suggestedFilename(),'UI-changes.png');
    await pngFile.saveAs(path.join(output,'quick.png'));
    assert.equal((await readFile(path.join(output,'quick.png'))).length,await page.evaluate(()=>window.imageBytes.size));
    const exported=async()=>{
      await page.click('#moreContext');const pending=page.waitForEvent('download');await page.click('#save');const download=await pending;
      assert.equal(download.suggestedFilename(),'Screenshot-review.html');
      const file=path.join(output,'quick-review.html');await download.saveAs(file);
      const html=await readFile(file,'utf8');
      assert(!/<script\b|https?:\/\/|unused-source-name|file:\/\//i.test(html));
      return html;
    };
    const html=await exported();
    assert(html.includes('3. Keep the caption “&lt;sample&gt; &amp; details”.'));
    assert(html.includes('2. Move Export here.')&&html.includes('1. Rename the button'));
    const reader=await browser.newPage();
    try{
      await reader.setContent(html);
      await reader.locator('img').first().evaluate(img=>img.decode());
      assert.equal(await reader.locator('img').count(),1);
      assert.equal(await reader.locator('img').first().evaluate(img=>img.naturalWidth),1100);
      assert.equal(await reader.locator('sample').count(),0);
    }finally{await reader.close();}
    await page.click('#example');await count(0);
    await page.setViewportSize({width:390,height:844});
    const imageDrop=async method=>{
      await page.evaluate(({data,method})=>{
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const transfer=new DataTransfer();
        transfer.items.add(new File([bytes],'unused-source-name.png',{type:'image/png'}));
        const event=method==='paste'?new ClipboardEvent(method,{bubbles:true,cancelable:true,clipboardData:transfer}):new DragEvent(method,{bubbles:true,cancelable:true,dataTransfer:transfer});
        document.getElementById('paper').dispatchEvent(event);
      },{data:bytes.toString('base64'),method});
      await page.waitForFunction(()=>document.querySelector('#kind').textContent!=='Example'&&!document.querySelector('#choose').disabled);
    };
    await imageDrop('drop');await page.click('#example');await imageDrop('paste');
    assert(await page.locator('#image').evaluate(el=>el.width<550),'Use a legible preview at phone widths');
    await page.touchscreen.tap(...await point(151,562));await count(1);
    await note(1).fill('Change the BPM value to 140.');
    await tool('move');
    await page.touchscreen.tap(...await point(730,47));
    await page.touchscreen.tap(...await point(900,250));await count(2);
    await note(2).fill('Move this control above the timeline.');
    await page.screenshot({path:path.join(output,'quick-mobile.png'),fullPage:true});
    await page.click('#help');assert(await page.isVisible('#guide'));await page.click('#close');
    await page.keyboard.press('r');await paper.press('Enter');await count(3);
    await paper.press('ArrowRight');await paper.press('Alt+ArrowRight');
    await paper.press('Control+z');
    const mobileFile=await exported();
    assert(mobileFile.includes('BPM value to 140.'));
    const png=Buffer.from(mobileFile.match(/data:image\/png;base64,([^"]+)/)[1],'base64');
    assert.equal(png.readUInt32BE(16),1100,'Mobile exports preserve the source resolution');
    assert.equal(png.readUInt32BE(20),720);
    assert.deepEqual(requests.slice(baseline),[],'No requests while editing or saving');
    assert.deepEqual(errors,[]);
    console.log('PASS Quick review on nine widths, touch, keyboard, file, drop, paste, move, resize, undo, offline export and no extra requests');
  }finally{await page.close();}
}
