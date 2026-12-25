'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Isolate the same scripts the plugin concatenates. Stub only the Figma API boundary.
const read = file => fs.readFileSync(path.join(__dirname,'..','plugin',file + '.js'),'utf8');
const vars = new Map(), collections = new Map(), styles = new Map();
let sequence = 0, resources = true, existing = false, active = true;
let afterFont = () => {}, afterLookup = () => {};
function make(map,props) {
  const data = {};
  const item = {id:'local:'+(++sequence),remote:false,
    setPluginData(k,v){ data[k] = v; }, getPluginData(k){ return data[k] || ''; },...props};
  map.set(item.id,item);
  return item;
}
const variables = {
  async getVariableByIdAsync(id) { return vars.get(id); },
  async getVariableCollectionByIdAsync(id) { return collections.get(id); },
  async getLocalVariablesAsync() { return [...vars.values()]; },
  async getLocalVariableCollectionsAsync() { return [...collections.values()]; },
  createVariableCollection(name) {
    return make(collections,{name,defaultModeId:'m0',modes:[{modeId:'m0',name:'Mode 1'}],variableIds:[],
      addMode(name){const modeId = 'm'+this.modes.length; this.modes.push({modeId,name}); return modeId;},
      renameMode(id,name){this.modes.find(m=>m.modeId===id).name = name;}});
  },
  createVariable(name,collection,resolvedType) {
    const obj = make(vars,{name,resolvedType,variableCollectionId:collection.id,valuesByMode:{},
      setValueForMode(modeId,value) { this.valuesByMode[modeId] = value; }});
    collection.variableIds.push(obj.id);
    return obj;
  },
  createVariableAlias(v){return {type:'VARIABLE_ALIAS',id:v.id};},
  setBoundVariableForPaint(p,field,v){
    return {...p,boundVariables:{[field]:this.createVariableAlias(v)}};
  }
};
const figma = {
  variables,
  async getStyleByIdAsync(id) { afterLookup(); return styles.get(id); },
  async loadFontAsync(font){assert.ok(font.family && font.style); afterFont();},
  async listAvailableFontsAsync(){return [{fontName:{family:'Inter',style:'Regular'}}];}
};
for (const kind of ['Paint','Text','Effect','Grid']) {
  const type = kind.toUpperCase();
  figma['create'+kind+'Style'] = () => make(styles,{type,name:'Untitled',paints:[],effects:[],layoutGrids:[]});
  figma['getLocal'+kind+'StylesAsync'] = async () => [...styles.values()].filter(s=>s.type===type);
}
const node = {id:'1:1',type:'TEXT',fontName:{family:'Inter',style:'Regular'},characters:'Hi',
  width:10,visible:true,fills:[{type:'SOLID',color:{r:1,g:1,b:1}}],boundVariables:{},
  setBoundVariable(k,v){this.boundVariables[k] = v.id;},
  setExplicitVariableModeForCollection(c,id){this.mode = [c.id,id];},
  async setFillStyleIdAsync(id){this.fillStyleId = id;},
  async setTextStyleIdAsync(id){this.textStyleId = id;}
};
const ctx = {
  guard(){if(!active) throw Error('Paused');},
  check(value,msg){if(!value) throw Error(msg);},
  writable(n){if(n.locked) throw Error('Locked');},
  async node(id){if(id!==node.id) throw Error('Off page'); return node;},
  hex(value){assert.equal(value,'#ff0000'); return {r:1,g:0,b:0,a:1};}
};
const run = vm.runInNewContext(read('scene') + '\n;\n' + read('resources') + '\n;manageResources',
  {figma, canEditExisting:()=>existing, canUseResources:()=>resources});
const change = (action,opts) => run('resource',{action,...opts},ctx);
const catalog = (kind,opts={}) => run('catalog',{kind,...opts},ctx);
const bind = (field,v,more) => change('bind',{id:node.id,field,variableId:v.id,...more});
const fails = (promise,pattern) => assert.rejects(promise,pattern);

