'use strict';
// A single ephemeral broker is shared by concurrent stdio clients on this PC.
const http = require('node:http');
const {randomUUID,timingSafeEqual} = require('node:crypto');
const HOST='127.0.0.1', PORT=17174, address=HOST+':'+PORT;
const MAX=10*1024*1024;
const writers=['create','append','update','arrange','component','resource','design','prototype','view','remove'];
const actions=['status','inspect','export_png','export_asset','query','catalog',...writers];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const offline='Open FF_MCP in Figma Desktop on your target page and check that it is not paused.';
function checkKey(req,key) {
  const given=Buffer.from(req.headers.authorization||''), correct=Buffer.from('Bearer '+key);
  return given.length===correct.length && timingSafeEqual(given,correct);
}
function send(res,code,object) {
  if(res.destroyed || res.writableEnded) return;
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(object));
}
function makeBroker(keys) {
  let link=null, listener=null, current=null;
  const fail=(res,error)=>send(res,200,{error});
  function clearPoll(body={}) {
    if(!listener)return;
    const prev=listener; listener=null;
    clearTimeout(prev.timer);send(prev.res,200,body);
  }
  function finish(data) {
    if(!current)return;
    const job=current;current=null;
    clearTimeout(job.timer); send(job.res,200,data);
  }
  function dispatch() {
    if(!listener || !current || current.sent)return;
    current.sent=true;
    clearPoll({job:current.data});
  }
  async function request(req,res) {
    const isPlugin=req.url==='/poll'||req.url==='/reply';
    if(![address,'localhost:'+PORT].includes(req.headers.host) || (!isPlugin && req.url!=='/call'))return send(res,404,{});
    const origin=req.headers.origin;
    if(origin && (!isPlugin || !['null','https://www.figma.com','https://figma.com'].includes(origin))) return send(res,403,{});
    if(isPlugin){
      res.setHeader('Access-Control-Allow-Origin',origin||'*');
      res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','authorization, content-type');
      res.setHeader('Access-Control-Max-Age','600');
      if(req.headers['access-control-request-private-network']==='true')res.setHeader('Access-Control-Allow-Private-Network','true');
      if(req.method==='OPTIONS')return send(res,204,{});
    }
    if(req.method!=='POST'||!checkKey(req,isPlugin?keys.plugin:keys.client))return send(res,401,{});
    if(!/^application\/json\b/i.test(req.headers['content-type']||''))return send(res,415,{});
    const chunks=[];let n=0;
    for await(const buf of req) {
      n+=buf.length; if(n>MAX)return send(res,413,{});
      chunks.push(buf);
    }
    const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!b || typeof b!=='object')return send(res,400,{});
    if(isPlugin){
      if(typeof b.session!=='string'||!/^[a-f0-9]{32}$/.test(b.session))return send(res,400,{});
      if(req.url==='/reply'){
        if(!current || b.session!==link.session || b.id!==current.data.id || !current.sent) return send(res,409,{});
        link.last=Date.now();
        finish(b.error?{error:String(b.error).slice(0,600)}:{value:b.value});
        return send(res,200,{ok:true});
      }
      if(link && link.session!==b.session && (current||listener||Date.now()-link.last<4500))return send(res,409,{error:'Another plugin is active'});
      link={session:b.session,last:Date.now()};
      clearPoll();
      const p=listener={res,timer:setTimeout(()=>clearPoll(),8000)};
      res.on('close',()=>{clearTimeout(p.timer);if(listener===p)listener=null;});
      dispatch();return;
    }
    if(!actions.includes(b.tool))return fail(res,'Unknown tool');
    if(b.tool!=='status' && (!b.args || b.args.session!==b.session))return fail(res,'Mismatched session');
    if(b.tool==='remove' && (typeof b.args.id!=='string'||!b.args.id||b.args.confirm!==b.args.id))return fail(res,'Check confirmation');
    if(current)return fail(res,'Busy. Wait for the previous command to finish.');
    if(!link||(!listener && Date.now()-link.last>3500))return fail(res,offline);
    if(b.tool!=='status' && b.session!==link.session)return fail(res,'Session changed. Call status and verify the current page first.');
    const data={id:randomUUID(),session:link.session,tool:b.tool,args:b.args||{},expires:Date.now()+25000};
    const job=current={res,data,sent:false,timer:setTimeout(()=>finish({error:current&&current.sent?'Result unknown. Inspect before repeating.':'Not delivered. Check the Figma plugin.'}),26000)};
    res.on('close',()=>{if(current===job&&!job.sent)finish({error:'Disconnected'});});
    dispatch();
  }
  const server=http.createServer({requestTimeout:12000,headersTimeout:7000},(req,res)=>{request(req,res).catch(()=>send(res,400,{}));});
  server.maxConnections=36;
  server.on('close',()=>{clearPoll();finish({error:'Broker closed'});});
  return server;
}
function start(keys){
  const server=makeBroker(keys);
  let owner=false, closed=false, pending=null;
  async function elect(){
    if(owner||closed)return;
    if(!pending) pending=new Promise((resolve,reject)=>{
      function error(e){server.off('listening',ready);if(e.code==='EADDRINUSE')resolve();else reject(e);}
      function ready(){server.off('error',error);owner=true;resolve();}
      server.once('error',error);server.once('listening',ready);server.listen(PORT,HOST);
    }).finally(()=>{pending=null;});
    return pending;
  }
  const initial=elect();
  const interval=setInterval(()=>{if(!owner)elect().catch(()=>{});},3800);
  interval.unref();
  async function invoke(tool,args,retry=tool==='status'?12:0){
    await initial;
    const body=JSON.stringify({tool,session:args.session,args});
    if(Buffer.byteLength(body)>MAX)throw Error('Request over 10 MiB.');
    const r=await fetch('http://'+address+'/call',{method:'POST',redirect:'error',headers:{authorization:'Bearer '+keys.client,'content-type':'application/json'},body,signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw Error('Wrong local service or local key. Check port '+PORT);
    const data=await r.json();
    // On cold startup the Figma panel may be between reconnect attempts.
    // Only poll again for a status request known not to have been delivered.
    if(data.error===offline&&retry>0){await wait(350);return invoke(tool,args,retry-1);}
    if(data.error)throw Error(data.error);
    return data.value;
  }
  return {initial,invoke,close(){closed=true;clearInterval(interval);if(owner){server.close();server.closeAllConnections();}}};
}
module.exports={start,makeBroker,actions,writers,wait};
