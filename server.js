'use strict';
// Omar AI server: serves the app + a safe proxy to the Claude API. Zero dependencies (Node 18+).
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const E=process.env,PORT=+E.PORT||3000,KEY=E.ANTHROPIC_API_KEY||'',BASE=(E.ANTHROPIC_BASE_URL||'https://api.anthropic.com').replace(/\/$/,''),
MODEL=E.ANTHROPIC_MODEL||'claude-sonnet-5-5',CODE=E.ACCESS_CODE||'',SEARCH=E.ENABLE_WEB_SEARCH==='1',RPM=+E.RATE_PER_MIN||20,MAXB=6e6;
const PUB=path.join(__dirname,'public'),MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json'};
const hits=new Map(),fail=(code,msg)=>Object.assign(new Error(msg),{code});
const limited=ip=>{const n=Date.now(),a=(hits.get(ip)||[]).filter(t=>n-t<6e4);a.push(n);hits.set(ip,a);return a.length>RPM};
const send=(res,c,o)=>{res.writeHead(c,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(o))};
const readBody=req=>new Promise((ok,no)=>{let n=0;const ch=[];req.on('data',d=>{n+=d.length;if(n>MAXB){no(fail(413,'too_large'));req.destroy()}else ch.push(d)});req.on('end',()=>ok(Buffer.concat(ch).toString()));req.on('error',no)});
const okCode=h=>{if(!CODE)return true;const a=Buffer.from(String(h||'')),b=Buffer.from(CODE);return a.length===b.length&&crypto.timingSafeEqual(a,b)};
function build(b){let m;if(typeof b.prompt==='string'&&b.prompt&&b.prompt.length<=4e4)m=[{role:'user',content:b.prompt}];
 else if(Array.isArray(b.messages)&&b.messages.length&&b.messages.length<=20&&b.messages.every(x=>x&&['user','assistant'].includes(x.role)&&typeof x.content==='string'&&x.content.length<=4e4))m=b.messages.map(x=>({role:x.role,content:x.content}));
 else throw fail(400,'bad_input');
 const im=Array.isArray(b.images)?b.images:[];if(im.length>4||im.some(x=>typeof x!=='string'||x.length>2.7e6||!/^[A-Za-z0-9+/=]+$/.test(x)))throw fail(400,'bad_images');
 if(im.length){const l=m[m.length-1];if(l.role!=='user')throw fail(400,'bad_input');l.content=[...im.map(d=>({type:'image',source:{type:'base64',media_type:'image/jpeg',data:d}})),{type:'text',text:l.content}]}return m}
const parseJSON=t=>{const s=t.replace(/```json|```/g,''),i=s.indexOf('{'),j=s.lastIndexOf('}');try{return JSON.parse(s.slice(i,j+1))}catch(e){throw fail(502,'bad_json')}};
async function ask(messages,search){const req={model:MODEL,max_tokens:1800,messages};if(search&&SEARCH)req.tools=[{type:'web_search_20250305',name:'web_search',max_uses:3}];
 let r;try{r=await fetch(BASE+'/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':KEY,'anthropic-version':'2023-06-01'},body:JSON.stringify(req),signal:AbortSignal.timeout(60000)})}catch(e){throw fail(502,'upstream_unreachable')}
 if(!r.ok){console.error('upstream status',r.status);throw fail(502,'upstream_error')}
 const d=await r.json(),c=d.content||[],sources=[];c.forEach(x=>{if(x.type==='web_search_tool_result'&&Array.isArray(x.content))x.content.forEach(y=>y.url&&sources.push({url:y.url,title:y.title||''}))});
 return{text:c.filter(x=>x.type==='text').map(x=>x.text).join('\n'),sources}}
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://x');
 if(u.pathname==='/api/status')return send(res,200,{ai:!!KEY,search:!!KEY&&SEARCH,needsCode:!!CODE});
 if(u.pathname==='/api/ai'){if(req.method!=='POST')return send(res,405,{error:'method'});
  if(!okCode(req.headers['x-access-code']))return send(res,401,{error:'unauthorized'});
  if(limited(req.socket.remoteAddress))return send(res,429,{error:'rate_limited'});
  if(!KEY)return send(res,503,{error:'ai_not_configured'});
  let b;try{b=JSON.parse(await readBody(req))}catch(e){if(e.code)throw e;throw fail(400,'bad_json_body')}
  const r=await ask(build(b),b.search===true),o={ok:true,text:r.text,sources:r.sources};if(b.json)o.json=parseJSON(r.text);return send(res,200,o)}
 if(req.method!=='GET')return send(res,405,{error:'method'});
 let p;try{p=decodeURIComponent(u.pathname)}catch(e){return send(res,400,{error:'bad_path'})}
 const f=path.normalize(path.join(PUB,p==='/'?'index.html':p));if(!f.startsWith(PUB+path.sep))return send(res,403,{error:'forbidden'});
 fs.readFile(f,(e,d)=>{if(e)return send(res,404,{error:'not_found'});res.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream','x-content-type-options':'nosniff'});res.end(d)})
}catch(e){send(res,e.code>=400&&e.code<600?e.code:500,{error:e.message&&e.code?e.message:'server_error'})}});
server.listen(PORT,()=>console.log('Omar AI on :'+PORT+' | AI '+(KEY?'configured':'NOT configured')+' | search '+(SEARCH?'on':'off')));
