'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const {randomUUID} = require('node:crypto');
const {parseArgs} = require('node:util');
const {prepare} = require('./prepare.cjs');

const serverPath = path.join(__dirname,'server.cjs');
const begin = '# BEGIN FF_MCP (setup.cjs)';
const end = '# END FF_MCP (setup.cjs)';
const usage = [
  'node setup.cjs --lang ru|en [--codex] [--trust read,write]',
  'node setup.cjs --lang ru|en --allow read|write[,existing,resources,remove] [--codex] [--trust read,write]',
  'node setup.cjs --build-only'
].join('\n');
const language = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ru') ? 'ru' : 'en';
let lang = language;
const t = (ru,en) => lang === 'ru' ? ru : en;
const say = (ru,en) => console.log(t(ru,en));
function help() {
  console.log(usage);
  say('Без --allow запускается опрос. Без --codex выводятся настройки для ручного подключения.',
      'Omit --allow for a guided setup. Omit --codex to print manual connection settings.');
  say('read — только чтение. write — создание и правки новых слоёв. existing — старые слои. resources — ресурсы файла. remove — удаление.',
      'read is read-only. write creates and edits new layers. existing permits changes to existing layers. resources covers file resources. remove enables deletion.');
  say('--trust read,write разрешает выбранные группы без запроса Codex. Подтверждение удаления сохраняется.',
      '--trust read,write lets Codex use selected groups without prompting. Deletion still requires confirmation.');
  say('--build-only пересобирает плагин с сохранёнными настройками без изменения Codex.',
      '--build-only rebuilds the plugin using saved preferences without editing Codex.');
}
function parse() {
  const {values,tokens} = parseArgs({tokens:true,options:{
    lang:{type:'string'},allow:{type:'string'},trust:{type:'string'},codex:{type:'boolean'},
    'build-only':{type:'boolean'},help:{type:'boolean',short:'h'}
  }});
  lang = values.lang || language;
  if (!['ru','en'].includes(lang) || values.lang==='') throw Error('--lang ru | en');
  if (new Set(tokens.map(x=>x.name)).size !== tokens.length) {
    throw Error(t('Укажи каждый параметр один раз.','Specify each option only once.'));
  }
  if (values['build-only'] && (values.codex || values.trust!==undefined || values.allow!==undefined)) {
    throw Error(t('Для пересборки укажи только --build-only.','Use --build-only by itself to rebuild.'));
  }
  return values;
}
function choices(name,raw,allowed) {
  const entries = raw.split(',');
  if (new Set(entries).size!==entries.length || entries.some(v=>!allowed.includes(v))) {
    throw Error(t('Проверь значения ','Check the values for ') + name + ' (' + allowed.join(', ') + ').');
  }
  return new Set(entries);
}
function access(value) {
  const a = choices('--allow',value,['read','write','existing','resources','remove']);
  if (!a.has('write') && (a.size!==1 || !a.has('read'))) {
    throw Error(t('Для изменения файла добавь write в --allow.','Add write to --allow to permit file changes.'));
  }
  return {write:a.has('write'),existing:a.has('existing'),resources:a.has('resources'),remove:a.has('remove'),lang};
}
async function quiz(trust,codex) {
  const rl = readline.createInterface({input:process.stdin,output:process.stdout,crlfDelay:Infinity});
  const lines = rl[Symbol.asyncIterator]();
  const cancel = () => Error(t('Установка отменена до внесения изменений.','Setup cancelled before any changes.'));
  rl.on('SIGINT',()=>rl.close());
  async function ask(ru,en,initial=false) {
    for (;;) {
      process.stdout.write(t(ru,en)+' '+t(initial?'[Д/н] ':'[д/Н] ',initial?'[Y/n] ':'[y/N] '));
      const {value,done} = await lines.next();
      if (done) throw cancel();
      const answer = value.trim().toLowerCase();
      if (!answer) return initial;
      if (['д','да','y','yes','1'].includes(answer)) return true;
      if (['н','нет','n','no','0'].includes(answer)) return false;
      say('Введи «да» или «нет».','Enter yes or no.');
    }
  }
  try {
    say('FF_MCP · Чтение и экспорт доступны при подключении. Выбери дополнительные права.',
        'FF_MCP · Read and export are available when connected. Choose extra permissions.');
    const write = await ask('Создавать и редактировать новые слои?','Create and edit new layers?',true);
    const existing = write && await ask('Менять существующие слои и компоненты?','Edit existing layers and components?');
    const resources = write && await ask('Менять ресурсы файла, включая стили и переменные?','Edit file resources such as styles and variables?');
    const remove = write && await ask('Разрешить удаление с подтверждением?','Allow deletion with confirmation?');
    const policy = {write,existing,resources,remove,lang};
    console.log('\n'+t('Права','Access')+' · '+(['read',...['write','existing','resources','remove'].filter(k=>policy[k])].join(', ')));
    if(codex) say('Будет добавлена запись ff_mcp в конфиг Codex.','The ff_mcp entry will be added to Codex config.');
    else say('Конфиг Codex останется без изменений.','Codex config will stay unchanged.');
    if(trust.size) console.log(t('Без запроса для групп','Skip prompts for groups')+' · '+[...trust].join(', '));
    else say('Codex будет запрашивать подтверждение действий.','Codex will prompt for approval.');
    if(!await ask('Применить настройки?','Apply these settings?'))throw cancel();
    return policy;
  } finally {rl.close();}
}

