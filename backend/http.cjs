'use strict';
const http=require('node:http');
const {serveStatic}=require('./web.cjs');
function apiServer(service,{origin,allowedOrigins=[],port=4175,host='127.0.0.1',staticRoot=null,publicConfig=null,health=()=>({status:'ok'})}={}){
 const origins=new Set([origin,...allowedOrigins]);const limits=new Map();const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');res.setHeader('X-Content-Type-Options','nosniff');
  if(origins.has(req.headers.origin)){res.setHeader('Access-Control-Allow-Origin',req.headers.origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');}
  const reply=(status,data)=>{res.writeHead(status);res.end(JSON.stringify(data));};
  try{
   if(await serveStatic(req,res,staticRoot))return;
   if(req.headers.origin&&!origins.has(req.headers.origin))return reply(403,{error:'Origin rejected'});
   const publicRead=req.method==='GET'&&['/api/config','/healthz'].includes(new URL(req.url,'http://localhost').pathname);
   if(!publicRead){let bucket=req.socket.remoteAddress;try{if(req.headers.authorization)bucket=service.account(req.headers.authorization.replace(/^Bearer /,''));}catch{}const minute=Math.floor(Date.now()/60000),n=limits.get(bucket);if(limits.size>10000)limits.clear();const rate=n?.minute===minute?n:{minute,count:0};limits.set(bucket,rate);if(++rate.count>120)return reply(429,{error:'Too many requests'});}
   if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
   const url=new URL(req.url,'http://localhost'),p=url.pathname;
   if(req.method==='GET'&&p==='/healthz')return reply(200,health());
   if(req.method==='GET'&&p==='/api/config')return reply(200,service?await service.config():publicConfig?await publicConfig():{enabled:false,reason:'serviceUnavailable'});
   if(!service)return reply(503,{error:'Paid draws are not configured'});
   let b={};if(req.method==='POST'){if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'JSON required'});let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)return reply(413,{error:'Request too large'});}try{b=JSON.parse(raw);}catch{return reply(400,{error:'Invalid JSON'});}}
   if(req.method==='POST'&&p==='/api/challenge')return reply(200,service.challenge(b.address));
   if(req.method==='POST'&&p==='/api/login')return reply(200,service.login(b.nonce,b.signature));
   const address=service.account(req.headers.authorization?.replace(/^Bearer /,''));
   if(p==='/api/coupons'&&req.method==='GET')return reply(200,await service.coupons.balance(address));
   if(p==='/api/coupon-draw'&&req.method==='POST')return reply(200,await service.coupons.draw(address,b.count,b.requestId));
   if(p==='/api/fusion'&&req.method==='GET')return reply(200,await service.fusion.inventory(address));
   if(p==='/api/fusion'&&req.method==='POST')return reply(200,await service.fusion.fuse(address,b.ids,b.requestId));
   if(p==='/api/orders'&&req.method==='POST')return reply(200,await service.create(address,b.count));
   if(p==='/api/orders'&&req.method==='GET')return reply(200,service.list(address,url.searchParams.get('before')));
   const match=p.match(/^\/api\/orders\/([a-f0-9]{64})(?:\/(submit|reveal))?$/);
   if(match){const[,id,action]=match;
    if(req.method==='GET'&&!action)return reply(200,service.get(address,id));
    if(req.method==='POST'&&action==='submit')return reply(200,await service.submit(address,id,b.tx));
    if(req.method==='POST'&&action==='reveal')return reply(200,service.reveal(address,id,b.cardId));
   }
   reply(404,{error:'Not found'});
  }catch(e){reply(e.status||503,{error:e.status?e.message:'Settlement is pending. Keep your payment hash and retry; do not pay again.'});}
 });server.requestTimeout=15000;server.headersTimeout=10000;return new Promise(resolve=>server.listen(port,host,()=>resolve(server)));
}
module.exports={apiServer};
