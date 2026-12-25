// Bind every request to the document, page, session and permission epoch that accepted it.
const activePage = figma.currentPage;
let suspended = false, switched = false, running = false, channel = '', deadline = 0;
let epoch = 0, atStart = 0, pendingDecision = null;
let policy = {write:false, existing:false, resources:false, remove:false};
function canEditExisting(){return policy.write && policy.existing && !suspended;}
function canUseResources(){return policy.write && policy.resources && !suspended;}
function canDelete(){return policy.write && policy.remove && !suspended;}
function assertContext(){
  if (switched || suspended || atStart !== epoch || activePage.id !== figma.currentPage.id)
    throw Error('Page or permissions changed. Verify status before continuing.');
  if(Date.now()>deadline) throw Error('Request expired. Inspect before repeating.');
}
function note(kind,values){figma.ui.postMessage(Object.assign({kind:kind,channel:channel},values||{}));}
function revoke(){
  epoch++;
  if(pendingDecision) pendingDecision.resolve(false);
  pendingDecision=null;
  policy={write:false,existing:false,resources:false,remove:false};
}
function setPolicy(p){
  revoke();
  if(!p||suspended||switched)return;
  policy.write=p.write===true;
  for(const key of ['existing','resources','remove']) policy[key]=policy.write && p[key]===true;
}
function confirmAction(id,summary){
  assertContext();
  if(!canDelete()) throw Error('Enable deletion in the plugin first.');
  return new Promise(function(resolve){
    pendingDecision={id:id,resolve:resolve};
    note('confirm',{id:id,summary:summary});
  });
}
figma.showUI(__html__,{width:328,height:350,themeColors:true,title:'FF_MCP'});
figma.on('currentpagechange',function(){
  if(figma.currentPage.id!==activePage.id){
    suspended=true; switched=true; revoke(); note('changed');
  }
});
figma.ui.onmessage=async function(m){
  if(!m)return;
  if(m.kind==='init'&&!channel && typeof m.channel==='string' && /^[a-f0-9]{32}$/.test(m.channel)){
    channel=m.channel;setPolicy(m.policy);
    note('ready',{file:figma.root.name,page:activePage.name});return;
  }
  if(!channel||channel!==m.channel)return;
  if(m.kind==='stop'){suspended=true;revoke();figma.closePlugin();return;}
  if(m.kind==='pause'){revoke();suspended=m.value!==false||switched||activePage.id!==figma.currentPage.id;return;}
  if(m.kind==='policy'){setPolicy(m.policy);return;}
  if(m.kind==='decision'){
    if(pendingDecision && m.id===pendingDecision.id){
      pendingDecision.resolve(m.allow===true); pendingDecision=null;
    }
    return;
  }
  if(m.kind!=='request'||!m.job)return;
  const job=m.job;
  if(running){
    if(pendingDecision && Date.now()>deadline)pendingDecision.resolve(false);
    note('done',{id:job.id,error:'Busy. Check the plugin.'});return;
  }
  running=true; deadline=Math.min(Number(job.expires)||0,Date.now()+25000);atStart=epoch;
  try {
    assertContext();
    const a=job.args||{},tool=job.tool;
    const read=['status','inspect','export_png','export_asset','query','catalog'].indexOf(tool)>=0;
    if(tool!=='status' && (!job.session || a.session!==job.session)) throw Error('Invalid session.');
    if(!read&&!policy.write) throw Error('Read-only. Enable writing in FF_MCP.');
    const basic=['status','inspect','export_png','create','update','append'].indexOf(tool)>=0;
    const result=basic ? await operate(tool,a) : await extra(tool,a,job.id);
    assertContext();
    if(tool==='status'){result.session=job.session;result.editExisting=canEditExisting();result.policy=policy;}
    if(!read && tool!=='view') figma.commitUndo();
    note('done',{id:job.id,value:result});
  }catch(e){
    note('done',{id:job.id,error:String(e.message||e).slice(0,600)});
  }finally{running=false;deadline=0;pendingDecision=null;}
};
