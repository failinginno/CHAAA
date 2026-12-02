'use strict';
const path=require('node:path'),fs=require('node:fs');
const {ethers}=require('ethers');
const {DrawService}=require('./service.cjs');
const {apiServer}=require('./http.cjs');
async function start(env=process.env){
 const port=Number(env.PORT||4180),origin=env.DRAW_ORIGIN||`http://127.0.0.1:${port}`;
 if(new URL(origin).origin!==origin)throw Error('DRAW_ORIGIN must be an origin');
 const required=['DRAW_TOKEN_ADDRESS','DRAW_VAULT_ADDRESS','DRAW_PAYMENT_RECIPIENT','DRAW_START_BLOCK','DRAW_RPC_URL','DRAW_ISSUER_KEY'];
 const present=required.every(k=>!!env[k]);let service=null,provider=null,reason=present?'initializing':'newProjectNotConfigured',running=false,stopping=false;
 const readiness={issuerMatches:false,vaultVerified:false,tokenDeployed:false};
 const settings={chainId:Number(env.DRAW_CHAIN_ID||56),token:env.DRAW_TOKEN_ADDRESS,vault:env.DRAW_VAULT_ADDRESS,recipient:env.DRAW_PAYMENT_RECIPIENT,origin,confirmations:Number(env.DRAW_CONFIRMATIONS||12),startBlock:Number(env.DRAW_START_BLOCK||0),maxTaxBps:0};
 const publicConfig=()=>({enabled:false,reason,brand:'MOONBOP',...settings,readiness:{...readiness},minimumHoldingTokens:10000,paymentMode:'coupon',weights:[740000,180000,60000,15000,5000],rates:require('./support/reward-policy.cjs').rates,creditsPerFunding:20,guaranteedTopHolders:10,randomness:'trusted-server'});
 const proxy=new Proxy({},{get(_,key){if(key==='config')return async()=>service?service.config():publicConfig();if(!service)return()=>{const e=Error('New project service is not configured');e.status=503;throw e;};return typeof service[key]==='function'?service[key].bind(service):service[key];}});
 const server=await apiServer(proxy,{origin,port,host:env.HOST||'127.0.0.1',allowedOrigins:(env.DRAW_ALLOWED_ORIGINS||'').split(',').filter(Boolean),staticRoot:path.join(__dirname,'../dist'),health:()=>({status:'ok',ready:!!service,settlement:!!service,paidLaunchRequested:env.DRAW_LIVE_ENABLED==='true',readiness:{...readiness},reason})});
 async function tick(){if(running||stopping)return;running=true;let candidate;try{if(!service&&present){
  if(!provider)provider=new ethers.JsonRpcProvider(env.DRAW_RPC_URL,undefined,{cacheTimeout:-1});
  const signer=new ethers.Wallet(env.DRAW_ISSUER_KEY,provider);
  if(Number((await provider.getNetwork()).chainId)!==settings.chainId){reason='networkMismatch';return;}
  if(await provider.getCode(settings.vault)==='0x'){reason='vaultMissing';return;}
  const vault=new ethers.Contract(settings.vault,['function issuer() view returns(address)'],provider);
  readiness.issuerMatches=ethers.getAddress(await vault.issuer())===signer.address;readiness.vaultVerified=true;
  if(!readiness.issuerMatches){reason='issuerMismatch';return;}
  readiness.tokenDeployed=await provider.getCode(settings.token)!=='0x';if(!readiness.tokenDeployed){reason='tokenPending';return;}
  const head=await provider.getBlockNumber();if(await provider.getCode(settings.token,Math.max(0,head-settings.confirmations+1))==='0x'){reason='tokenConfirming';return;}
  const data=env.DRAW_DATA_DIR||path.join(__dirname,'data');fs.mkdirSync(data,{recursive:true});
  candidate=new DrawService({...settings,dbPath:path.join(data,'moonbop.sqlite'),provider,signer,minIssuerGasWei:ethers.parseEther(env.DRAW_MIN_ISSUER_BALANCE_BNB||'0.001')});
  await candidate.initialize();await candidate.coupons.prepare();await candidate.coupons.sync();candidate.allowNewOrders=env.DRAW_LIVE_ENABLED==='true';candidate.rewardPolicyApproved=env.DRAW_REWARD_POLICY_APPROVED==='true';service=candidate;reason=null;
 }if(service){await service.recover();await service.coupons.sync();}}
 catch{if(!service)candidate?.close();reason='initializationOrSyncPending';}finally{running=false;}}
 const timer=setInterval(()=>tick(),5000);timer.unref();tick();
 console.log(`MOONBOP website and API http://127.0.0.1:${server.address().port}`);
 return{server,close:async()=>{stopping=true;clearInterval(timer);while(running)await new Promise(r=>setTimeout(r,20));await new Promise(r=>server.close(r));if(service){await service.queue;service.close();}provider?.destroy();}};
}
module.exports={start};if(require.main===module)start().catch(e=>{console.error(e.message);process.exitCode=1;});
