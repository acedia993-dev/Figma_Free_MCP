'use strict';
// No Figma installation, disk credentials, real broker port or external network needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const {randomBytes} = require('node:crypto');
const {PassThrough} = require('node:stream');
const {readFileSync} = require('node:fs');
const {compileFunction} = require('node:vm');
const {createRequire} = require('node:module');
const {makeBroker, actions, writers} = require('../broker.cjs');

const random = n => randomBytes(n).toString('hex');
const loopback = '127.0.0.1';

async function bridge(t) {
  const keys = {client:random(32), plugin:random(32)};
  const session = random(16);
  const server = makeBroker(keys);
  server.listen(0,loopback);
  await once(server,'listening');
  const port = server.address().port;
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  function post(path, value, options={}) {
    const key = path==='/call' ? keys.client : keys.plugin;
    const payload = typeof value==='string' ? value : JSON.stringify(value);
    const headers = {
      // The broker checks its configured virtual host. The TCP connection itself
      // is pinned to the ephemeral server created above.
      host:'127.0.0.1:17174',authorization:'Bearer '+key,'content-type':'application/json',
      'content-length':Buffer.byteLength(payload),...options.headers
    };
    const pending = new Promise((resolve,reject) => {
      const request = http.request({
        host:loopback,port,path,method:options.method||'POST',headers,
        agent:false,signal:AbortSignal.timeout(5000)
      }, response => {
        let body='';
        response.setEncoding('utf8');
        response.on('data',chunk=>{body+=chunk;});
        response.on('error',reject);
        response.on('end',()=>{
          try {
            resolve({code:response.statusCode,headers:response.headers,data:body ? JSON.parse(body) : {}});
          } catch (e) {reject(e);}
        });
      });
      request.on('error',reject);
      request.end(payload);
    });
    // A failed assertion can close the fixture before a concurrent long poll is awaited.
    pending.catch(()=>{});
    return pending;
  }
  async function listen() {
    // Wait for the HTTP handler to consume the poll body before issuing a call.
    // Return a wrapper to avoid awaiting the long poll itself.
    const ready=new Promise(resolve=>{
      server.once('request',req=>req.once('end',()=>setImmediate(resolve)));
    });
    const result=post('/poll',{session},{headers:{origin:'null'}});
    await Promise.race([ready,result.then(()=>{throw Error('Poll did not remain open.');})]);
    return {result};
  }
  const call = (tool,args) => post('/call',{tool,session:args.session,args});
  const reply = (job,value) => post('/reply',{id:job.id,session,value});
  return {keys,session,post,call,listen,reply};
}

test('HTTP isolates client and plugin keys, limits origins and rejects malformed bodies',async t=>{
  const b=await bridge(t);
  const cases=[
    ['/call',{tool:'status'},{authorization:'Bearer '+b.keys.plugin},401],
    ['/poll',{session:b.session},{authorization:'Bearer '+b.keys.client},401],
    ['/reply',{session:b.session},{authorization:''},401],
    ['/call',{tool:'status'},{authorization:'Bearer '+random(32)},401],
    ['/poll',{session:b.session},{origin:'https://example.invalid'},403],
    ['/call',{tool:'status'},{origin:'https://www.figma.com'},403],
    ['/call',{tool:'status'},{host:'example.invalid'},404],
    ['/unknown',{}, {},404],
    ['/poll',{session:'x'}, {},400],
    ['/reply',{}, {},400],
    ['/call','{',{},400],
    ['/call','null',{},400],
    ['/call','1',{},400],
    ['/call',{tool:'status'},{'content-type':'text/plain'},415]
  ];
  for (const [path,body,headers,code] of cases){
    const result=await b.post(path,body,{headers});
    assert.equal(result.code,code,path+' expected '+code);
    assert.equal(result.headers['cache-control'],'no-store');
    assert.deepEqual(result.data,{});
  }
  const preflight=await b.post('/poll','',{method:'OPTIONS',headers:{
    origin:'https://www.figma.com',authorization:'','access-control-request-private-network':'true'
  }});
  assert.equal(preflight.code,204);
  assert.equal(preflight.headers['access-control-allow-origin'],'https://www.figma.com');
  assert.equal(preflight.headers['access-control-allow-private-network'],'true');
  assert.match((await b.call('unknown',{})).data.error,/unknown/i);
  assert.match((await b.call('status',{})).data.error,/FF_MCP/i);
});

