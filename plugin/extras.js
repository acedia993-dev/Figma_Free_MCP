// Additional commands deliberately use named operations, never dynamic property paths or JS.
async function extra(tool,a,jobId) {
  const page=figma.currentPage, tag='ffMcpCreatedId', action=a.action;
  function check(test,message){ if(!test)throw Error(message); }
  function guard(){ assertContext(); check(figma.currentPage.id===page.id,'Page changed'); }
  function onPage(n){
    if(!n || n.removed || n.type==='PAGE' || n.type==='DOCUMENT')return false;
    let p=n.parent;
    while(p && p.type!=='PAGE')p=p.parent;
    return p && p.id===page.id;
  }
  function mine(n){return n.getPluginData(tag)===n.id;}
  function mark(n){n.setPluginData(tag,n.id);return n;}
  function num(v,min,max){check(typeof v==='number' && isFinite(v) && v>=min && v<=max,'Number out of range');return v;}
  function text(v,max){check(typeof v==='string' && v.trim().length && v.length<=max,'Expected a non-empty string');return v;}
  function hex(s){
    check(typeof s==='string' && /^#?([a-f0-9]{3}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(s),'Expected #RGB, #RRGGBB or #RRGGBBAA');
    let h=s.replace('#','');
    if(h.length===3)h=h.split('').map(function(c){return c+c;}).join('');
    function at(i){return parseInt(h.slice(i,i+2),16)/255;}
    return {r:at(0),g:at(2),b:at(4),a:h.length===8?at(6):1};
  }
  async function node(id){
    guard();
    const n=await figma.getNodeByIdAsync(text(id,160));
    guard();check(onPage(n),'Node not on active page');return n;
  }
  function writable(n){
    guard(); check(onPage(n),'Target moved off this page');
    for(let p=n;p.type!=='PAGE';p=p.parent){
      check(!p.locked && !p.remote,'Locked or remote layers are protected');
      check(p===n || p.type!=='INSTANCE','Cannot change the structure of an instance');
      check(mine(p)||canEditExisting(),'Enable editing existing layers first');
    }
  }
  function deep(n){
    writable(n);
    const queue=[n], ids=[];
    while(queue.length){
      const k=queue.pop();
      check(!k.locked && !k.remote && (mine(k)||canEditExisting()),'Contains protected layers');
      ids.push(k.id);
      if('children' in k && k.type!=='INSTANCE'){
        check(queue.length+k.children.length+ids.length<=5000,'Too many descendants');
        for(const c of k.children)queue.push(c);
      }
    }
    return ids;
  }
  function brief(n){
    return {id:n.id,type:n.type,name:n.name.slice(0,240),parentId:n.parent.id,x:n.x,y:n.y,width:n.width,height:n.height};
  }
  async function many(){
    const ids=a.ids||[a.id];
    check(Array.isArray(ids) && ids.length>0 && ids.length<=100 && new Set(ids).size===ids.length,'Pass 1–100 unique ids');
    const ns=await Promise.all(ids.map(node));
    guard(); for(const n of ns)check(onPage(n),'Layer moved');
    return ns;
  }
  function ensureParent(p){
    if(p===page || p.id===page.id)return;
    writable(p);
    check(['FRAME','SECTION','GROUP','COMPONENT'].indexOf(p.type)>=0,'Invalid parent');
  }
  function safeIndex(v,l){if(v===undefined)return l;check(Number.isInteger(v),'Index must be an integer');return num(v,0,l);}
  function placement(n){
    if(a.x!==undefined)n.x=num(a.x,-1e6,1e6);
    if(a.y!==undefined)n.y=num(a.y,-1e6,1e6);
    if(a.name!==undefined)n.name=text(a.name,240);
    return brief(n);
  }
  function uniqueParent(ns){
    const p=ns[0].parent;
    ensureParent(p);
    for(const n of ns){check(n.parent.id===p.id,'Select siblings');deep(n);}
    return p;
  }
  guard();
  if(tool==='query'){
    const root=a.id?await node(a.id):page;
    const offset=a.offset===undefined?0:safeIndex(a.offset,100000);
    const limit=a.limit===undefined?60:num(a.limit,1,200);
    const q=(a.query||'').toLowerCase(), types=a.types||[];
    check(Array.isArray(types)&&types.length<=64 && q.length<=240,'Bad query');
    const hits=[], pending=a.selection?page.selection.slice().reverse():('children' in root?root.children.slice().reverse():[]);
    let count=0, matched=0;
    while(pending.length && count<100000 && hits.length<limit){
      const n=pending.pop(); count++;
      if((!types.length || types.indexOf(n.type)>=0) &&
        (!q || n.name.toLowerCase().indexOf(q)>=0 || (n.type==='TEXT' && n.characters.toLowerCase().indexOf(q)>=0))){
        if(matched++>=offset) hits.push(brief(n));
      }
      if(!a.selection && 'children' in n && (a.insideInstances || n.type!=='INSTANCE')){
        const kids=n.children;
        for(let i=kids.length-1;i>=0;i--)pending.push(kids[i]);
      }
    }
    return {nodes:hits,visited:count,next:pending.length && count<100000?offset+hits.length:null,truncated:!!pending.length};
  }
  if(tool==='export_asset'){
    const n=await node(a.id), format=a.format;
    check(['SVG','PDF','JPG','PNG'].indexOf(format)>=0,'Invalid format');
    const scale=a.scale===undefined?1:num(a.scale,0.01,4);
    const opt={format:format,useAbsoluteBounds:true};
    if(format==='JPG'||format==='PNG'){
      check(Math.max(n.width,n.height)*scale<=8192 && n.width*n.height*scale*scale<=12000000,'Reduce scale');
      opt.constraint={type:'SCALE',value:scale};
    }
    if(format==='SVG')opt.svgOutlineText=a.outline!==false;
    const bytes=await n.exportAsync(opt);
    guard();check(onPage(n)&&bytes.length<=4*1024*1024,'Node moved or export over 4 MiB');
    return {format:format,base64:figma.base64Encode(bytes)};
  }
  if(tool==='catalog'||tool==='resource'){
    if(tool==='resource')check(canUseResources(),'Enable styles and variables first');
    return manageResources(tool,a,{node:node,writable:writable,guard:guard,check:check,hex:hex});
  }
  if(tool==='view'){
    const ns=await many();
    if(action==='select') page.selection=ns;
    else if(action==='focus')figma.viewport.scrollAndZoomIntoView(ns);
    else throw Error('Use select or focus');
    return ns.map(brief);
  }
  if(tool==='remove'){
    check(a.confirm===a.id && canDelete(),'Enable deletion and repeat exact id');
    const n=await node(a.id), before=deep(n), prior=brief(n);
    check(n.parent.type!=='GROUP'||n.parent.children.length>1,'Would also remove empty group');
    check(n.parent.type!=='COMPONENT_SET','Cannot delete a variant individually');
    const title=n.name.replace(/[\x00-\x1F\u202A-\u202E\u2066-\u2069]/g,' ').slice(0,110);
    const summary=n.type+'   '+n.id+'   ·   '+before.length+'\n'+title;
    check(await confirmAction(jobId,summary),'Deletion cancelled');
    guard();
    check(canDelete() && onPage(n) && n.parent.id===prior.parentId && n.name.slice(0,240)===prior.name &&
      deep(n).join('|')===before.join('|'),'Target changed during confirmation');
    check(n.parent.type!=='GROUP'||n.parent.children.length>1,'Would also remove empty group');
    n.remove();return {removed:prior};
  }
  if(tool==='arrange'){
    const ns=await many(), n=ns[0];
    const dest=a.parentId && a.parentId!==page.id ? await node(a.parentId) : page;
    guard();
    if(a.x!==undefined)num(a.x,-1e6,1e6);
    if(a.y!==undefined)num(a.y,-1e6,1e6);
    if(a.name!==undefined)text(a.name,240);
    if(action==='group'||action==='variants'||['union','subtract','intersect','exclude'].indexOf(action)>=0){
      const p=uniqueParent(ns);
      check(ns.length>=2,'Need at least two sibling layers');
      const index=safeIndex(a.index,p.children.length);
      let result;
      if(action==='variants'){
        check(ns.every(function(k){return k.type==='COMPONENT';}),'Variants require components');
        result=figma.combineAsVariants(ns,p,index);
      }else if(action==='group')result=figma.group(ns,p,index);
      else {
        check(ns.every(function(k){return ['VECTOR','RECTANGLE','ELLIPSE','STAR','POLYGON','BOOLEAN_OPERATION'].indexOf(k.type)>=0;}),'Boolean operations require shapes');
        result=figma[action](ns,p,index);
      }
      return placement(mark(result));
    }
    check(ns.length===1,'Expected a single id');
    deep(n);
    if(action==='clone'){
      const owner=a.parentId?dest:n.parent;
      ensureParent(owner);
      const copy=mark(n.clone());
      function walk(p){if('children' in p && p.type!=='INSTANCE')for(const c of p.children){mark(c);walk(c);}}
      try{
        if(copy.parent.id!==owner.id)owner.appendChild(copy);
        walk(copy);return placement(copy);
      }catch(e){if(!copy.removed)copy.remove();throw e;}
    }
    if(action==='move' || action==='reorder'){
      const parent=action==='reorder'?n.parent:dest;
      ensureParent(parent);
      for(let p=parent;p;p=p.parent)check(p.id!==n.id,'Circular parent');
      check(n.parent.type!=='COMPONENT_SET','Cannot move a variant out of its set');
      check(n.parent.id===parent.id || n.parent.type!=='GROUP' || n.parent.children.length>1,'Would empty group');
      const last=parent.children.length-(n.parent.id===parent.id?1:0);
      parent.insertChild(safeIndex(a.index,last),n);return placement(n);
    }
    throw Error('Unknown arrange action');
  }
  if(tool==='component'){
    const n=await node(a.id);
    writable(n);
    if(action==='convert'){
      deep(n);
      for(let p=n;p.type!=='PAGE';p=p.parent)check(['COMPONENT','COMPONENT_SET','INSTANCE'].indexOf(p.type)<0,'Cannot convert nested component or instance');
      return brief(mark(figma.createComponentFromNode(n)));
    }
    if(action==='instance'){
      const p=a.parentId && a.parentId!==page.id?await node(a.parentId):page;
      ensureParent(p);writable(n);check(n.type==='COMPONENT','Expected a component');
      for(let k=p;k;k=k.parent)check(k.id!==n.id,'Circular instance');
      if(a.name!==undefined)text(a.name,240);
      if(a.x!==undefined)num(a.x,-1e6,1e6);
      if(a.y!==undefined)num(a.y,-1e6,1e6);
      const inst=mark(n.createInstance());
      try{p.appendChild(inst);return placement(inst);}catch(e){if(!inst.removed)inst.remove();throw e;}
    }
    if(action==='swap'){
      const master=await node(a.componentId);
      writable(master);writable(n);
      check(n.type==='INSTANCE' && master.type==='COMPONENT','Expected instance and component');
      for(let p=n.parent;p;p=p.parent) check(p.id!==master.id,'Circular instance');
      n.swapComponent(master);
    }else if(action==='set'){
      check(n.type==='INSTANCE' && a.properties && typeof a.properties==='object' && !Array.isArray(a.properties),'Expected an instance and properties');
      const current=n.componentProperties, keys=Object.keys(a.properties);
      check(keys.length>0 && keys.length<=100,'Expected 1–100 properties');
      for(const k of keys){
        check(Object.prototype.hasOwnProperty.call(current,k),'Unknown property. Inspect exact keys including # suffix.');
        const value=a.properties[k],type=current[k].type;
        check(type==='BOOLEAN'?typeof value==='boolean':typeof value==='string' && value.length<=20000,'Invalid value');
        if(type==='INSTANCE_SWAP'){
          const c=await node(value);writable(c);check(c.type==='COMPONENT','Expected local component');
        }
      }
      writable(n);n.setProperties(a.properties);
    }else if(action==='define'){
      check(n.type==='COMPONENT' || n.type==='COMPONENT_SET','Expected a component or set');
      check(['BOOLEAN','TEXT','INSTANCE_SWAP'].indexOf(a.propertyType)>=0,'Invalid property type');
      if(a.propertyType==='INSTANCE_SWAP'){
        const master=await node(a.value);writable(master);check(master.type==='COMPONENT','Expected local component');
      }
      check(a.propertyType==='BOOLEAN'?typeof a.value==='boolean':typeof a.value==='string' && a.value.length<=20000,'Invalid default');
      writable(n);
      return {id:n.id,key:n.addComponentProperty(text(a.name,200),a.propertyType,a.value)};
    }else if(action==='link'){
      const target=await node(a.targetId);
      writable(n);writable(target);
      check(n.type==='COMPONENT'||n.type==='COMPONENT_SET','Expected a component or set');
      let p=target.parent;
      while(p && p.id!==n.id && p.type!=='PAGE')p=p.parent;
      check(p && p.id===n.id && 'componentPropertyReferences' in target,'Target must be a sublayer of this component');
      const prop=n.componentPropertyDefinitions[text(a.key,300)];
      check(prop && ['TEXT','BOOLEAN','INSTANCE_SWAP'].indexOf(prop.type)>=0,'Invalid definition');
      const field=prop.type==='TEXT'?'characters':prop.type==='BOOLEAN'?'visible':'mainComponent';
      check(field==='visible' || (field==='characters' && target.type==='TEXT') || (field==='mainComponent' && target.type==='INSTANCE'),'Property does not match target');
      const refs=Object.assign({},target.componentPropertyReferences||{});refs[field]=a.key;target.componentPropertyReferences=refs;
      return {id:target.id,field:field,key:a.key};
    }else throw Error('Unknown component action');
    return brief(n);
  }
  if(tool==='design'){
    if(action==='svg'){
      const p=a.parentId && a.parentId!==page.id?await node(a.parentId):page;
      ensureParent(p);
      const svg=text(a.svg,1000000);
      check(/^\s*<svg[\s>]/i.test(svg) && !/<(?:script|image|foreignObject|iframe|style|animate)|<!|\bon[a-z]+\s*=|\bhref\s*=|url\(\s*[^#]|@import/i.test(svg),'Use self-contained SVG paths without external content');
      if(a.x!==undefined)num(a.x,-1e6,1e6);
      if(a.y!==undefined)num(a.y,-1e6,1e6);
      if(a.name!==undefined)text(a.name,240);
      const root=figma.createNodeFromSvg(svg);
      try{
        const list=root.findAll();check(list.length<=2000,'Too many SVG layers');
        mark(root);for(const l of list)mark(l);
        p.appendChild(root);return placement(root);
      }catch(e){if(!root.removed)root.remove();throw e;}
    }
    const n=await node(a.id);writable(n);
    if(action==='range'){
      check(n.type==='TEXT' && Number.isInteger(a.start) && Number.isInteger(a.end),'Expected TEXT and integer range');
      const s=num(a.start,0,n.characters.length-1),e=num(a.end,s+1,n.characters.length);
      const fonts=n.getRangeAllFontNames(s,e), old=n.characters;
      if(a.font)fonts.push({family:text(a.font.family,150),style:text(a.font.style,150)});
      check(fonts.length<=64,'Too many fonts');
      if(a.size!==undefined)num(a.size,1,1000);
      if(a.decoration!==undefined)check(['NONE','UNDERLINE','STRIKETHROUGH'].indexOf(a.decoration)>=0,'Invalid decoration');
      const c=a.fill?hex(a.fill):null;
      await Promise.all(fonts.map(function(f){return figma.loadFontAsync(f);}));
      writable(n);check(n.characters===old,'Text changed during operation');
      if(a.font)n.setRangeFontName(s,e,{family:a.font.family,style:a.font.style});
      if(a.size!==undefined)n.setRangeFontSize(s,e,a.size);
      if(c)n.setRangeFills(s,e,[{type:'SOLID',color:{r:c.r,g:c.g,b:c.b},opacity:c.a}]);
      if(a.decoration)n.setRangeTextDecoration(s,e,a.decoration);
    }else if(action==='mask'){
      check('isMask' in n && typeof a.enabled==='boolean','Expected maskable layer and enabled flag');
      if(a.maskType)check(['ALPHA','VECTOR','LUMINANCE'].indexOf(a.maskType)>=0,'Invalid mask type');
      n.isMask=a.enabled;if(a.maskType)n.maskType=a.maskType;
    }else if(action==='rescale'){
      deep(n);check(typeof n.rescale==='function','Not scalable');n.rescale(num(a.factor,0.01,100));
    }else throw Error('Unknown design action');
    return brief(n);
  }
  if(tool==='prototype'){
    const n=await node(a.id);
    check(typeof n.setReactionsAsync==='function','Layer does not support reactions');
    const t=a.trigger||'ON_CLICK';
    check(['ON_CLICK','ON_HOVER','ON_PRESS','ON_DRAG'].indexOf(t)>=0,'Invalid trigger');
    let effect;
    if(action==='back'||action==='close')effect={type:action.toUpperCase()};
    else {
      const dest=await node(a.targetId);
      check(['navigate','changeTo','overlay','scrollTo'].indexOf(action)>=0,'Invalid action');
      const nav={navigate:'NAVIGATE',changeTo:'CHANGE_TO',overlay:'OVERLAY',scrollTo:'SCROLL_TO'}[action];
      effect={type:'NODE',destinationId:dest.id,navigation:nav,transition:null,preserveScrollPosition:false};
      if(a.duration!==undefined)effect.transition={type:'DISSOLVE',easing:{type:'EASE_OUT'},duration:num(a.duration,0.01,5)};
    }
    writable(n);
    check(n.reactions.length<100,'Too many interactions');
    await n.setReactionsAsync(n.reactions.concat([{trigger:{type:t},actions:[effect]}]));
    writable(n);return {id:n.id,reactions:n.reactions};
  }
  throw Error('Unknown command');
}
if(typeof module!=='undefined' && module.exports)module.exports=extra;
