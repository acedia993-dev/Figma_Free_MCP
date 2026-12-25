'use strict';
// Minimal, in-memory Figma model. Exercises FF_MCP validation, conversion and
// permissions. Actual layout, font rendering and undo are left to Figma.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../plugin/scene.js'),'utf8');

function fixture() {
  const permissions={existing:false,resources:false,paused:false};
  const nodes=new Map(),styles=[],fonts=[];
  let serial=0;
  const page={type:'PAGE',id:'0:1',name:'Test page',children:[],selection:[],appendChild};
  function appendChild(n) {
    if(n.parent) n.parent.children=n.parent.children.filter(c=>c!==n);
    this.children.push(n); n.parent=this;
  }
  function create(type) {
    const data=new Map(),n={
      id:'1:'+ ++serial,type,name:type,x:0,y:0,width:100,height:type==='LINE'?0:100,
      getPluginData:k=>data.get(k)||'',setPluginData:(k,v)=>data.set(k,v),
      resize(w,h){ this.width=w; this.height=h; },
      resizeWithoutConstraints(w,h){ this.resize(w,h); },
      remove(){ this.parent.children=this.parent.children.filter(x=>x!==this);this.removed=true; },
      async setFillStyleIdAsync(id){ this.fillStyleId=id; },
      async setTextStyleIdAsync(id){ this.textStyleId=id; },
      async exportAsync(){ return new Uint8Array([0x89,0x50,0x4e,0x47]); }
    };
    if (['FRAME','SECTION','COMPONENT','COMPONENT_SET','GROUP','INSTANCE'].includes(type)) {
      n.appendChild=appendChild;n.children=[];n.layoutMode='NONE';
    }
    if (type==='COMPONENT') n.createInstance=function(){
      const instance=create('INSTANCE');instance.getMainComponentAsync=async()=>this;
      instance.componentProperties={'Label#1:0':{type:'TEXT',value:'Example'}};
      for (const child of this.children){
        const copy=create(child.type);
        for (const k of ['name','locked','characters','fontName']) copy[k]=child[k];
        instance.appendChild(copy);
      }
      return instance;
    };
    if (type==='TEXT') n.fontName={family:'Inter',style:'Regular'}, n.characters='';
    nodes.set(n.id,n); page.appendChild(n);
    return n;
  }
  const figma={
    currentPage:page,root:{name:'Example'},mixed:Symbol('mixed'),
    getNodeByIdAsync:async id=>nodes.get(id),loadFontAsync:async f=>fonts.push(f),
    getLocalPaintStylesAsync:async()=>styles.filter(s=>s.type==='PAINT'),
    getLocalTextStylesAsync:async()=>styles.filter(s=>s.type==='TEXT'),
    createPaintStyle(){ const s={type:'PAINT',id:'s:'+ ++serial};styles.push(s);return s; },
    createTextStyle(){ const s={type:'TEXT',id:'s:'+ ++serial};styles.push(s);return s; },
    base64Encode:bytes=>Buffer.from(bytes).toString('base64')
  };
  for (const type of ['Frame','Component','Rectangle','Ellipse','Text','Line','Polygon','Star','Vector','Section','Slice'])
    figma['create'+type]=()=>create(type.toUpperCase());
  const scope={figma,canEditExisting:()=>permissions.existing,canUseResources:()=>permissions.resources,
    assertContext:()=>{if(permissions.paused) throw Error('Paused');}};
  vm.runInNewContext(source,scope);
  const call=scope.operate;
  return {page,figma,styles,fonts,permissions,create,nodes,call,
    make:spec=>call('create',{spec}),edit:(n,props)=>call('update',{id:n.id,props}),
    add:(n,spec)=>call('append',{id:n.id,spec}),read:n=>call('inspect',{id:n.id,depth:5})};
}

