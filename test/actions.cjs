'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function fixture(){
  const nodes=new Map(), answers=[], events={};
  let seq=0, undo=0, input;
  const page={id:'0:1',type:'PAGE',name:'Page 1',children:[],selection:[],appendChild};
  function appendChild(n){
    n.parent.children=n.parent.children.filter(x=>x!==n);
    this.children.push(n);n.parent=this;
  }
  function layer(parent,type,name,own=true){
    const data={};
    const node={id:'1:'+(++seq),name,type,parent,children:[],locked:false,removed:false,
      appendChild, x:0,y:0,width:20,height:30,
      setPluginData(k,v){data[k]=v;},getPluginData(k){return data[k]||'';},
      remove(){this.removed=true;parent.children=parent.children.filter(n=>n!==this);},
      clone(){return layer(page,type,name);}};
    if(own)node.setPluginData('ffMcpCreatedId',node.id);
    nodes.set(node.id,node);parent.children.push(node);return node;
  }
  const api={currentPage:page,root:{name:'Sample'},getNodeByIdAsync:async k=>nodes.get(k),
    commitUndo(){undo++;},showUI(){},on(k,fn){events[k]=fn;},ui:{postMessage(m){answers.push(m);}},
    combineAsVariants(ns,parent){
      const set=layer(parent,'COMPONENT_SET','Set',false);
      ns.forEach(n=>set.appendChild(n));return set;
    }};
  const scope=vm.createContext({figma:api,__html__:'',console});
  const read=f=>fs.readFileSync(path.join(__dirname,'..','plugin',f+'.js'),'utf8');
  vm.runInContext(['scene','resources','extras','main'].map(read).join('\n;\n'),scope);
  const channel='b'.repeat(32),session='e'.repeat(32);
  const send=(kind,data={})=>api.ui.onmessage({kind,channel,...data});
  const policy={write:true,existing:false,resources:false,remove:true};
  send('init',{policy});
  async function run(tool,args={}){
    const id='job'+(++seq);
    await send('request',{job:{id,session,expires:Date.now()+24000,tool,args:{session,...args}}});
    const result=answers.find(m=>m.id===id&&m.kind==='done');assert.ok(result);
    return result;
  }
  return {page,layer,answers,send,run,policy,api,events,undo:()=>undo};
}
test('real entry point honors policy and page binding',async()=>{
  const f=fixture(), old=f.layer(f.page,'FRAME','Old',false);
  assert.equal((await f.run('status')).value.file,'Sample');
  assert.match((await f.run('arrange',{action:'clone',id:old.id})).error,/existing/);
  await f.send('policy',{policy:{...f.policy,existing:true}});
  assert.equal((await f.run('arrange',{action:'clone',id:old.id})).value.type,'FRAME');
  await f.send('policy',{policy:{write:false}});
  assert.match((await f.run('arrange',{action:'clone',id:old.id})).error,/Read-only/);
  f.api.currentPage={id:'0:2'};f.events.currentpagechange();f.api.currentPage=f.page;
  await f.send('pause',{value:false});assert.match((await f.run('status')).error,/changed/);
});
test('cloning inside a frame restores parent before variants are combined',async()=>{
  const f=fixture(),p=f.layer(f.page,'FRAME','Parent'),m=f.layer(p,'COMPONENT','State=On');
  const copy=(await f.run('arrange',{action:'clone',id:m.id,name:'State=Off'})).value;
  assert.equal(copy.parentId,p.id);
  const result=await f.run('arrange',{action:'variants',ids:[m.id,copy.id],name:'Button'});
  assert.equal(result.value.type,'COMPONENT_SET');
  const hits=await f.run('query',{types:['COMPONENT'],query:'state=of'});
  assert.equal(hits.value.nodes[0].id,copy.id);assert.equal(f.page.children.length,1);
});
test('deletion needs a matching id, active decision and unchanged target',async()=>{
  const f=fixture(),target=f.layer(f.page,'FRAME','Scratch');
  const args={id:target.id,confirm:target.id};
  assert.match((await f.run('remove',{...args,confirm:'x'})).error,/deletion/);
  const wait=()=>new Promise(resolve=>setImmediate(resolve));
  async function approval(change,allow=true){
    const promise=f.run('remove',args);await wait();
    const q=f.answers.at(-1);assert.equal(q.kind,'confirm');
    await f.send('decision',{id:'wrong',allow:true});assert.equal(target.removed,false);
    await change();
    await f.send('decision',{id:q.id,allow});return promise;
  }
  assert.match((await approval(()=>{},false)).error,/cancelled/);
  assert.match((await approval(()=>f.layer(target,'TEXT','New'))).error,/changed/);
  target.children[0].locked=true;assert.match((await f.run('remove',args)).error,/protected/);
  target.children[0].locked=false;
  assert.match((await approval(()=>f.send('pause',{value:true}))).error,/cancelled/);
  assert.equal(target.removed,false);assert.equal(f.undo(),0);
  await f.send('pause',{value:false});await f.send('policy',{policy:f.policy});
  assert.equal((await approval(()=>{})).value.removed.id,target.id);assert.equal(f.undo(),1);
});
test('reject external SVG, remote targets and unsupported commands',async()=>{
  const f=fixture();
  const remote=f.layer(f.page,'COMPONENT','Library');remote.remote=true;
  assert.match((await f.run('component',{action:'instance',id:remote.id})).error,/remote/);
  assert.match((await f.run('design',{action:'svg',svg:'<svg><image href="https://example.invalid/"/></svg>'})).error,/self-contained/);
  assert.match((await f.run('unsupported')).error,/Unknown/);
});
