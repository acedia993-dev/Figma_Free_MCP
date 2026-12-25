'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const source = path.resolve(__dirname,'..');
const temp = path.resolve(os.tmpdir());
const prefix = 'ff-mcp-setup-';
const read = file=>fs.readFileSync(file,'utf8');
const names = {status:true,inspect:true,create:false,remove:false,destructive:false,flatten:false};
const fakeList = Object.entries(names).map(([name,readOnlyHint]) => ({
  name,annotations:{readOnlyHint,destructiveHint:name==='flatten'}
})).concat([{name:'unclassified'}]);
function sandbox(t,real=false) {
  const dir = fs.mkdtempSync(path.join(temp,prefix));
  t.after(()=>{
    assert.equal(path.dirname(dir),temp);
    assert.ok(path.basename(dir).startsWith(prefix));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const cwd = path.join(dir,'FF MCP тест');
  const home = path.join(dir,'codex home');
  const local = path.join(cwd,'.local');
  const config = path.join(home,'config.toml');
  fs.mkdirSync(path.join(cwd,'plugin'),{recursive:true});
  for (const file of ['prepare.cjs','setup.cjs']) fs.copyFileSync(path.join(source,file),path.join(cwd,file));
  if(real) {
    for (const file of ['scene.js','resources.js','extras.js','main.js','panel.html']) {
      fs.copyFileSync(path.join(source,'plugin',file),path.join(cwd,'plugin',file));
    }
    // Load the real catalog in isolation, without starting a server or copying local state.
    for (const file of fs.readdirSync(source).filter(name=>name.endsWith('.cjs'))) {
      if(!['prepare.cjs','setup.cjs'].includes(file))fs.copyFileSync(path.join(source,file),path.join(cwd,file));
    }
  } else {
    for (const id of ['scene','resources','extras','main']) fs.writeFileSync(path.join(cwd,'plugin',id+'.js'),'const '+id+' = 1');
    fs.writeFileSync(path.join(cwd,'plugin','panel.html'),'<script>const key="@@LOCAL_PLUGIN_KEY@@", defaults=@@DEFAULT_POLICY@@;</script>');
    fs.writeFileSync(path.join(cwd,'server.cjs'),'module.exports = '+JSON.stringify({list:fakeList}));
  }
  function run(args,input='',expected=0) {
    const r=spawnSync(process.execPath,['setup.cjs',...args],{
      cwd,encoding:'utf8',input,timeout:15000,
      env:{...process.env,CODEX_HOME:home,HOME:dir,USERPROFILE:dir}
    });
    const output=r.stdout+r.stderr;
    assert.doesNotMatch(output,/[a-f0-9]{64}/i,'The installer should never log keys');
    assert.equal(r.status,expected,output);
    return output;
  }
  return {cwd,local,config,home,run,
    json:file=>JSON.parse(read(path.join(local,file))),
    init:text=>{fs.mkdirSync(home,{recursive:true});fs.writeFileSync(config,text);},
    backup:()=>fs.readdirSync(home).filter(name=>name.endsWith('.bak'))
  };
}
function approvals(toml) {
  return Object.fromEntries([...toml.matchAll(/\[mcp_servers\.ff_mcp\.tools\.([\w-]+)\]\r?\napproval_mode = "(\w+)"/g)]
    .map(m=>[m[1],m[2]]));
}
test('build is private, deterministic and separate from Codex',t=>{
  const f=sandbox(t);
  const flags=['--build-only'];
  const result=f.run(flags);
  assert.ok(result.includes(path.join(f.local,'manifest.json')));
  assert.equal(fs.existsSync(f.home),false);
  assert.deepEqual(fs.readdirSync(f.local).sort(),['code.js','keys.json','manifest.json','panel.html','policy.json']);
  const manifest=f.json('manifest.json');
  assert.deepEqual(manifest.networkAccess,{allowedDomains:['none'],devAllowedDomains:['http://localhost:17174']});
  assert.equal(manifest.id,'ff-mcp-local-17174');
  assert.equal(manifest.name,'FF_MCP');
  assert.equal(manifest.documentAccess,'dynamic-page');
  assert.equal(manifest.permissions,undefined);
  assert.deepEqual(manifest.editorType,['figma']);
  assert.match(read(path.join(f.local,'code.js')),/scene[\s\S]+resources[\s\S]+extras[\s\S]+main/);
  const {readKeys}=require(path.join(f.cwd,'prepare.cjs'));
  const {client,plugin}=readKeys();
  assert.ok(client!==plugin && /^[a-f0-9]{64}$/.test(client) && /^[a-f0-9]{64}$/.test(plugin));
  const panel=read(path.join(f.local,'panel.html'));
  assert.ok(panel.includes(plugin)&&!panel.includes(client)&&!panel.includes('@@'));
  assert.deepEqual(f.json('policy.json'),{write:true,existing:false,resources:false,remove:false,lang:'en'});
  const first=fs.readdirSync(f.local).filter(name=>name!=='keys.json').map(name=>[name,read(path.join(f.local,name))]);
  f.run(flags);
  assert.ok(first.every(([name,v])=>v===read(path.join(f.local,name))));
  assert.ok(readKeys().client===client && readKeys().plugin===plugin);
  if (process.platform!=='win32') {
    assert.equal(fs.statSync(f.local).mode&0o077,0);
    assert.equal(fs.statSync(path.join(f.local,'keys.json')).mode&0o077,0);
  }
});
test('manual instructions include both clients, never change the Codex file, preserve policy across rebuild',t=>{
  const f=sandbox(t);
  f.init('model = "test"\n');
  const output=f.run(['--lang','ru','--allow','write,existing,resources,remove']);
  assert.ok(output.includes('ручного подключения')&&output.includes('mcpServers')&&output.includes('[mcp_servers.ff_mcp]'));
  assert.ok(!output.includes('"approve"'));
  assert.equal(read(f.config),'model = "test"\n');
  assert.deepEqual(f.backup(),[]);
  const policy={write:true,existing:true,resources:true,remove:true,lang:'ru'};
  f.run(['--build-only']);
  assert.deepEqual(f.json('policy.json'),policy);
  assert.ok(read(path.join(f.local,'panel.html')).includes(JSON.stringify(policy)));
});
test('quiz covers both languages, read-only and explicit cancellation',t=>{
  const f=sandbox(t);
  const ru = f.run(['--lang','ru','--codex'],'нет\nнет\n',1);
  assert.match(ru,/отменена/);
  f.run(['--lang','en','--codex'],'yes\n',1);
  assert.equal(fs.existsSync(f.home)||fs.existsSync(f.local),false);
  const en = f.run(['--lang','en'],'n\ny\n');
  assert.match(en,/Apply these settings/);
  assert.deepEqual(f.json('policy.json'),{write:false,existing:false,resources:false,remove:false,lang:'en'});
  f.run(['--lang','ru'],'да\nда\nнет\nнет\nда\n');
  assert.deepEqual(f.json('policy.json'),{write:true,existing:true,resources:false,remove:false,lang:'ru'});
});
test('opt-in config preserves old tools, backs up exact bytes once and never trusts destructive calls',t=>{
  const f=sandbox(t);
  const original='\uFEFF# notes\r\n[mcp_servers.mari_figma]\r\ncommand = "node"\r\n[mcp_servers.mari_figma.tools.status]\r\napproval_mode = "approve"';
  f.init(original);
  const flags=['--lang','ru','--allow','write,existing,remove','--codex','--trust','read,write'];
  f.run(flags);
  const saved=read(f.config);
  assert.ok(saved.startsWith(original+'\r\n'));
  assert.ok(!/[^\r]\n/.test(saved));
  assert.ok(saved.includes('command = '+JSON.stringify(process.execPath))&&saved.includes('args = '+JSON.stringify([path.join(f.cwd,'server.cjs')])));
  assert.deepEqual(approvals(saved),{status:'approve',inspect:'approve',create:'approve',remove:'prompt',destructive:'prompt',flatten:'prompt',unclassified:'prompt'});
  f.run(flags);
  assert.equal(read(f.config),saved);
  assert.equal(f.backup().length,1);
  assert.equal(read(path.join(f.home,f.backup()[0])),original);
  f.run(['--lang','en','--allow','read','--codex'],'',1);
  assert.equal(read(f.config),saved);
  assert.equal(f.json('policy.json').lang,'ru');
});
for(const flag of ['read','write','none'])test('new config trusts only '+flag,t=>{
  const f=sandbox(t);
  f.run(['--codex','--allow','write',...(flag==='none'?[]:['--trust',flag])]);
  const settings=approvals(read(f.config));
  assert.equal(settings.status,flag==='read'?'approve':'prompt');
  assert.equal(settings.create,flag==='write'?'approve':'prompt');
  assert.equal(settings.remove,'prompt');
  assert.deepEqual(f.backup(),[]);
});
test('TOML conflicts stop before writing local policy or credentials',t=>{
  const f=sandbox(t);
  for (const text of ['[mcp_servers.ff_mcp]','[mcp_servers."ff_mcp".tools.status]',"['mcp_servers'.'ff_mcp']",
    '[mcp_servers]\nff_mcp = {command="node"}','mcp_servers = { existing = { command="other" } }',
    'mcp_servers.ff_mcp.command = "test"','[mcp_servers."ff\\u005fmcp"]']) {
    f.init(text);
    f.run(['--codex','--allow','write'],'',1);
    assert.equal(read(f.config),text);
    assert.deepEqual(f.backup(),[]);
    assert.equal(fs.existsSync(f.local),false);
  }
});
test('invalid choices and missing write grant do not create files',t=>{
  const f=sandbox(t);
  for(const flags of [['--allow','remove'],['--allow','existing'],['--allow','write,typo'],['--allow','write','--trust','all'],
    ['--lang','aa'],['--codex','--build-only'],['--allow','read','--trust','write'],['--allow','write','--allow','read']]) f.run(flags,'',1);
  assert.equal(fs.existsSync(f.home)||fs.existsSync(f.local),false);
});
test('a malformed keys file is neither overwritten nor echoed',t=>{
  const f=sandbox(t);
  f.run(['--build-only']);
  const file=path.join(f.local,'keys.json');
  const broken='{"plugin":"PRIVATE-LOCAL",' ;
  fs.writeFileSync(file,broken);
  assert.ok(!f.run(['--allow','read','--codex'],'',1).includes('PRIVATE-LOCAL'));
  assert.equal(fs.existsSync(f.home),false);
  assert.equal(read(file),broken);
});
test('real Figma templates compile without starting a server',t=>{
  const f=sandbox(t,true);
  f.run(['--build-only']);
  const js=read(path.join(f.local,'code.js'));
  const html=read(path.join(f.local,'panel.html'));
  const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(html.includes('localhost:17174') && !html.includes('@@DEFAULT_POLICY@@') && !html.includes('@@LOCAL_PLUGIN_KEY@@'));
  assert.ok(scripts.length>0);
  const {Script}=require('node:vm');
  new Script(js);
  for(const [,script] of scripts)new Script(script);
});
test('real tool list generates per-tool settings in an isolated directory',t=>{
  const f=sandbox(t,true);
  f.run(['--allow','write,existing,resources','--lang','ru','--trust','read,write','--codex']);
  const settings=approvals(read(f.config));
  const list=require(path.join(f.cwd,'server.cjs')).list;
  assert.equal(Object.keys(settings).length,list.length);
  assert.equal(settings.status,'approve');
  assert.equal(settings.remove,'prompt');
  for(const tool of list)if(tool.annotations?.destructiveHint)assert.equal(settings[tool.name],'prompt');
});