test('pre-existing component, descendants and old instances honor permission switches',async()=>{
  const f=fixture(),original=f.create('COMPONENT'),text=f.create('TEXT');
  text.name='Label';text.characters='Base';original.appendChild(text);
  const instance=original.createInstance();
  const spec={type:'INSTANCE',componentId:original.id,overrides:{Label:'Custom'}};
  await assert.rejects(f.edit(original,{name:'Icon'}),/protected/);
  await assert.rejects(f.add(original,{type:'RECTANGLE'}),/protected/);
  await assert.rejects(f.make(spec),/protected/);
  await assert.rejects(f.edit(instance,{overrides:spec.overrides}),/protected/);
  f.permissions.existing=true;
  await f.edit(original,{name:'Button',layout:'HORIZONTAL'});
  await f.add(original,{type:'RECTANGLE'});
  await f.edit(text,{text:'Template'});
  await f.edit(instance,{x:10,overrides:spec.overrides});
  assert.equal(instance.children[0].characters,'Custom');
  assert.equal(text.characters,'Template');
  assert.equal(instance.x,10);
  const result=await f.make(spec);
  const view=await f.read(result);
  assert.equal(view.componentId,original.id);
  assert.equal(view.componentProperties['Label#1:0'].value,'Example');
  assert.equal(view.children[0].text,'Custom');
  assert.equal(f.nodes.get(result.id).getPluginData('ffMcpCreatedId'),result.id);
  await assert.rejects(f.edit(instance.children[0],{text:'bad'}),/overrides/);
  await assert.rejects(f.edit(instance,{componentId:original.id}),/Only new/);
  await assert.rejects(f.add(instance,{type:'RECTANGLE'}),/overrides/);
  await assert.rejects(f.add(original,spec),/recursively/);
  original.locked=true;
  await assert.rejects(f.edit(text,{text:'bad'}),/Locked/);
  original.locked=false;original.remote=true;
  await assert.rejects(f.edit(original,{x:8}),/remote/);
  f.permissions.existing=false;
  await assert.rejects(f.edit(instance,{x:11}),/protected/);
  await f.edit(result,{overrides:{Label:'My own override'}});
});

test('new component and instance inside a new frame keep the old spec',async()=>{
  const f=fixture();
  const root=await f.make({type:'FRAME',children:[{type:'COMPONENT',children:[{type:'TEXT',name:'Title',text:'Hi'}]}]});
  const instance=await f.add(root,{type:'INSTANCE',componentId:root.children[0].id,overrides:{Title:'Hello'}});
  assert.equal((await f.read(instance)).children[0].text,'Hello');
  const old=f.create('FRAME');
  old.appendChild(f.nodes.get(root.id));
  await assert.rejects(f.edit(instance,{x:700}),/protected/);
});

test('style definitions are gated, reusing an existing style never mutates its definition',async()=>{
  const f=fixture();
  const spec={type:'TEXT',text:'Label',fontSize:14,fillStyle:'Ink',fill:'#123',textStyle:'Body'};
  await assert.rejects(f.make(spec),/resource/);
  assert.equal(f.styles.length,0); assert.equal(f.page.children.length,0);
  f.permissions.resources=true;
  await f.make(spec);
  f.permissions.resources=false;
  const text=await f.make({...spec,fill:'#fff',fontSize:18});
  assert.equal(f.styles.length,2);
  assert.equal(f.styles[0].paints[0].color.r,17/255);
  assert.equal(f.styles[1].fontSize,14);
  assert.equal(f.nodes.get(text.id).textStyleId,f.styles[1].id);
  await assert.rejects(f.edit(text,{fillStyle:'New color',fill:'#fff'}),/resource/);
});

