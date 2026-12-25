'use strict';
// Optional UI test. Uses Playwright and a mock parent. No Figma or running MCP server needed.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const shotDir = process.env.PANEL_SCREENSHOTS;
const template = fs.readFileSync(path.join(__dirname,'..','plugin','panel.html'),'utf8');
const marker = 'dummy-private-key-for-panel-test';
assert.equal(template.split('@@LOCAL_PLUGIN_KEY@@').length,2);
assert.equal(template.split('@@DEFAULT_POLICY@@').length,2);
const policy = {write:true,existing:true,resources:true,remove:true};
const empty = {write:false,existing:false,resources:false,remove:false};

async function exercise(browser,lang,theme) {
  const page = await browser.newPage({viewport:{width:328,height:350},reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    errors.push('Unexpected request outside the mock');
    return route.abort();
  });
  const panel = template.replace('@@LOCAL_PLUGIN_KEY@@',marker)
    .replace('@@DEFAULT_POLICY@@',JSON.stringify({...policy,lang}))
    .replace('<html lang="en">','<html class="figma-' + theme + '" lang="en">')
    .replace('<script>', '<script>(' + function mock() {
      window.job = null;
      window.calls = [];
      window.fetch = async (url,options) => {
        const payload = JSON.parse(options.body);
        window.calls.push({url,payload,redirect:options.redirect,credentials:options.credentials});
        if (url.endsWith('reply')) return {ok:true,json:async () => ({})};
        await new Promise(resolve => setTimeout(resolve,30));
        if (!window.job) return {ok:true,json:async () => ({})};
        const job = {id:window.job,tool:'remove',args:{},session:payload.session,expires:Date.now()+25000};
        window.job = null;
        return {ok:true,json:async () => ({job})};
      };
    }.toString() + ')();</script><script>');
  await page.setContent('<style>body{margin:0}iframe{display:block;border:none}</style><iframe width="328" height="350"></iframe>');
  await page.evaluate(html => {
    const frame = document.querySelector('iframe');
    window.log = [];
    window.send = data => frame.contentWindow.postMessage({pluginMessage:{channel:window.token,...data}},'*');
    window.onmessage = event => {
      const m = event.data && event.data.pluginMessage;
      if (!m) return;
      window.log.push(m);
      if (m.kind === 'init') {
        window.token = m.channel;
        window.send({kind:'ready',file:'Extensions & Plugins',page:'Page 1'});
      }
      if (m.kind === 'request') {
        window.send({kind:'confirm',id:m.job.id,summary:'Button / Primary · ID 8:42\n<img src=x onerror=alert(1)> ' + 'x'.repeat(240)});
      }
      if (m.kind === 'decision') window.send({kind:'done',id:m.id,value:m.allow});
    };
    frame.srcdoc = html;
  },panel);
  const ui = page.frames()[1];
  const click = id => ui.locator('#'+id).click();
  const shot = async name => {
    if (shotDir) await page.screenshot({path:path.join(shotDir,'panel-'+theme+'-'+lang+'-'+name+'.png')});
  };
  await ui.waitForSelector('#dot[data-tone=on]');
  assert.deepEqual(await page.evaluate(() => log[0].policy),policy);
  assert.deepEqual(await ui.evaluate(() => [document.body.scrollWidth,document.body.scrollHeight]),[328,350]);
  assert.deepEqual(await ui.evaluate(() => [...document.querySelectorAll('label span')].filter(s => s.clientHeight>16).map(s => s.textContent)),[]);
  await click('existing');
  await click('resources');
  await page.mouse.move(0,0);
  await shot('ready');
  await click(lang === 'ru' ? 'en':'ru');
  assert.notEqual(await ui.evaluate(() => document.documentElement.lang),lang);
  await click(lang);
  await ui.evaluate(() => { window.job='cancel'; });
  await ui.waitForSelector('#confirm');
  assert.equal(await ui.locator('#summary img').count(),0);
  assert.equal(await ui.evaluate(() => document.activeElement.id),'cancel');
  assert.equal(await ui.evaluate(() => document.body.scrollHeight),350);
  await shot('confirm');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.log.some(m => m.kind==='decision' && m.id==='cancel' && m.allow===false));
  await ui.evaluate(() => { window.job='approve'; });
  await ui.waitForSelector('#confirm');
  await click('approve');
  await page.waitForFunction(() => window.log.some(m => m.kind==='decision' && m.id==='approve' && m.allow===true));
  await ui.evaluate(() => { window.job='timeout'; });
  await ui.waitForSelector('#confirm');
  await ui.evaluate(() => {
    const now = Date.now;
    Date.now = () => now()+20010;
  });
  await page.waitForFunction(() => window.log.some(m => m.kind==='decision' && m.id==='timeout' && m.allow===false));
  await ui.waitForSelector('#confirm',{state:'hidden'});
  await page.evaluate(() => window.send({kind:'confirm',id:'timeout',summary:'duplicate'}));
  await ui.evaluate(() => document.getElementById('approve').click());
  assert.equal(await page.evaluate(() => window.log.filter(m=>m.kind==='decision' && m.id==='timeout').length),1);
  await click('existing');
  await click('resources');
  await click('pause');
  await page.waitForFunction(() => window.log.filter(m => m.kind==='policy').length >= 5);
  assert.deepEqual(await page.evaluate(() => log.filter(m=>m.kind==='policy').at(-1).policy),empty);
  assert.equal(await ui.locator('input:disabled').count(),4);
  await click('pause');
  await ui.waitForSelector('#dot[data-tone=on]');
  assert.deepEqual(await page.evaluate(() => log.filter(m=>m.kind==='policy').at(-1).policy),{...empty,write:true});
  await click('write');
  assert.equal(await ui.locator('input:disabled').count(),3);
  await ui.evaluate(() => { window.job='blocked'; });
  await page.waitForFunction(() => window.log.some(m => m.kind==='decision' && m.id==='blocked' && m.allow===false));
  await page.evaluate(() => window.send({kind:'changed'}));
  await ui.waitForSelector('#pause:disabled');
  assert.equal(await ui.locator('input:disabled').count(),4);
  const calls = await ui.evaluate(() => window.calls);
  for (const c of calls) {
    assert.match(c.url,/^http:\/\/localhost:17174\/(poll|reply)$/);
    assert.equal(c.redirect,'error');
    assert.equal(c.credentials,'omit');
    assert.doesNotMatch(JSON.stringify(c.payload),new RegExp(marker));
  }
  assert.equal(new Set(calls.map(c=>c.payload.session)).size,2);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(log)),new RegExp(marker));
  await click('close');
  await page.waitForFunction(() => window.log.at(-1).kind==='stop');
  assert.deepEqual(errors,[]);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});
  try {
    for (const lang of ['ru','en']) for (const theme of ['dark','light']) await exercise(browser,lang,theme);
    console.log('Panel OK: both themes and languages, layout, policies, confirmation, pause, disconnect, local requests');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