(async () => {
  const color = await change('style',{styleType:'PAINT',name:'Primary',data:{paints:['#f00']}});
  assert.equal(color.createdByBridge,true);
  assert.equal(color.data.paints[0].color.r,1);
  await change('style',{id:color.id,name:'Accent'});
  assert.equal((await catalog('styles',{id:color.id})).name,'Accent');
  const typography = await change('style',{styleType:'TEXT',name:'Body',data:{fontSize:13,lineHeight:20}});
  assert.equal(typography.data.lineHeight.value,20);
  const effect = await change('style',{styleType:'EFFECT',name:'Soft',data:{effects:[{type:'DROP_SHADOW',radius:8,y:4}]}});
  assert.equal(effect.data.effects[0].offset.y,4);
  const grid = await change('style',{styleType:'GRID',name:'Desktop',data:{layoutGrids:[{pattern:'COLUMNS',count:12,gutterSize:16}]}});
  assert.equal(grid.data.layoutGrids[0].count,12);
  assert.equal((await catalog('styles',{offset:1,limit:2})).nextOffset,3);
  assert.equal((await catalog('fonts',{query:'inter'})).items[0].family,'Inter');
  assert.equal((await catalog('styles',{query:'Accent'})).total,1);
  await change('applyStyle',{id:node.id,field:'text',styleId:typography.id});
  assert.equal(node.textStyleId,typography.id);
  await fails(change('applyStyle',{id:node.id,field:'fill',styleId:typography.id}),/Incompatible/);
  await fails(change('applyStyle',{id:'off',field:'fill',styleId:color.id}),/Off page/);
  await fails(change('style',{id:color.id,data:{paints:[{type:'IMAGE',url:'forbidden'}]}}),/Unknown|Invalid/);
  await fails(change('style',{styleType:'GRID',name:'Bad',data:{layoutGrids:[{pattern:'COLUMNS',count:0}]}}),/Number/);
  await fails(change('style',{styleType:'TEXT',name:'Bad',data:{setPluginData:true}}),/Unexpected/);
  assert.equal(styles.size,4);
  const cid = (await change('collection',{name:'Theme'})).id;
  await change('mode',{collectionId:cid,modeId:'m0',name:'Light'});
  const dark = await change('mode',{collectionId:cid,name:'Dark'});
  assert.equal((await catalog('collections',{id:cid})).modes[0].name,'Light');
  const addVar = (name,variableType,value) => change('variable',{name,collectionId:cid,variableType,value});
  const red = await addVar('Red','COLOR','#ff0000'), alias = await addVar('Danger','COLOR',{aliasId:red.id});
  const width = await addVar('Width','FLOAT',0), show = await addVar('Show','BOOLEAN',false);
  const label = await addVar('Label','STRING','');
  assert.equal((await catalog('variables',{id:alias.id})).valuesByMode.m0.id,red.id);
  await fails(change('variable',{id:red.id,value:{aliasId:alias.id}}),/Cyclic/);
  await fails(change('variable',{id:red.id,value:{aliasId:width.id}}),/mismatch/);
  await fails(change('variable',{id:width.id,value:1,modeId:'bad'}),/outside/);
  await change('variable',{id:width.id,value:44,modeId:dark.modeId});
  assert.equal(vars.get(width.id).valuesByMode.m1,44);
  await change('setMode',{id:node.id,collectionId:cid,modeId:dark.modeId});
  assert.deepEqual(node.mode,[cid,'m1']);
  await bind('width',width);
  await bind('visible',show);
  await bind('characters',label);
  assert.deepEqual(node.boundVariables,{width:width.id,visible:show.id,characters:label.id});
  const before = node.fills;
  await bind('fill',red);
  assert.equal(node.fills[0].boundVariables.color.id,red.id);
  assert.equal(before[0].boundVariables,undefined);
  await fails(bind('fill',width),/Incompatible/);
  await fails(bind('remove',width),/Unsupported/);
  await fails(bind('fill',red,{index:8}),/Number/);
  node.locked = true;
  await fails(bind('width',width),/Locked/);
  node.locked = false;
  const original = figma.createPaintStyle();
  await fails(change('style',{id:original.id,name:'Denied'}),/existing/);
  existing = true;
  await change('style',{id:original.id,name:'Allowed'});
  original.remote = true;
  await fails(change('style',{id:original.id,name:'Denied'}),/local/);
  assert.equal(original.name,'Allowed');
  assert.equal((await catalog('styles')).total,4);
  vars.get(red.id).remote = true;
  await fails(bind('fill',red),/local/);
  collections.get(cid).isExtension = true;
  await fails(change('variable',{id:width.id,value:4}),/local/);
  afterFont = () => {active = false;};
  await fails(change('style',{id:typography.id,data:{fontSize:18}}),/Paused/);
  assert.equal(styles.get(typography.id).fontSize,13);
  active = true;
  afterLookup = () => {resources = false;};
  await fails(change('style',{id:color.id,name:'Denied'}),/Enable/);
  await fails(change('collection',{name:'Denied'}),/Enable/);
  assert.equal((await catalog('styles',{id:color.id})).name,'Accent');
  await fails(catalog('variables',{limit:10000}),/Number/);
  await fails(catalog('styles',{action:'style'}),/Unexpected/);
  await fails(run('resource',{action:'remove'},ctx),/Enable/);
  console.log('Resources OK: styles, fonts, modes, variables, aliases, bindings, page and permission checks');
})().catch(err=>{console.error(err); process.exitCode = 1;});