test('layout, gradients, shadows, text and vector data survive scene conversion',async()=>{
  const f=fixture();
  const root=await f.make({type:'FRAME',layout:'HORIZONTAL',wrap:true,counterGap:20,gap:12,padding:[8,9,10,11],
    radius:[1,2,3,4],cornerSmoothing:0.4,effects:[{type:'DROP_SHADOW',y:8,radius:16,color:'#00000040'}],
    fill:{type:'GRADIENT_LINEAR',stops:[{position:0,color:'#345'},{position:1,color:'#ff000000'}]},
    children:[{type:'TEXT',text:'Hello',fontFamily:'Inter',fontStyle:'Bold',alignVertical:'CENTER',sizingHorizontal:'FILL'},
      {type:'VECTOR',vectorPaths:[{data:'M 0 0 L 10 20 L 30 40 Z'}],stroke:'#fff',strokeWidth:1.75,strokeJoin:'ROUND'},
      {type:'STAR',pointCount:6,innerRadius:0.55},{type:'POLYGON',pointCount:3},
      {type:'ELLIPSE',arcData:{startingAngle:0,endingAngle:Math.PI,innerRadius:0.5}}]});
  const view=await f.read(root);
  assert.equal(view.wrap,true);assert.equal(view.counterGap,20);
  assert.equal(view.effects[0].offset.y,8);assert.equal(view.effects[0].color.a,64/255);
  assert.equal(view.fills[0].stops[1].color,'#ff000000');
  assert.equal(view.children[0].fontStyle,'Bold');
  assert.equal(view.children[1].vectorPaths[0].windingRule,'NONZERO');
  assert.equal(view.children[2].innerRadius,0.55);
  assert.equal(view.children[3].pointCount,3);
  assert.equal(view.children[4].arcData.endingAngle,Math.PI);
  assert.equal(view.radius[2],3);
  await f.edit(root,{effects:[],fill:'none'});
  assert.equal(f.nodes.get(root.id).effects.length,0);
  assert.equal((await f.call('export_png',{id:root.id})).png,'iVBORw==');
});

test('sections, grid, slices and preflight checks',async()=>{
  const f=fixture();
  const root=await f.make({type:'SECTION',width:320,height:260,children:[
    {type:'FRAME',layout:'GRID',gridRowCount:2,gridColumnCount:3,gridColumnGap:16,children:[{type:'RECTANGLE'}]},
    {type:'SLICE',width:80,height:80}]});
  const view=await f.read(root);
  assert.equal(root.width,320);
  assert.equal(view.children[0].gridColumnCount,3);assert.equal(view.children[1].type,'SLICE');
  for(const bad of [
    {type:'VECTOR',vectorPaths:[{data:'<svg/>'}]},
    {type:'STAR',pointCount:3.5},{type:'RECTANGLE',radius:[1,2]},
    {type:'FRAME',children:[{type:'SECTION'}]},{type:'RECTANGLE',locked:true},
    {type:'RECTANGLE',fill:{type:'GRADIENT_LINEAR',stops:[{position:1,color:'#000'},{position:0,color:'#fff'}]}},
    {type:'FRAME',effects:[{type:'UNKNOWN',radius:8}]},{type:'FRAME',children:Array(400).fill({type:'TEXT'})}
  ]) await assert.rejects(f.make(bad));
  assert.equal(f.page.children.length,1);
  await assert.rejects(f.call('remove',{id:root.id}),/Unknown tool/);
});

test('permission / page changes while loading fonts stop pending writes',async()=>{
  const f=fixture(),n=f.create('TEXT');
  f.permissions.existing=true;
  f.figma.loadFontAsync=async()=>{f.permissions.existing=false;};
  await assert.rejects(f.edit(n,{text:'changed'}),/protected/);
  f.figma.loadFontAsync=async()=>{f.permissions.paused=true;};
  await assert.rejects(f.make({type:'TEXT',text:'A'}),/Paused/);
  f.permissions.paused=false;
  f.figma.loadFontAsync=async()=>{f.figma.currentPage={id:'0:9'};};
  await assert.rejects(f.make({type:'TEXT',text:'A'}),/page changed/);
  assert.equal(f.page.children.length,1);assert.equal(n.characters,'');
});