test('a job goes to a single active plugin and accepts one matching reply',async t=>{
  const b=await bridge(t);
  const poll=await b.listen();
  const different=random(16);
  assert.equal((await b.post('/poll',{session:different})).code,409);
  const stale=await b.call('inspect',{session:different,id:'2:1'});
  assert.match(stale.data.error,/session/i);
  const args={session:b.session,id:'2:1',depth:1};
  const answer=b.call('inspect',args);
  const delivery=await poll.result;
  assert.equal(delivery.code,200);
  assert.equal(delivery.headers['access-control-allow-origin'],'null');
  const job=delivery.data.job;
  assert.equal(job.tool,'inspect');
  assert.deepEqual(job.args,args);
  assert.equal(job.session,b.session);
  assert.ok(job.id && job.expires>Date.now());
  assert.match((await b.call('status',{})).data.error,/Busy/i);
  assert.equal((await b.post('/reply',{session:different,id:job.id,value:{}})).code,409);
  assert.equal((await b.reply({id:random(16)},{})).code,409);
  const data={id:args.id,name:'Вход',type:'TEXT'};
  assert.deepEqual((await b.reply(job,data)).data,{ok:true});
  assert.deepEqual((await answer).data,{value:data});
  assert.equal((await b.reply(job,data)).code,409);
  const second=await b.listen();
  const pending=b.call('status',{});
  const next=(await second.result).data.job;
  assert.notEqual(next.id,job.id);
  await b.post('/reply',{session:b.session,id:next.id,error:'x'.repeat(650)});
  assert.equal((await pending).data.error,'x'.repeat(600));
});

// Evaluate the actual server module as a library with private streams. Neither
// the CLI startup code nor a real MCP client is run. No global process patches.
function rpc(t,invoke) {
  const filename=require.resolve('../server.cjs');
  const stdin=new PassThrough(), stdout=new PassThrough(), mod={exports:{}};
  const load=createRequire(filename);
  const runtime={stdin,stdout,stderr:process.stderr,exit:code=>{throw Error('Unexpected exit '+code);}};
  compileFunction(readFileSync(filename,'utf8'),['require','module','exports','process'],{filename})(
    load,mod,mod.exports,runtime
  );
  const {startMcp,list}=mod.exports;
  const received=[];
  let buf='',serial=0,closed=false;
  stdout.setEncoding('utf8');
  stdout.on('data',chunk=>{
    buf+=chunk;
    let end;
    while ((end=buf.indexOf('\n'))!==-1) {
      received.push(JSON.parse(buf.slice(0,end)));
      buf=buf.slice(end+1);
    }
  });
  startMcp({invoke,close:()=>{closed=true;}});
  t.after(async()=>{
    const end=once(stdin,'end');
    stdin.end();
    await end;
    assert.equal(closed,true);
    assert.equal(buf,'');
    assert.deepEqual(received,[],'Unexpected response or duplicate JSON-RPC id');
  });
  async function receive(id) {
    const deadline=Date.now()+5000;
    while (Date.now()<deadline) {
      const i=received.findIndex(r=>r.id===id);
      if (i!==-1) {
        const [message]=received.splice(i,1);
        assert.equal(message.jsonrpc,'2.0');
        return message;
      }
      await new Promise(resolve=>setTimeout(resolve,2));
    }
    throw Error('Missing MCP response to '+id);
  }
  function send(method,params) {
    const id=++serial,line=JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n';
    stdin.write(line.slice(0,8));
    stdin.write(line.slice(8));
    return receive(id);
  }
  const call=(name,args)=>send('tools/call',{name,arguments:args});
  return {stdin,send,call,receive,list};
}

