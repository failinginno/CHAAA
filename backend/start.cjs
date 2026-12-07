'use strict';
const path=require('node:path'),fs=require('node:fs');
const {ethers}=require('ethers');
const {DrawService}=require('./service.cjs');
const {apiServer}=require('./http.cjs');
async function start(input=process.env){
 const env=require('./config.cjs').validate(input);
 const port=Number(env.PORT||4180),origin=env.DRAW_ORIGIN||`http://127.0.0.1:${port}`;
 if(new URL(origin).origin!==origin)throw Error('DRAW_ORIGIN must be an origin');
 const registrationMode=env.DRAW_REWARD_REGISTRATION||'server',manualIssuer=env.DRAW_MANUAL_ISSUER;
 if(!['server','admin-wallet','voucher'].includes(registrationMode))throw Error('Invalid registration mode');
 const required=['DRAW_TOKEN_ADDRESS','DRAW_VAULT_ADDRESS','DRAW_PAYMENT_RECIPIENT','DRAW_START_BLOCK','DRAW_RPC_URL',registrationMode==='admin-wallet'?'DRAW_MANUAL_ISSUER':'DRAW_ISSUER_KEY'];
 const present=required.every(k=>!!env[k]);let service=null,provider=null,reason=present?'initializing':!env.DRAW_TOKEN_ADDRESS?'tokenAddressPending':'newProjectNotConfigured',running=false,stopping=false,closePromise=null,lastSyncAt=null,failures=0;
 const backupStore=env.DRAW_BACKUP_DIR&&env.DRAW_BACKUP_KEY?new (require('./backups.cjs').BackupStore)({directory:env.DRAW_BACKUP_DIR,encryptionKey:env.DRAW_BACKUP_KEY,retention:Number(env.DRAW_BACKUP_RETENTION||24)}):null;
 const backupInterval=Number(env.DRAW_BACKUP_INTERVAL_SECONDS||900)*1000;
 const log=(event,extra={})=>console.log(JSON.stringify({time:new Date().toISOString(),event,...extra}));
 const readiness={issuerMatches:false,vaultVerified:false,tokenDeployed:false,issuerChangePending:false,issuerChangeAt:null};
 const settings={chainId:Number(env.DRAW_CHAIN_ID||56),token:env.DRAW_TOKEN_ADDRESS,vault:env.DRAW_VAULT_ADDRESS,recipient:env.DRAW_PAYMENT_RECIPIENT,origin,confirmations:Number(env.DRAW_CONFIRMATIONS||12),startBlock:Number(env.DRAW_START_BLOCK||0),maxTaxBps:0};
 if(!env.DRAW_PUBLIC_ISSUER&&present)env.DRAW_PUBLIC_ISSUER=registrationMode==='admin-wallet'?manualIssuer:new ethers.Wallet(env.DRAW_ISSUER_KEY).address;
 const publicConfig=()=>({enabled:false,reason,rewardRegistration:registrationMode,manualIssuer:registrationMode==='admin-wallet'?manualIssuer:null,brand:'4RELIC',...settings,readiness:{...readiness},minimumHoldingTokens:10000,paymentMode:'coupon',weights:[740000,180000,60000,15000,5000],rates:require('./support/reward-policy.cjs').rates,creditsPerFunding:20,guaranteedTopHolders:10,randomness:'trusted-server'});
 const proxy=new Proxy({},{get(_,key){if(key==='config')return async()=>service?service.config():publicConfig();if(!service)return()=>{const e=Error('New project service is not configured');e.status=503;throw e;};return typeof service[key]==='function'?service[key].bind(service):service[key];}});
 const server=await apiServer(proxy,{origin,port,host:env.HOST||'127.0.0.1',allowedOrigins:(env.DRAW_ALLOWED_ORIGINS||'').split(',').filter(Boolean),staticRoot:path.join(__dirname,'../dist'),management:env.DRAW_MANAGEMENT_WALLET?require('./management.cjs').managementAssets({origin,settings,env}):null,health:()=>({status:failures>0||service?.runtimeHealthy===false?'degraded':'ok',ready:!!service&&service.runtimeHealthy!==false&&!backupStore?.error,settlement:!!service,paidLaunchRequested:env.DRAW_LIVE_ENABLED==='true',readiness:{...readiness},backups:backupStore?.status()||{configured:false},lastSyncAt,failures,reason})});
 async function tick(){if(running||stopping)return;running=true;let candidate;try{if(!service&&present){
  if(!provider)provider=require('./rpc.cjs').createProvider(env);
  const signer=registrationMode==='admin-wallet'?new ethers.VoidSigner(ethers.getAddress(manualIssuer),provider):new ethers.Wallet(env.DRAW_ISSUER_KEY,provider);
  if(Number((await provider.getNetwork()).chainId)!==settings.chainId){reason='networkMismatch';return;}
  const vaultCode=await provider.getCode(settings.vault);
  if(vaultCode==='0x'){reason='vaultMissing';return;}
  if(env.DRAW_VAULT_RUNTIME_HASH&&ethers.keccak256(vaultCode)!==env.DRAW_VAULT_RUNTIME_HASH){reason='vaultCodeMismatch';return;}
  const vault=new ethers.Contract(settings.vault,['function issuer() view returns(address)','function pendingIssuer() view returns(address)','function issuerChangeAt() view returns(uint64)'],provider);
  readiness.issuerMatches=ethers.getAddress(await vault.issuer())===signer.address;readiness.vaultVerified=true;
  readiness.tokenDeployed=await provider.getCode(settings.token)!=='0x';
  if(!readiness.issuerMatches){const pending=await vault.pendingIssuer().catch(()=>ethers.ZeroAddress);readiness.issuerChangePending=ethers.getAddress(pending)===signer.address;readiness.issuerChangeAt=readiness.issuerChangePending?Number(await vault.issuerChangeAt()):null;reason=readiness.issuerChangePending?'issuerChangePending':'issuerMismatch';return;}
  readiness.issuerChangePending=false;readiness.issuerChangeAt=null;
  if(!readiness.tokenDeployed){reason='tokenPending';return;}
  const head=await provider.getBlockNumber();if(await provider.getCode(settings.token,Math.max(0,head-settings.confirmations+1))==='0x'){reason='tokenConfirming';return;}
  const data=env.DRAW_DATA_DIR||path.join(__dirname,'data');if(env.NODE_ENV==='production'&&!fs.existsSync(path.join(data,'moonbop.sqlite'))&&env.DRAW_ALLOW_NEW_LEDGER!=='true'){reason='ledgerRestoreRequired';return;}fs.mkdirSync(data,{recursive:true});
  candidate=new DrawService({...settings,registrationMode,manualIssuer,dbPath:path.join(data,'moonbop.sqlite'),provider,signer,minIssuerGasWei:ethers.parseEther(env.DRAW_MIN_ISSUER_BALANCE_BNB||'0.001')});
  await candidate.initialize();candidate.backups=backupStore;await candidate.coupons.prepare();await candidate.coupons.sync();candidate.allowNewOrders=env.DRAW_LIVE_ENABLED==='true';candidate.rewardPolicyApproved=env.DRAW_REWARD_POLICY_APPROVED==='true';if(backupStore)await candidate.persistBackup();service=candidate;reason=null;
 }if(service){await service.recover();await service.coupons.sync();if(backupStore&&(!backupStore.last||Date.now()-Date.parse(backupStore.last)>backupInterval||backupStore.error))await service.serial(()=>service.persistBackup());service.runtimeHealthy=true;lastSyncAt=new Date().toISOString();failures=0;reason=null;}}
 catch{if(!service)candidate?.close();if(service)service.runtimeHealthy=false;failures++;reason=service?'syncUnavailable':'initializationOrSyncPending';if(failures===1||failures%12===0)log('sync_deferred',{reason,failures});}finally{running=false;}}
 const timer=setInterval(()=>tick(),5000);timer.unref();tick();
 log('server_started',{port:server.address().port,registrationMode,launchRequested:env.DRAW_LIVE_ENABLED==='true'});
 return{server,close:()=>{if(closePromise)return closePromise;stopping=true;clearInterval(timer);if(service)service.allowNewOrders=false;const closed=new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));server.closeIdleConnections?.();closePromise=(async()=>{await closed;while(running)await new Promise(r=>setTimeout(r,20));try{if(service){await service.queue;if(backupStore)await service.persistBackup();}}finally{service?.close();provider?.destroy();}log('server_stopped');})();return closePromise;}};
}
module.exports={start};
if(require.main===module)start().then(app=>{let exiting=false;const shutdown=()=>{if(exiting)return;exiting=true;const deadline=setTimeout(()=>process.exit(1),85000);deadline.unref();app.close().then(()=>{clearTimeout(deadline);process.exitCode=0;},()=>{console.error(JSON.stringify({event:'shutdown_failed'}));process.exitCode=1;});};process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);}).catch(()=>{console.error(JSON.stringify({event:'startup_failed',hint:'Validate runtime configuration, secret mounts and persistent storage.'}));process.exitCode=1;});
