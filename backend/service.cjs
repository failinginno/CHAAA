'use strict';
// One writer, one persistent SQLite volume. No browser input supplies odds or payouts.
const {DatabaseSync}=require('node:sqlite');
const {randomBytes,randomInt,createHash}=require('node:crypto');
const {ethers}=require('ethers');
const fs=require('node:fs');
const VAULT=['function fusionConsumed(bytes32) view returns(bool)','function supportsFusionForfeit() view returns(bool)','function supportsBatchClaims() view returns(bool)','function issuer() view returns(address)','function allocationsPaused() view returns(bool)','function retired() view returns(bool)','function availableBalance() view returns(uint256)','function rewards(bytes32) view returns(address beneficiary,uint256 amount,bool claimed)','function reserveReward(bytes32,address,uint256)','function supportsRewardVouchers() view returns(bool)','function committedIssued() view returns(uint256)','function committedCount() view returns(uint256)','function owner() view returns(address)'];
const TOKEN=new ethers.Interface(['function transfer(address,uint256) returns(bool)','function decimals() view returns(uint8)','event Transfer(address indexed from,address indexed to,uint256 value)']);
const weights=[740000,180000,60000,15000,5000],rates=require('./support/reward-policy.cjs').rates,art=require('./support/art-catalog.cjs').artByTier;
const digest=s=>createHash('sha256').update(s).digest('hex');
const secret=()=>randomBytes(32).toString('hex');
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function tiers(count,rng=randomInt){let gold=false;return Array.from({length:count},()=>{const w=weights.map((v,i)=>i===4&&gold?0:v);let n=rng(w.reduce((a,b)=>a+b,0)),i=0;while(n>=w[i])n-=w[i++];if(i===4)gold=true;return i;});}
class DrawService {
 constructor({dbPath,provider,signer,chainId,token,vault,recipient,origin,confirmations=12,maxTaxBps=0,startBlock=0,paymentMode='coupon',minIssuerGasWei=0n,registrationMode='server',manualIssuer=null}){
  this.c={chainId,token:ethers.getAddress(token),vault:ethers.getAddress(vault),recipient:ethers.getAddress(recipient),origin,confirmations,maxTaxBps,startBlock};
  if(!Number.isSafeInteger(chainId)||chainId<=0||!Number.isInteger(confirmations)||confirmations<1||!Number.isInteger(maxTaxBps)||maxTaxBps<0||maxTaxBps>3000||!/^https?:\/\//.test(origin))fail('Invalid server configuration');
  if([this.c.token,this.c.vault,this.c.recipient].includes(ethers.ZeroAddress)||this.c.recipient===this.c.vault)fail('Separate nonzero token recipient required');
  // OS-owned SQLite locks survive neither crashes nor container PID reuse.
  this.db=new DatabaseSync(dbPath);try{this.db.exec('PRAGMA busy_timeout=1000; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;');}catch{this.db.close();fail('Database already in use or unavailable',503);}
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS auth(nonce TEXT PRIMARY KEY,address TEXT,message TEXT,expires INTEGER,used INTEGER DEFAULT 0);
   CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,address TEXT,expires INTEGER);
   CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,address TEXT,count INTEGER,created INTEGER,expires INTEGER,block INTEGER,tx TEXT UNIQUE,status TEXT,cards TEXT,raw TEXT,hash TEXT,error TEXT);
   CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);`);
  const identity=JSON.stringify(this.c),saved=this.db.prepare('SELECT value FROM settings WHERE key=?').get('identity');
  if(saved&&saved.value!==identity){const prior=JSON.parse(saved.value),next={...this.c};delete prior.origin;delete next.origin;if(JSON.stringify(prior)!==JSON.stringify(next)){this.close();fail('Use a new database for different deployment/payment rules');}this.db.exec('DELETE FROM auth;DELETE FROM sessions;');this.db.prepare('UPDATE settings SET value=? WHERE key=?').run(identity,'identity');}
  this.db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run('identity',identity);
  if(!['server','admin-wallet','voucher'].includes(registrationMode))fail('Invalid registration mode');this.registrationMode=registrationMode;this.manualIssuer=registrationMode==='admin-wallet'?ethers.getAddress(manualIssuer):null;if(this.manualIssuer===ethers.ZeroAddress)fail('Invalid manual issuer');if(registrationMode==='admin-wallet')signer=new ethers.VoidSigner(this.manualIssuer,provider);this.minIssuerGasWei=BigInt(minIssuerGasWei);this.provider=provider;this.signer=signer;this.vault=new ethers.Contract(this.c.vault,VAULT,signer);this.queue=Promise.resolve();this.ready=false;this.rng=randomInt;
  this.vouchers=this.registrationMode==='voucher'?new (require('./voucher-rewards.cjs').VoucherRewards)(this):null;
  this.manual=new (require('./manual-rewards.cjs').ManualRewards)(this);
  this.fusion=new (require('./fusion.cjs').FusionStore)(this);
  this.coupons=new (require('./coupons.cjs').CouponStore)(this);this.paymentMode=paymentMode;this.rewardPolicyApproved=false;
 }
 close(){this.ready=false;this.db?.close();}
 async initialize(){const network=await this.provider.getNetwork();if(Number(network.chainId)!==this.c.chainId)fail('RPC chain mismatch');
  if((await this.provider.getCode(this.c.token))==='0x'||(await this.provider.getCode(this.c.vault))==='0x')fail('Missing contracts');
  if(ethers.getAddress(await this.vault.issuer())!==ethers.getAddress(await this.signer.getAddress()))fail('Server signer is not the vault issuer');
  this.fusionSupported=await this.vault.supportsFusionForfeit().catch(()=>false);this.batchClaimsSupported=await this.vault.supportsBatchClaims().catch(()=>false);
  if(this.vouchers)await this.vouchers.initialize();
  this.decimals=Number(await new ethers.Contract(this.c.token,TOKEN,this.provider).decimals());if(this.decimals>36)fail('Unsupported decimals');this.ready=true;}
 serial(fn){const p=this.queue.then(fn);this.queue=p.catch(()=>{});return p;}
 challenge(address){address=ethers.getAddress(address);const nonce=secret(),expires=Date.now()+300000;
  this.db.prepare('DELETE FROM auth WHERE expires < ?').run(Date.now());this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  const message=`4RELIC wallet sign-in\nOrigin: ${this.c.origin}\nChain: ${this.c.chainId}\nAddress: ${address}\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}\nThis signs in only. No token approval or transfer.`;
  this.db.prepare('INSERT INTO auth(nonce,address,message,expires) VALUES(?,?,?,?)').run(nonce,address,message,expires);return{nonce,message};}
 login(nonce,signature){const a=this.db.prepare('SELECT * FROM auth WHERE nonce=?').get(nonce);if(!a||a.used||a.expires<Date.now())fail('Sign-in expired',401);
  let recovered;try{recovered=ethers.verifyMessage(a.message,signature);}catch{fail('Invalid signature',401);}if(recovered!==a.address)fail('Invalid signature',401);
  if(!this.db.prepare('UPDATE auth SET used=1 WHERE nonce=? AND used=0').run(nonce).changes)fail('Sign-in already used',401);
  const token=secret();this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),a.address,Date.now()+86400000);return{token,address:a.address};}
 account(token){const a=this.db.prepare('SELECT * FROM sessions WHERE hash=?').get(digest(token||''));if(!a||a.expires<Date.now())fail('Connect and sign in again',401);return a.address;}
 async config(){let enabled=false,reason='serviceUnavailable';try{
  if(!this.ready)reason='serviceUnavailable';else if(this.runtimeHealthy===false)reason='syncUnavailable';else if(this.backups?.error)reason='backupUnavailable';else if(this.paymentMode==='coupon'&&!this.rewardPolicyApproved)reason='rewardPolicyPending';else if(this.allowNewOrders===false)reason='launchDisabled';else if(this.vouchers?.state().closed)reason='voucherIssuanceClosed';else if(await this.vault.retired())reason='vaultRetired';else if(await this.vault.allocationsPaused())reason='vaultPaused';else if((await this.availableBalance())<20000n)reason='vaultEmpty';else if(this.registrationMode==='server'&&await this.provider.getBalance(await this.signer.getAddress())<this.minIssuerGasWei)reason='issuerGasLow';else if(this.registrationMode==='server'&&await this.provider.getBalance(await this.signer.getAddress())===0n)reason='issuerGasEmpty';else{enabled=true;reason=null;}
 }catch{}
  if(this.paymentMode==='coupon'&&this.coupons.scanStatus().scanPending){enabled=false;reason='couponSyncing';}
  if(this.db.prepare("SELECT id FROM orders WHERE tx IS NOT NULL AND status!='ready' LIMIT 1").get()){enabled=false;reason='settlementPending';}
  return{enabled,reason,welcomeDrawSupported:true,rewardRegistration:this.registrationMode,voucherClaimsSupported:!!this.vouchers,manualIssuer:this.manualIssuer,fusionSupported:!!this.fusionSupported,batchClaimsSupported:!!this.batchClaimsSupported,fusionPolicy:'unclaimed-only',...this.c,decimals:this.decimals,paymentMode:this.paymentMode,unitCost:this.paymentMode==='coupon'?'1':'100000',couponFundingWei:'50000000000000000',creditsPerFunding:20,guaranteedTopHolders:10,allocationPolicy:'top10-plus-eligible-proportional-v2',rewardCalculation:'sequential-remaining',rewardPolicyApproved:this.rewardPolicyApproved,minimumHoldingTokens:10000,weights,rates,randomness:'trusted-server',version:1};}
 persistBackup(){return this.backups?this.backups.create(this.db,this.c):Promise.resolve(null);}
 async assertOwner(address){if(ethers.getAddress(address)!==ethers.getAddress(await this.vault.owner()))fail('Vault owner required',403);}
 availableBalance(){return this.vouchers?this.vouchers.available():this.vault.availableBalance();}
 async create(address,count){if(this.paymentMode==='coupon')fail('Token payments retired; use draw credits',409);if(![1,5].includes(count))fail('Choose one or five');if(!(await this.config()).enabled)fail('Paid draws unavailable',503);
  // No extra payment while a previous payment/order still needs recovery.
  const block=await this.provider.getBlockNumber();
  const previous=this.db.prepare("SELECT * FROM orders WHERE address=? AND (status!='awaiting' AND status!='ready' OR status='awaiting' AND expires>?) ORDER BY created DESC LIMIT 1").get(address,Date.now());
  if(previous)return this.view(previous);
  const now=Date.now(),id=secret();this.db.prepare('INSERT INTO orders(id,address,count,created,expires,block,status) VALUES(?,?,?,?,?,?,?)').run(id,address,count,now,now+1800000,block,'awaiting');return this.get(address,id);}
 owned(address,id){const o=this.db.prepare('SELECT * FROM orders WHERE id=? AND address=?').get(id,address);if(!o)fail('Order not found',404);return o;}
 view(o){return{id:o.id,count:o.count,status:o.status,expires:o.expires,kind:o.kind||'legacy',requestId:o.requestId,rewardRegistration:this.registrationMode,awaitingAdmin:o.status==='awaiting_admin',tx:['coupon','welcome'].includes(o.kind)?null:o.tx,error:o.error? 'Settlement pending; retry this order. Do not pay again.':null,cards:o.status==='ready'?JSON.parse(o.cards).map(c=>({id:c.id,hidden:true})):[]};}
 get(address,id){return this.view(this.owned(address,id));}
 list(address,before=null){if(before){const cursor=this.owned(address,before);return this.db.prepare('SELECT * FROM orders WHERE address=? AND (created<? OR (created=? AND id<?)) ORDER BY created DESC,id DESC LIMIT 100').all(address,cursor.created,cursor.created,cursor.id).map(o=>this.view(o));}return this.db.prepare('SELECT * FROM orders WHERE address=? ORDER BY created DESC,id DESC LIMIT 100').all(address).map(o=>this.view(o));}
 async verify(o,hash){if(!/^0x[0-9a-fA-F]{64}$/.test(hash))fail('Invalid transaction hash');
  const [r,t,head]=await Promise.all([this.provider.getTransactionReceipt(hash),this.provider.getTransaction(hash),this.provider.getBlockNumber()]);
  if(!r||!t||r.status!==1||head-r.blockNumber+1<this.c.confirmations)fail('Payment is not confirmed yet',409);
  const block=await this.provider.getBlock(r.blockNumber);if(!block||block.hash!==r.blockHash||r.blockNumber<Math.max(o.block,this.c.startBlock)||block.timestamp*1000<o.created-15000||block.timestamp*1000>o.expires)fail('Payment is outside the order window');
  if(Number(t.chainId)!==this.c.chainId||ethers.getAddress(t.from)!==o.address||!t.to||ethers.getAddress(t.to)!==this.c.token||t.value!==0n)fail('Wrong payment transaction');
  let data;try{data=TOKEN.parseTransaction({data:t.data});}catch{}const cost=ethers.parseUnits(String(o.count*100000),this.decimals);
  if(data?.name!=='transfer'||ethers.getAddress(data.args[0])!==this.c.recipient||data.args[1]!==cost)fail('Wrong payment recipient or amount');
  let received=0n;for(const log of r.logs){if(ethers.getAddress(log.address)!==this.c.token)continue;try{const e=TOKEN.parseLog(log);if(e?.name==='Transfer'&&ethers.getAddress(e.args.from)===o.address&&ethers.getAddress(e.args.to)===this.c.recipient)received+=e.args.value;}catch{}}
  if(received<=0n||received>cost||received*10000n<cost*BigInt(10000-this.c.maxTaxBps))fail('Token transfer amount/tax is unsupported');
 }
 submit(address,id,hash){return this.serial(async()=>{let o=this.owned(address,id);if(o.tx&&o.tx.toLowerCase()!==hash.toLowerCase())fail('Order already has a payment');
  if(!o.tx){if(this.db.prepare('SELECT id FROM orders WHERE tx=?').get(hash.toLowerCase()))fail('Payment already used',409);await this.verify(o,hash);try{this.db.prepare("UPDATE orders SET tx=?,status='paid' WHERE id=? AND tx IS NULL").run(hash.toLowerCase(),id);}catch{fail('Payment already used',409);}}
  await this.settle(id);return this.get(address,id);});}
 async settle(id){let o=this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);if(!o.tx||o.status==='ready')return;
  try{
   const earlier=this.db.prepare("SELECT id FROM orders WHERE tx IS NOT NULL AND status!='ready' ORDER BY created,id LIMIT 1").get();if(earlier?.id!==id)fail('Earlier payment is settling; retry later',503);
   // Finality is rechecked on recovery; never draw from an unconfirmed/orphaned payment.
   if(['coupon','welcome'].includes(o.kind))this.coupons.verifyDebit(o);else await this.verify(o,o.tx);
   if(o.raw){let receipt=await this.provider.getTransactionReceipt(o.hash);if(!receipt){try{await this.provider.broadcastTransaction(o.raw);}catch(e){if(!await this.provider.getTransaction(o.hash))throw e;}receipt=await this.provider.waitForTransaction(o.hash,this.c.confirmations,45000);}
    if(!receipt||(await this.provider.getBlockNumber())-receipt.blockNumber+1<this.c.confirmations)fail('Reservation pending',503);
    this.db.prepare('UPDATE orders SET raw=NULL,hash=NULL WHERE id=?').run(id);
    if(receipt.status!==1)fail('Reservation reverted; retry original order',503);
   }
   if(!o.cards){const free=await this.availableBalance(),usedArt=new Set();let remaining=free;const selectedRates=['coupon','welcome'].includes(o.kind)?rates:[50,80,120,200,300];const cards=tiers(o.count,this.rng).map((tier,i)=>{const unused=art[tier].filter(index=>!usedArt.has(index)),pool=unused.length?unused:art[tier],artIndex=pool[randomInt(pool.length)];usedArt.add(artIndex);const basis=['coupon','welcome'].includes(o.kind)?remaining:free,amount=basis*BigInt(selectedRates[tier])/1000000n;remaining-=amount;return{basis:basis.toString(),id:ethers.keccak256(ethers.toUtf8Bytes(`${this.c.chainId}:${this.c.vault}:${o.tx}:${i}`)),tier,artIndex,amount:amount.toString(),revealed:false};});
    if(cards.some(c=>BigInt(c.amount)===0n))fail('Vault needs funding',503);
    this.db.prepare("UPDATE orders SET cards=?,status='reserving' WHERE id=?").run(JSON.stringify(cards),id);o=this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
   }
   const cards=JSON.parse(o.cards);
   if(this.vouchers){await this.vouchers.issue(o);return;}
   if(this.registrationMode==='admin-wallet'){if(o.raw)fail('Signed server transaction exists; recover original mode first',503);const ready=await this.manual.confirmed(cards,o.address);this.db.prepare('UPDATE orders SET status=?,error=NULL WHERE id=?').run(ready?'ready':'awaiting_admin',id);return;}
   for(const c of cards){const existing=await this.vault.rewards(c.id);if(existing.amount>0n){if(ethers.getAddress(existing.beneficiary)!==o.address||existing.amount!==BigInt(c.amount))fail('Reward conflict; operator attention required',503);continue;}
    // Persist signed raw transaction BEFORE broadcast; restarts rebroadcast the same nonce/hash.
    o=this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    let raw=o.raw,hash=o.hash;
    if(!raw){const request=await this.vault.reserveReward.populateTransaction(c.id,o.address,BigInt(c.amount));const populated=await this.signer.populateTransaction(request);raw=await this.signer.signTransaction(populated);hash=ethers.keccak256(raw);this.db.prepare('UPDATE orders SET raw=?,hash=? WHERE id=?').run(raw,hash,id);}
    let receipt=await this.provider.getTransactionReceipt(hash);if(!receipt){try{await this.provider.broadcastTransaction(raw);}catch(e){if(!await this.provider.getTransaction(hash))throw e;}receipt=await this.provider.waitForTransaction(hash,this.c.confirmations,45000);}
    if(!receipt)fail('Reservation pending',503);
    if(receipt.status!==1){this.db.prepare('UPDATE orders SET raw=NULL,hash=NULL WHERE id=?').run(id);fail('Reservation reverted; retry after funding/unpause',503);}
    // Wait required confirmations even if a receipt was already found during restart.
    if((await this.provider.getBlockNumber())-receipt.blockNumber+1<this.c.confirmations)fail('Reservation awaiting confirmations',503);
    this.db.prepare('UPDATE orders SET raw=NULL,hash=NULL WHERE id=?').run(id);
   }
   this.db.prepare("UPDATE orders SET status='ready',error=NULL,raw=NULL,hash=NULL WHERE id=?").run(id);
  }catch(e){this.db.prepare('UPDATE orders SET error=? WHERE id=?').run('needs_retry',id);throw e;}
 }
 recover(){return this.serial(async()=>{const orders=this.db.prepare("SELECT id FROM orders WHERE tx IS NOT NULL AND status!='ready' ORDER BY created").all();for(const o of orders){try{await this.settle(o.id);}catch{break;}}});}
 reveal(address,id,cardId){const o=this.owned(address,id);if(o.status!=='ready')fail('Rewards not yet reserved',409);const cards=JSON.parse(o.cards),c=cards.find(c=>c.id===cardId);if(!c)fail('Card not found',404);c.revealed=true;this.db.prepare('UPDATE orders SET cards=? WHERE id=?').run(JSON.stringify(cards),id);return{...c,source:'chain',chainId:this.c.chainId,vaultAddress:this.c.vault};}
}
module.exports={DrawService,tiers,TOKEN,VAULT};