test('MCP initialization, framing, catalog and invalid requests',async t=>{
  const calls=[];
  const s=rpc(t,async(name,args)=>{calls.push({name,args});return {};});
  const init=await s.send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'unit',version:'1'}});
  assert.equal(init.result.protocolVersion,'2025-06-18');
  assert.ok(init.result.serverInfo.name && init.result.serverInfo.version);
  assert.ok(init.result.capabilities.tools);
  s.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n\n');
  assert.deepEqual((await s.send('ping',{})).result,{});
  const advertised=(await s.send('tools/list',{})).result.tools;
  assert.deepEqual(advertised.map(tool=>tool.name).sort(),actions.slice().sort());
  assert.equal(s.list.length,actions.length);
  for (const tool of advertised) {
    assert.equal(tool.inputSchema.type,'object');
    assert.equal(tool.inputSchema.additionalProperties,false);
    assert.equal(tool.annotations.readOnlyHint,!writers.includes(tool.name),tool.name);
    if(tool.name!=='status')assert.ok(tool.inputSchema.required.includes('session'),tool.name);
  }
  assert.equal(advertised.find(item=>item.name==='remove').annotations.destructiveHint,true);
  s.stdin.write('{bad json}\n');
  assert.equal((await s.receive(null)).error.code,-32700);
  s.stdin.write('{"method":42}\n');
  assert.equal((await s.receive(null)).error.code,-32600);
  assert.equal((await s.send('unknown',{})).error.code,-32601);
  for (const [name,args] of [
    ['unknown',{}],['inspect',{id:'1:2'}],['inspect',[]],['status',{unexpected:true}],
    ['remove',{session:random(16),id:'1:2'}],['create',{session:random(16)}]
  ]) {
    const response=await s.call(name,args);
    assert.equal(response.error?.code,-32602,name);
  }
  const mismatch=await s.call('remove',{session:random(16),id:'1:2',confirm:'1:3'});
  assert.ok(mismatch.error?.code===-32602 || mismatch.result?.isError===true);
  assert.equal(calls.length,0,'Invalid input reached the transport');
});

test('MCP returns raster images and structured vector export results',async t=>{
  const session=random(16);
  const s=rpc(t,async(name,args)=>{
    assert.equal(name,'export_asset');
    assert.equal(args.session,session);
    return {format:args.format,base64:'AQID'};
  });
  for (const [format,mimeType] of [['PNG','image/png'],['JPG','image/jpeg'],['PDF'],['SVG']]) {
    const output=await s.call('export_asset',{id:'1:2',session,format});
    const content=output.result.content[0];
    if (mimeType) assert.deepEqual(content,{type:'image',mimeType,data:'AQID'});
    else {
      assert.equal(content.type,'text');
      assert.deepEqual(JSON.parse(content.text),{format,base64:'AQID'});
    }
  }
});

test('MCP tools/call reaches a fake Figma panel through the real loopback broker',async t=>{
  const b=await bridge(t);
  const s=rpc(t,async(name,args)=>{
    const result=await b.call(name,args);
    if(result.data.error) throw Error(result.data.error);
    return result.data.value;
  });
  const poll=await b.listen();
  const status=s.call('status',{});
  const job=(await poll.result).data.job;
  assert.equal(job.tool,'status');
  const value={file:'Example',page:'Page 1',session:b.session};
  await b.reply(job,value);
  assert.deepEqual(JSON.parse((await status).result.content[0].text),value);
  const other=await s.call('inspect',{id:'1:2',session:random(16)});
  assert.equal(other.result.isError,true);
  assert.match(other.result.content[0].text,/session/i);
  const preview=await b.listen();
  const png=s.call('export_png',{id:'1:2',session:b.session});
  const previewJob=(await preview.result).data.job;
  assert.equal(previewJob.tool,'export_png');
  await b.reply(previewJob,{png:'iVBORw=='});
  assert.deepEqual((await png).result.content[0],{type:'image',mimeType:'image/png',data:'iVBORw=='});
  // Matching IDs permit a request, never an automatic approval in the panel.
  const confirm=await b.listen();
  const pending=s.call('remove',{session:b.session,id:'1:2',confirm:'1:2'});
  const removal=(await confirm.result).data.job;
  assert.equal(removal.tool,'remove');
  await b.post('/reply',{id:removal.id,session:b.session,error:'User declined'});
  const denied=await pending;
  assert.equal(denied.result.isError,true);
  assert.match(denied.result.content[0].text,/declined/);
});
