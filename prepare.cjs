'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {Script} = require('node:vm');

const root = path.join(__dirname, '.local');
const keyPath = path.join(root, 'keys.json');
const policyPath = path.join(root, 'policy.json');
const defaults = {write: true, existing: false, resources: false, remove: false, lang: 'en'};
const manifest = {
  name: 'FF_MCP', id: 'ff-mcp-local-17174', api: '1.0.0', editorType: ['figma'],
  main: 'code.js', ui: 'panel.html', documentAccess: 'dynamic-page',
  networkAccess: {allowedDomains: ['none'], devAllowedDomains: ['http://localhost:17174']}
};
const json = value => JSON.stringify(value, null, 2) + '\n';
const random = () => randomBytes(32).toString('hex');
const stat = file => fs.lstatSync(file, {throwIfNoEntry:false});

function checkLocal() {
  const dir = stat(root);
  if (dir && !dir.isDirectory()) throw Error('Expected a private .local directory, not a link or file.');
}
function localFile(file) {
  const info = stat(file);
  if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Expected an unlinked file in .local: ' + path.basename(file));
  return info;
}
function readJSON(file) {
  if (!localFile(file)) throw Error('Run setup.cjs first. Missing ' + path.basename(file));
  const data = fs.readFileSync(file, 'utf8');
  // Never include a parser excerpt from a key file in logs.
  try { return JSON.parse(data); }
  catch { throw Error('Invalid local ' + path.basename(file) + '. Check the file privately.'); }
}
function readKeys() {
  checkLocal();
  const keys = readJSON(keyPath);
  if (![keys?.plugin, keys?.client].every(k => typeof k === 'string' && /^[a-f0-9]{64}$/.test(k)) ||
      keys.plugin === keys.client) throw Error('Invalid local keys. No keys were replaced.');
  return {plugin:keys.plugin, client:keys.client};
}
function policyForBuild(requested) {
  const saved = requested === undefined && localFile(policyPath) ? readJSON(policyPath) : defaults;
  const value = requested === undefined ? saved : requested;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !Object.hasOwn(defaults,k))) throw Error('Invalid local policy.');
  const policy = {...defaults,...value};
  if (!['ru','en'].includes(policy.lang) || ['write','existing','resources','remove'].some(k => typeof policy[k] !== 'boolean') ||
      (!policy.write && (policy.existing || policy.resources || policy.remove))) {
    throw Error('Invalid local policy. Changes, resources and deletion require write access.');
  }
  return policy;
}
function save(name, value) {
  const file = path.join(root, name);
  if (localFile(file) && fs.readFileSync(file,'utf8') === value) return;
  const temp = file + '.' + random() + '.tmp';
  fs.writeFileSync(temp, value, {flag:'wx',mode:0o600});
  try { fs.renameSync(temp,file); }
  finally { fs.rmSync(temp,{force:true}); }
}
function prepare(policy) {
  if (Number(process.versions.node.split('.')[0]) < 20) throw Error('FF_MCP needs Node.js 20 or later.');
  checkLocal();
  const selected = policyForBuild(policy);
  const read = name => fs.readFileSync(path.join(__dirname,'plugin',name),'utf8');
  const code = ['scene.js','resources.js','extras.js','main.js'].map(read).join('\n;\n') + '\n';
  new Script(code, {filename:'FF_MCP/code.js'}); // Parse only.
  const panel = read('panel.html');
  for (const token of ['@@LOCAL_PLUGIN_KEY@@','@@DEFAULT_POLICY@@']) {
    if (panel.split(token).length !== 2) throw Error('Expected one ' + token + ' in plugin/panel.html.');
  }
  for (const name of ['code.js','panel.html','manifest.json','policy.json']) localFile(path.join(root,name));
  const manifestPath = path.join(root,'manifest.json');
  if (localFile(manifestPath) && readJSON(manifestPath)?.id !== manifest.id) throw Error('A different plugin occupies .local.');
  fs.mkdirSync(root, {recursive:true, mode:0o700});
  if (process.platform !== 'win32') fs.chmodSync(root,0o700);
  if (!localFile(keyPath)) {
    fs.writeFileSync(keyPath,json({plugin:random(), client:random()}),{flag:'wx',mode:0o600});
  }
  const keys = readKeys();
  if (process.platform !== 'win32') fs.chmodSync(keyPath,0o600);
  const html = panel.replace('@@LOCAL_PLUGIN_KEY@@',keys.plugin)
    .replace('@@DEFAULT_POLICY@@',JSON.stringify(selected));
  save('code.js',code);
  save('panel.html',html);
  save('policy.json',json(selected));
  save('manifest.json',json(manifest));
  return root;
}

if (require.main === module) {
  try { console.log(path.join(prepare(),'manifest.json')); }
  catch (err) { console.error('FF_MCP:',err.message); process.exitCode = 1; }
}
module.exports = {root,keyPath,prepare,readKeys};
