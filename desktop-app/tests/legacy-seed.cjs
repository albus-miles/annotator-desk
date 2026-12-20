const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.ANNOTATOR_TEST_PROFILE);
app.whenReady().then(() => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.loadFile(require('node:path').join(__dirname, 'legacy-seed.html'));
});
