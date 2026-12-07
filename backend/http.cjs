'use strict';
const http=require('node:http');
const {serveStatic}=require('./web.cjs');
function apiServer(service,{origin,allowedOrigins=[],port=4175,host='127.0.0.1',staticRoot=null,publicConfig=null,health=()=>({status:'ok'}),management=null}={}){
 const origins=new Set([origin,...allowedOrigins]);const limits=new Map();const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');res.setHeader('X-Content-Type-Options','nosniff');
  if(origins.has(req.headers.origin)){res.setHeader('Access-Control-Allow-Origin',req.headers.origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');}
  const reply=(status,data)=>{res.writeHead(status);res.end(JSON.stringify(data));};
  try{
   if(management&&await management(req,res))return;
   if(await serveStatic(req,res,staticRoot))return;
   if(req.headers.origin&&!origins.has(req.headers.origin))return reply(403,{error:'Origin rejected'});
   const publicRead=req.method==='GET'&&['/api/config','/healthz','/readyz'].includes(new URL(req.url,'http://localhost').pathname);
   if(!publicRead){let bucket=req.socket.remoteAddress;try{if(req.headers.authorization)bucket=service.account(req.headers.authorization.replace(/^Bearer /,''));}catch{}const minute=Math.floor(Date.now()/60000),n=limits.get(bucket);if(limits.size>10000)limits.clear();const rate=n?.minute===minute?n:{minute,count:0};limits.set(bucket,rate);if(++rate.count>120)return reply(429,{error:'Too many requests'});}
   if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
   const url=new URL(req.url,'http://localhost'),p=url.pathname;
   if(req.method==='GET'&&p==='/healthz')return reply(200,health());
   if(req.method==='GET'&&p==='/readyz'){const h=health();return reply(h.ready?200:503,h);}
   if(req.method==='GET'&&p==='/api/config')return reply(200,service?await service.config():publicConfig?await publicConfig():{enabled:false,reason:'serviceUnavailable'});
   if(!service)return reply(503,{error:'Paid draws are not configured'});
   let b={};if(req.method==='POST'){if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'JSON required'});let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)return reply(413,{error:'Request too large'});}try{b=JSON.parse(raw);}catch{return reply(400,{error:'Invalid JSON'});}}
   if(req.method==='POST'&&p==='/api/challenge')return reply(200,service.challenge(b.address));
   if(req.method==='POST'&&p==='/api/login')return reply(200,service.login(b.nonce,b.signature));
   const address=service.account(req.headers.authorization?.replace(/^Bearer /,''));
   if(p==='/api/admin/backups'&&req.method==='GET'){await service.assertOwner(address);return reply(200,{...service.backups?.status(),files:service.backups?.list()||[]});}
   if(p==='/api/admin/backups'&&req.method==='POST'){await service.assertOwner(address);if(!service.backups)return reply(409,{error:'Backup storage is not configured'});return reply(200,await service.serial(()=>service.persistBackup()));}
   if(p==='/api/rewards/authorization'&&req.method==='POST'){if(!service.vouchers)return reply(409,{error:'Voucher mode is not active'});return reply(200,await service.serial(()=>service.vouchers.authorization(address,b.ids)));}
   if(p==='/api/admin/vouchers'&&req.method==='GET'){if(!service.vouchers)return reply(409,{error:'Voucher mode is not active'});return reply(200,await service.vouchers.summary(address));}
   if(p==='/api/admin/vouchers/close'&&req.method==='POST'){if(!service.vouchers)return reply(409,{error:'Voucher mode is not active'});return reply(200,await service.vouchers.closeIssuance(address));}
   if(p==='/api/admin/rewards'&&req.method==='GET')return reply(200,await service.manual.pending(address));
   const adminOrder=p.match(/^\/api\/admin\/rewards\/([a-f0-9]{64})\/reconcile$/);if(adminOrder&&req.method==='POST')return reply(200,await service.manual.reconcile(address,adminOrder[1]));
   if(p==='/api/coupons'&&req.method==='GET')return reply(200,await service.coupons.balance(address));
   if(p==='/api/welcome-draw'&&req.method==='POST'){if(b.count!==undefined&&b.count!==1)return reply(400,{error:'Welcome draw is single-card only'});return reply(200,await service.coupons.welcomeDraw(address,b.requestId));}
   if(p==='/api/coupon-draw'&&req.method==='POST')return reply(200,await service.coupons.draw(address,b.count,b.requestId));
   if(p==='/api/fusion/prepare'&&req.method==='POST')return reply(200,await service.fusion.prepare(address,b.ids,b.requestId));
   if(p==='/api/fusion'&&req.method==='GET')return reply(200,await service.fusion.inventory(address));
   if(p==='/api/fusion'&&req.method==='POST')return reply(200,await service.fusion.fuse(address,b.ids,b.requestId,b.tx));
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
