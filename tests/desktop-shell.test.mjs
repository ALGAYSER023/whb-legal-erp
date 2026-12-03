import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const main = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
const preload = fs.readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');

test('نافذة سطح المكتب بلا إطار ولا قائمة، وإغلاقها يوقف الخادم', () => {
  assert.match(main, /Menu\.setApplicationMenu\(null\)/);
  assert.match(main, /frame: false/);
  assert.match(main, /autoHideMenuBar: true/);
  assert.match(main, /titleBarStyle: 'hidden'/);
  assert.match(main, /whb:window-minimize/);
  assert.match(main, /whb:window-toggle-maximize/);
  assert.match(main, /whb:window-close/);
  assert.match(main, /Promise\.race\(\[\s*server\.stop\(\)/);
  assert.match(preload, /windowControls\s*:/);
  assert.match(preload, /onState/);
});
