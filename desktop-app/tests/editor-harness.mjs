import { _electron as electron } from 'playwright';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir,writeFile } from 'node:fs/promises';

const toolbarSelectors={
  'Undo':'#undoButton','Redo':'#redoButton','Clear all':'#clearButton','Delete':'#deleteSelectedButton','Group':'#groupButton',
  'Select':'button[data-tool="select"]','Box':'button[data-tool="rectangle"]','Move':'button[data-tool="move"]','Remove':'button[data-tool="remove"]','Crop':'button[data-tool="crop"]','Measure':'button[data-tool="measure"]',
  'Add':'button[data-tool="add"]','Replace':'button[data-tool="replace"]','Behavior':'button[data-tool="behavior"]','Keep unchanged':'button[data-tool="keep"]',
  'Outline':'button[data-treatment="outline"]','Highlight':'button[data-treatment="highlight"]','Blur':'button[data-treatment="blur"]',
  'Exact size':'#exactSizeButton','Half height':'#halfHeightButton','Add to List':'#addToListButton','Complete':'#completeButton'
};
// Icon-only responsive toolbars intentionally use descriptive tooltip names.
// Target the same stable control without depending on whether its span is visible.
export function nativeButton(scope,name){return toolbarSelectors[name]?scope.locator(toolbarSelectors[name]):scope.getByRole('button',{name,exact:true});}

export async function launchEditorTest(profile,{viewport=null,launchArgs=[]}={}) {
  const installed = process.env.ANNOTATOR_INSTALLED_TEST === '1';
  const root = installed ? path.join(process.env.ANNOTATOR_PORTABLE_DIR, 'runtime/resources/app') : path.resolve(import.meta.dirname, '..');
  const isolatedProfile = path.resolve(profile);
  const env = { ...process.env, ANNOTATOR_TEST: '1', ANNOTATOR_TEST_PROFILE: isolatedProfile, ANNOTATOR_TEST_OUTPUT: path.join(isolatedProfile, 'downloads') };
  delete env.ELECTRON_RUN_AS_NODE;
  const flags = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion'];
  if(process.env.ANNOTATOR_TEST_SCALE){const scale=Number(process.env.ANNOTATOR_TEST_SCALE);if(!Number.isFinite(scale)||scale<.25||scale>4)throw new Error('Invalid test display scale');flags.push(`--force-device-scale-factor=${scale}`);}
  const app = await electron.launch({ ...(installed ? { executablePath: path.resolve(root, '../../electron.exe') } : {}), args: [...(installed ? [] : [root]), ...flags, ...launchArgs], env });
  const isolation = await app.evaluate(({ app }) => ({ profile:app.getPath('userData'),clipboard:!!app.annotatorTestClipboard }));
  if (path.resolve(isolation.profile)!==isolatedProfile || !isolation.clipboard) {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(win=>win.destroy()));await app.close();
    throw new Error('Native profile/clipboard isolation failed; refusing OS clipboard access.');
  }
  // Forwarding the user's physical pointer into a transparent fixture can
  // cancel a synthetic drag. Only Playwright should supply pointer events.
  const maskWindows=()=>app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows()){win.setOpacity(0);win.setSkipTaskbar(true);win.setIgnoreMouseEvents(true);win.showInactive();}});
  // On CLI launches the transient file importer can register before capture
  // home. Wait for the actual home page and clean up a failed launch.
  let home;
  try {
    const deadline = Date.now() + 30000;
    while (!(home = app.windows().find(page => page.url().endsWith('/pages/capture.html')))) {
      if (Date.now() >= deadline) throw new Error('Capture home did not open.');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await home.locator('.monitor-tile').first().waitFor({ state: 'attached', timeout: 30000 });
  } catch (error) {
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().forEach(win => win.destroy())).catch(() => {});
    await app.close().catch(() => {});
    throw error;
  }
  await maskWindows();app.on('window',()=>{void maskWindows().catch(()=>{});});
  const context = app.context();
  const viewportAudit=[];
  async function preserveViewport(page){
    if(!viewport)return;
    if(!Number.isSafeInteger(viewport.width)||!Number.isSafeInteger(viewport.height)||viewport.width<1||viewport.height<1)throw new Error('Invalid fixture viewport');
    const id=await page.evaluate(()=>window.desktop.currentWindowId());let request={...viewport};
    for(let attempt=0;attempt<4;attempt++){
      const native=await app.evaluate(({BrowserWindow,screen},value)=>{const win=BrowserWindow.fromId(value.id);if(!win)throw new Error('Fixture window is gone');const before=win.getContentSize();win.setContentSize(value.width,value.height);return{before,content:win.getContentSize(),bounds:win.getBounds(),display:screen.getDisplayMatching(win.getBounds()).workArea};},{id,...request});
      await page.waitForFunction(size=>innerWidth===size[0]&&innerHeight===size[1],native.content,{timeout:20000});
      const renderer=await page.evaluate(()=>({width:innerWidth,height:innerHeight,devicePixelRatio}));viewportAudit.push({requested:viewport,attempt,native,renderer});
      if(renderer.width===viewport.width&&renderer.height===viewport.height){
        if(process.env.ANNOTATOR_TEST_VIEWPORT_DIAGNOSTICS_DIR){const folder=path.resolve(process.env.ANNOTATOR_TEST_VIEWPORT_DIAGNOSTICS_DIR);await mkdir(folder,{recursive:true});await writeFile(path.join(folder,path.basename(isolatedProfile)+'.json'),JSON.stringify(viewportAudit,null,2));}
        return;
      }
      request.width+=viewport.width-renderer.width;request.height+=viewport.height-renderer.height;
    }
    throw new Error('Native fixture viewport did not match source: '+JSON.stringify(viewportAudit));
  }
  return {
    origin: pathToFileURL(root).href,
    newPage: async () => {
      const existing=app.windows().find(page=>/\/queue\.html(?:\?|$)/.test(page.url()));
      const pending = existing?null:app.waitForEvent('window');
      await home.evaluate(() => window.desktop.openLists());
      const page = existing||await pending;
      await page.waitForURL('**/queue.html');
      // Keep Windows' compositor producing frames without taking focus or showing test content.
      await maskWindows();
      await preserveViewport(page);
      return page;
    },
    pages: () => app.windows(),
    waitForWindow: options => app.waitForEvent('window', options),
    on: (event, fn) => context.on(event, fn),
    clipboardText: () => app.evaluate(({ app }) => {if(!app.annotatorTestClipboard)throw new Error('Missing isolated clipboard');return app.annotatorTestClipboard.readText();}),
    clipboardImage: () => app.evaluate(({ app }) => {if(!app.annotatorTestClipboard)throw new Error('Missing isolated clipboard');const image=app.annotatorTestClipboard.readImage();return {bytes:[...image.toPNG()],size:image.getSize(),empty:image.isEmpty()};}),
    clearClipboard: () => app.evaluate(({ app }) => {if(!app.annotatorTestClipboard)throw new Error('Missing isolated clipboard');app.annotatorTestClipboard.clear();}),
    evaluateMain: (fn,argument) => app.evaluate(fn,argument),
    viewportAudit:()=>structuredClone(viewportAudit),
    setDefaultTimeout: ms => context.setDefaultTimeout(ms),
    close: async () => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(win => win.destroy())); await app.close(); }
  };
}
