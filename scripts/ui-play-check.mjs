// Play mode: world overview, god powers, diplomacy, recovery and the way back to the sandbox.
// Screenshots: artifacts/play-desktop.png, play-night.png, play-sheet.png, play-mobile.png.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { join } from 'node:path';
const shots = process.env.SHOT_DIR ?? 'artifacts';
const b = await chromium.launch({ executablePath: process.env.BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion:'reduce' }); const errors = [];
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${process.env.GAME_URL ?? 'http://127.0.0.1:5175/'}?bench=0`);
  await p.waitForFunction(() => window.__antSandbox?.stats?.tick > 0, null, { timeout: 60000 });
  await p.waitForSelector('#realm:not([hidden])'); await p.waitForTimeout(2500);
  const shown = sel => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; }, sel);
  assert.ok(await shown('#hotbar') && await shown('#realm-goal') && !(await shown('.workbench')), 'play mode shows the powers row and the kingdom card, not the workbench');
  assert.ok((await p.textContent('#realm-name')).length > 2 && (await p.textContent('#realm-goal')).includes('Visit nest'));
  const cam = () => p.evaluate(() => { const r = window.__antSandbox.renderer; return { ox: r.ox, oy: r.oy, zoom: r.zoom, home: r.home }; });
  assert.ok(await p.evaluate(() => { const r = window.__antSandbox.renderer; return r.zoom*r.W <= r.width+1 && r.home>0; }));
  await p.screenshot({ path: join(shots,'play-desktop.png') });
  const flag = await p.evaluate(() => {
    const r = window.__antSandbox.renderer, c = r.colonies[1], box = r.canvas.getBoundingClientRect();
    return { id:c.id, x:box.x+r.ox+c.entrance.x*r.zoom, y:box.y+r.oy+c.entrance.y*r.zoom-32 };
  });
  await p.mouse.click(flag.x,flag.y);
  await p.waitForFunction(id => window.__antSandbox.renderer.home === id && window.__antSandbox.renderer.zoom > 6.9,flag.id);
  await p.click('#pantry-run');
  await p.waitForSelector('#ant-eye[open]');
  assert.equal(await p.evaluate(() => window.__antSandbox.stats.player.colonyId),flag.id);
  await p.click('#eye-exit');
  await p.waitForFunction(() => !window.__antSandbox.stats.player.id && !document.querySelector('#ant-eye').open);
  const start = await cam();
  // Look tool: a drag pans, a click inspects
  await p.mouse.move(800, 420); await p.mouse.down(); await p.mouse.move(700, 400, { steps: 5 }); await p.mouse.up();
  const moved = await cam();
  assert.ok(Math.abs(moved.ox - start.ox + 100) < 3, `dragging with Look pans the camera (${start.ox} -> ${moved.ox})`);
  await p.mouse.click(800, 600); await p.waitForSelector('#cell-card:not([hidden])');
  // a power paints through the canvas
  await p.click('#cell-close');
  await p.click('#play'); await p.waitForFunction(() => !window.__antSandbox.stats.running);
  const sugar = p.locator('#hotbar [data-mat]:visible').first(), mat = Number(await sugar.getAttribute('data-mat'));
  await sugar.focus(); await p.keyboard.press('Space');
  assert.ok(await sugar.evaluate(e => e.classList.contains('active')));
  const spot = await p.evaluate(() => { const r = window.__antSandbox.renderer, b=r.canvas.getBoundingClientRect(); return r.world(800-b.x,525-b.y); });
  await p.mouse.click(800,525);
  await p.waitForFunction(({spot,mat}) => { const r = window.__antSandbox.renderer; return r.map[spot.y*r.W+spot.x] === mat; }, {spot,mat});
  await p.click('[data-family="Disasters"]'); await p.click('#hotbar [data-tool="meteor"]');
  await p.mouse.click(800,525);
  await p.waitForFunction(site => window.__antSandbox.stats.events.some(e => e.kind==='impact' && e.site.x===site.x && e.site.y===site.y),spot);
  await p.click('#world-powers'); await p.click('#power-history');
  await p.locator('.history-list article').filter({hasText:'A meteor struck'}).getByRole('button',{name:'Visit'}).click();
  await p.waitForFunction(site => {
    const r=window.__antSandbox.renderer, center=r.world(r.width/2,r.height/2);
    return Math.abs(center.x-site.x)<=1 && Math.abs(center.y-site.y)<=1;
  },spot);
  await p.keyboard.press('Control+z');
  await p.waitForFunction(({spot,mat}) => { const r=window.__antSandbox.renderer; return !window.__antSandbox.stats.events.some(e=>e.kind==='impact') && r.map[spot.y*r.W+spot.x]===mat; },{spot,mat});
  await p.click('#world-powers'); await p.click('[data-treaty="truce"]');
  await p.waitForFunction(() => window.__antSandbox.stats.colonies.filter(c=>c.society?.relations.some(r=>r.status==='peace')).length===2);
  await p.click('#world-powers'); await p.click('#power-history'); await p.waitForSelector('[data-visit]'); await p.click('#modal-close');
  await p.click('#world-powers'); await p.click('[data-treaty="rivalry"]');
  await p.waitForFunction(() => window.__antSandbox.stats.colonies.filter(c=>c.society?.relations.some(r=>r.status==='war')).length===2);
  await p.click('#world-powers'); await p.click('[data-layer="territory"]');
  await p.waitForFunction(() => window.__antSandbox.renderer.overlay==='territory');
  await p.click('#world-powers'); await p.click('[data-law="weather"]'); await p.click('#modal-close');
  await p.waitForFunction(() => !window.__antSandbox.stats.settings.weather);
  await p.click('#realm-next'); await p.waitForTimeout(1700);
  const savedView = await cam();
  await p.click('#save-menu'); await p.click('#save-now'); await p.waitForSelector('[data-load]');
  await p.reload(); await p.waitForFunction(() => window.__antSandbox?.stats?.tick>0);
  await p.click('#world-powers'); await p.click('#power-continue');
  await p.waitForFunction(id => !window.__antSandbox.stats.running && window.__antSandbox.renderer.home===id,savedView.home);
  const loadedView = await cam();
  assert.ok(Math.abs(savedView.zoom-loadedView.zoom)<.05 && Math.abs(savedView.ox-loadedView.ox)<3 && Math.abs(savedView.oy-loadedView.oy)<3);
  await p.click('#play');
  // what happens in the world shows up in the ticker
  await p.click('[data-family="Disasters"]'); await p.click('#hotbar [data-tool="spider"]');
  const ground = await p.evaluate(() => { const r = window.__antSandbox.renderer, c = document.querySelector('#world').getBoundingClientRect(), x = Math.floor((900 - r.ox) / r.zoom); return { px: c.x + r.ox + (x + .5) * r.zoom, py: c.y + r.oy + (r.surface[x] - 1.5) * r.zoom }; });
  await p.mouse.click(ground.px, ground.py); await p.waitForSelector('#ticker .tick', { timeout: 15000 });
  await p.click('#hotbar [data-tool="inspect"]');
  // kingdom sheet from the card
  await p.click('#realm-open'); await p.waitForSelector('#sheet-colony:not([hidden])'); await p.screenshot({ path: join(shots,'play-sheet.png') });
  await p.click('[data-sheet-close="colony"]');
  // night sky
  await p.selectOption('#speed', '100');
  await p.waitForFunction(() => { const f = window.__antSandbox.renderer.frame; return f && (f.dayPhase < .12 || f.dayPhase > .9); }, null, { timeout: 120000 });
  await p.selectOption('#speed', '1'); await p.click('#realm-goal'); await p.waitForTimeout(1800); await p.screenshot({ path: join(shots,'play-night.png') });
  // back to the sandbox and out again
  await p.click('#bench-open'); assert.ok(await shown('.workbench') && !(await shown('#hotbar')), 'All tools opens the workbench');
  await p.click('#bench-close'); assert.ok(await shown('#hotbar') && !(await shown('.workbench')), 'Hide tools returns to play mode');
  await p.keyboard.press('F1'); await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.querySelector('#world').getBoundingClientRect().height > 600), 'hiding the interface leaves the world on screen');
  await p.keyboard.press('F1');
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(700); await p.screenshot({ path: join(shots,'play-mobile.png') });
  const wide = await p.evaluate(() => [...document.querySelectorAll('.world-wrap > *:not(canvas):not(#sheets)')].filter(e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.id || e.className));
  assert.deepEqual(wide, [], 'nothing overflows a phone screen'); assert.deepEqual(errors, []);
  const touch = await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  touch.on('pageerror', e => errors.push(e.message));
  await touch.goto(`${process.env.GAME_URL ?? 'http://localhost:5175/'}?bench=0&scenario=flooded-passage`);
  await touch.waitForSelector('[data-intervene="0"]:visible');
  await touch.tap('[data-intervene="0"]');
  await touch.waitForFunction(() => window.__antSandbox.stats.events.some(e=>e.kind==='scenario' && e.text.includes('Open the dam')));
  for (const viewport of [{width:390,height:844},{width:844,height:390}]) {
    await touch.setViewportSize(viewport);
    await touch.tap('[data-family="Life"]');
    await touch.tap('#hotbar [data-tool="colony"]');
    assert.ok(await touch.locator('#power-species option').count()>=3);
    const reachable = await touch.locator('#hotbar').evaluate(el => [...el.querySelectorAll('button,select,input')].every(b=>{
      const r=b.getBoundingClientRect(); return !r.width || (r.x>=0 && r.right<=innerWidth+1 && r.y>=0 && r.bottom<=innerHeight+1);
    }));
    assert.ok(reachable, `every displayed power fits at ${viewport.width} × ${viewport.height}`);
    await touch.tap('#world-powers'); await touch.tap('#power-history'); await touch.tap('#modal-close');
  }
  await touch.tap('#world-powers'); await touch.tap('#power-new');
  await touch.tap('[data-scenario="living-world"]');
  await touch.tap('#random-seed'); await touch.fill('#new-colonies','0'); await touch.tap('#create-world');
  await touch.waitForFunction(() => window.__antSandbox.stats.scenario.id==='living-world' && window.__antSandbox.stats.colonies.length===0);
  await touch.tap('[data-family="Life"]'); await touch.tap('#hotbar [data-tool="colony"]');
  const placement = await touch.evaluate(() => {
    const r=window.__antSandbox.renderer, b=r.canvas.getBoundingClientRect(), x=Math.floor(r.W*.55);
    return {x:b.x+r.ox+x*r.zoom,y:b.y+r.oy+(r.surface[x]-.5)*r.zoom};
  });
  await touch.touchscreen.tap(placement.x,placement.y);
  await touch.waitForFunction(() => window.__antSandbox.stats.colonies.some(c=>c.workers===35));
  assert.deepEqual(errors, []);
  console.log('play mode ok');
} finally { await b.close(); }