function codexBlock(trust) {
  const {list} = require('./server.cjs');
  if (!Array.isArray(list) || !list.length) throw Error('Missing MCP tool list.');
  const lines = [begin, '[mcp_servers.ff_mcp]',
    'command = '+JSON.stringify(process.execPath),
    'args = '+JSON.stringify([serverPath]),
    'default_tools_approval_mode = "prompt"'];
  const seen = new Set();
  for (const {name,annotations} of list) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(name) || seen.has(name)) throw Error('Invalid or duplicate MCP tool name.');
    seen.add(name);
    const group = annotations?.readOnlyHint === true ? 'read' : annotations?.readOnlyHint === false ? 'write' : null;
    const approve = trust.has(group) && name!=='remove' && name!=='destructive' && !annotations.destructiveHint;
    lines.push('', '[mcp_servers.ff_mcp.tools.'+name+']','approval_mode = "'+(approve?'approve':'prompt')+'"');
  }
  return [...lines,end].join('\n');
}
function conflict() {
  return Error(t('Конфликт в config.toml. Проверь существующую запись ff_mcp. Для ручной настройки повтори без --codex.',
    'Config conflict. Review the existing ff_mcp entry in config.toml. Run without --codex for manual settings.'));
}
function configPlan(text,block) {
  const clean = text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const present = clean.split('\n'+end).length===2 && ('\n'+clean+'\n').includes('\n'+block+'\n');
  const rest = present ? clean.replace(block,'') : clean;
  // Never update a hand-edited block. Also catch quoted, dotted and inline TOML forms.
  if (rest.includes(begin) || rest.includes(end)) throw conflict();
  for (const line of rest.split('\n')) {
    if (/^\s*#/.test(line)) continue;
    const key = line.split('=',1)[0].replace(/\\(?:u([\da-fA-F]{4})|U([\da-fA-F]{8}))/g,
      (s,a,b)=>String.fromCodePoint(parseInt(a||b,16))).replace(/[\s"'\[\]]/g,'');
    if (/(?:^|\.)ff_mcp(?:\.|#|$)/i.test(key) || (key==='mcp_servers' && line.includes('='))) throw conflict();
  }
  if (present) return text;
  const eol = text.includes('\r\n')?'\r\n':'\n';
  return text+(text && !text.endsWith('\n')?eol:'')+(text?eol:'')+block.replace(/\n/g,eol)+eol;
}
function configSnapshot(file) {
  const info = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!info) return null;
  if (!info.isFile() || info.nlink!==1) throw conflict();
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes) || text.includes('\0')) throw conflict();
  return text;
}
function planCodex(block) {
  const dir = process.env.CODEX_HOME || path.join(os.homedir(),'.codex');
  if (!path.isAbsolute(dir)) throw Error('CODEX_HOME must be absolute.');
  const file = path.join(dir,'config.toml');
  const before = configSnapshot(file);
  const after = configPlan(before??'',block);
  return () => {
    if (configSnapshot(file)!==before) throw conflict();
    if (before===after) {
      say('Запись ff_mcp уже есть. Конфиг не изменён.','The ff_mcp entry already matches. Config unchanged.');
      return;
    }
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const options = {flag:'wx',mode:0o600};
    const temp = file+'.ff_mcp.'+randomUUID()+'.tmp';
    const backup = file+'.ff_mcp.'+Date.now()+'.bak';
    if (before===null) fs.writeFileSync(file,after,options);
    else {
      fs.writeFileSync(backup,before,options);
      console.log(t('Резервная копия','Backup')+' · '+backup);
      fs.writeFileSync(temp,after,options);
      try {
        if(configSnapshot(file)!==before)throw conflict();
        fs.renameSync(temp,file);
      } finally {fs.rmSync(temp,{force:true});}
    }
    console.log(t('Обновлено','Updated')+' · '+file);
  };
}
async function main() {
  const args = parse();
  if (args.help) return help();
  if (args['build-only']) return console.log(path.join(prepare(),'manifest.json'));
  const trust = ['none',undefined].includes(args.trust) ? new Set() : choices('--trust',args.trust,['read','write']);
  const policy = args.allow===undefined ? await quiz(trust,args.codex) : access(args.allow);
  if (!policy.write && trust.has('write')) throw Error(t('Нельзя доверить запись в режиме чтения.','Cannot trust writes in read-only mode.'));
  const block = codexBlock(trust);
  const connect = args.codex && planCodex(block);
  const manifest = path.join(prepare(policy),'manifest.json');
  if (connect) connect();
  else {
    say('Для ручного подключения в Codex используй этот блок TOML. Не добавляй запись дважды.',
        'Use this TOML block for manual Codex setup. Do not duplicate an existing entry.');
    console.log(block);
    say('Для других MCP-клиентов со stdio','For other stdio MCP clients');
    console.log(JSON.stringify({mcpServers:{ff_mcp:{command:process.execPath,args:[serverPath]}}},null,2));
    say('Правила подтверждения в другом клиенте задаются отдельно.','Set approval rules separately in other clients.');
  }
  console.log('\nFF_MCP · '+manifest);
  say('Перезапусти MCP-клиент. В Figma Desktop импортируй manifest.json через Plugins → Development → Import plugin from manifest. Открой FF_MCP на нужной странице и проверь status.',
      'Restart your MCP client. In Figma Desktop, choose Plugins → Development → Import plugin from manifest and select manifest.json. Run FF_MCP on the target page and check status.');
  say('Папка .local содержит ключи. Никому её не отправляй.','Keep .local private. It contains local keys.');
}

if (require.main===module) main().catch(err=>{console.error('FF_MCP:',err.message);process.exitCode=1;});
