'use strict';
const {ethers}=require('ethers');
const policy=require('./support/reward-policy.cjs'),SCALE=BigInt(policy.couponScale),FUNDING=BigInt(policy.couponFundingWei);
const {HolderCredits,distribute}=require('./holder-credits.cjs');
const fundingABI=new ethers.Interface(['event Funded(address indexed sender,uint256 amount)']);
const reject=(message,status=400)=>{const e=Error(message);e.status=status;throw e;};
class CouponStore{
 constructor(service){this.s=service;this.token=new ethers.Contract(service.c.token,['function balanceOf(address) view returns(uint256)','function totalSupply() view returns(uint256)'],service.provider);
  service.db.exec(`CREATE TABLE IF NOT EXISTS coupon_funding(id TEXT PRIMARY KEY,block INTEGER,blockHash TEXT,snapshot INTEGER,amount TEXT,units TEXT,supply TEXT);
   CREATE TABLE IF NOT EXISTS coupon_grants(address TEXT,eventId TEXT,units TEXT,PRIMARY KEY(address,eventId));
   CREATE TABLE IF NOT EXISTS coupon_accounts(address TEXT PRIMARY KEY,balance TEXT,spent TEXT);
   CREATE TABLE IF NOT EXISTS welcome_draws(address TEXT PRIMARY KEY,orderId TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS coupon_debits(orderId TEXT PRIMARY KEY,address TEXT,units TEXT);
   CREATE TABLE IF NOT EXISTS coupon_scan(singleton INTEGER PRIMARY KEY CHECK(singleton=1),block INTEGER);`);
  const fundingColumns=service.db.prepare('PRAGMA table_info(coupon_funding)').all().map(c=>c.name);
  if(!fundingColumns.includes('allocation'))service.db.exec('ALTER TABLE coupon_funding ADD COLUMN allocation TEXT');
  this.holders=new HolderCredits(this);
  const columns=service.db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name);
  if(!columns.includes('kind'))service.db.exec("ALTER TABLE orders ADD COLUMN kind TEXT NOT NULL DEFAULT 'legacy'");
  if(!columns.includes('requestId'))service.db.exec('ALTER TABLE orders ADD COLUMN requestId TEXT');
  service.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS coupon_request ON orders(address,kind,requestId)');
  service.db.prepare('INSERT OR IGNORE INTO coupon_scan VALUES(1,?)').run(service.c.startBlock-1);
 }
 async prepare(){const s=this.s,cursor=s.db.prepare('SELECT block FROM coupon_scan WHERE singleton=1').get().block;if(cursor!==s.c.startBlock-1||s.db.prepare('SELECT id FROM coupon_funding LIMIT 1').get())return;
  let low=Math.max(0,s.c.startBlock),high=await s.provider.getBlockNumber();if(await s.provider.getCode(s.c.token,high)==='0x')return;
  while(low<high){const mid=Math.floor((low+high)/2);if(await s.provider.getCode(s.c.token,mid)==='0x')low=mid+1;else high=mid;}
  s.db.prepare('UPDATE coupon_scan SET block=? WHERE singleton=1').run(low-1);
 }
 scanStatus(){const scannedThrough=this.s.db.prepare('SELECT block FROM coupon_scan WHERE singleton=1').get().block;return{scannedThrough,confirmedThrough:this.lastConfirmed??scannedThrough,scanPending:(this.lastConfirmed??scannedThrough)>scannedThrough};}
 sync(){return this.s.serial(()=>this.scan());}
 pending(address){return this.s.db.prepare('SELECT COUNT(*) AS n FROM coupon_funding f WHERE NOT EXISTS(SELECT 1 FROM coupon_grants g WHERE g.address=? AND g.eventId=f.id)').get(address).n;}
 async scan(){const s=this.s,head=await s.provider.getBlockNumber(),confirmed=head-s.c.confirmations+1;this.lastConfirmed=confirmed;if(confirmed<0)return;
  let cursor=s.db.prepare('SELECT block FROM coupon_scan WHERE singleton=1').get().block;
  const end=Math.min(confirmed,cursor+20000);
  while(cursor<end){const to=Math.min(end,cursor+2000),logs=await s.provider.getLogs({address:s.c.vault,topics:[ethers.id('Funded(address,uint256)')],fromBlock:Math.max(0,cursor+1),toBlock:to});
   for(const log of logs){const id=log.transactionHash+':'+log.index;if(s.db.prepare('SELECT id FROM coupon_funding WHERE id=?').get(id))continue;
    const event=fundingABI.parseLog(log),snapshot=Math.max(0,log.blockNumber-1);let supply=0n;
    if(await s.provider.getCode(s.c.token,snapshot)!=='0x')supply=await this.token.totalSupply({blockTag:snapshot});
    const amount=event.args.amount,carry=BigInt(s.db.prepare('SELECT carry FROM credit_policy_state WHERE singleton=1').get().carry);
    const accumulated=supply>0n?carry+amount:carry,batches=supply>0n?accumulated/FUNDING:0n;
    const allocation=batches>0n?distribute(await this.holders.snapshot(snapshot),batches):{};
    const units=batches*20n*SCALE;
    s.db.exec('BEGIN IMMEDIATE');try{
     s.db.prepare('INSERT INTO coupon_funding(id,block,blockHash,snapshot,amount,units,supply,allocation) VALUES(?,?,?,?,?,?,?,?)').run(id,log.blockNumber,log.blockHash,snapshot,amount.toString(),units.toString(),supply.toString(),JSON.stringify(allocation));
     s.db.prepare('UPDATE credit_policy_state SET carry=? WHERE singleton=1').run((supply>0n?accumulated%FUNDING:carry).toString());s.db.exec('COMMIT');
    }catch(e){s.db.exec('ROLLBACK');throw e;}
   }
   s.db.prepare('UPDATE coupon_scan SET block=? WHERE singleton=1').run(to);cursor=to;
  }
 }
 async accrue(address){const s=this.s;s.db.prepare("INSERT OR IGNORE INTO coupon_accounts VALUES(?,'0','0')").run(address);
  const events=s.db.prepare('SELECT f.* FROM coupon_funding f WHERE NOT EXISTS(SELECT 1 FROM coupon_grants g WHERE g.address=? AND g.eventId=f.id) ORDER BY block,id LIMIT 100').all(address);
  for(const e of events){const block=await s.provider.getBlock(e.block);if(!block||block.hash!==e.blockHash)reject('Funding confirmation changed; operator review required',503);
   let units;
   if(e.allocation!==null)units=BigInt(JSON.parse(e.allocation)[address.toLowerCase()]||'0');
   else{const balance=BigInt(e.supply)>0n?await this.token.balanceOf(address,{blockTag:e.snapshot}):0n;units=BigInt(e.supply)>0n&&balance>=this.minimumHolding()?BigInt(e.units)*balance/BigInt(e.supply):0n;}
   s.db.exec('BEGIN IMMEDIATE');try{const inserted=s.db.prepare('INSERT OR IGNORE INTO coupon_grants VALUES(?,?,?)').run(address,e.id,units.toString()).changes;
    if(inserted){const a=this.account(address);s.db.prepare('UPDATE coupon_accounts SET balance=? WHERE address=?').run((BigInt(a.balance)+units).toString(),address);}s.db.exec('COMMIT');
   }catch(err){s.db.exec('ROLLBACK');throw err;}
  }
 }
 minimumHolding(){return ethers.parseUnits(String(policy.minimumHoldingTokens),this.s.decimals);}
 async eligibility(address){const holding=await this.token.balanceOf(address),minimum=this.minimumHolding();return{holdingRaw:holding.toString(),minimumHoldingRaw:minimum.toString(),minimumHoldingTokens:policy.minimumHoldingTokens,holdingEligible:holding>=minimum};}
 account(address){return this.s.db.prepare('SELECT * FROM coupon_accounts WHERE address=?').get(address)||{balance:'0',spent:'0'};}
 balance(address){return this.s.serial(async()=>{await this.scan();await this.accrue(address);const pending=this.s.db.prepare('SELECT COUNT(*) AS n FROM coupon_funding f WHERE NOT EXISTS(SELECT 1 FROM coupon_grants g WHERE g.address=? AND g.eventId=f.id)').get(address).n;return{...this.account(address),welcome:this.welcomeStatus(address),...await this.eligibility(address),...this.scanStatus(),scale:SCALE.toString(),fundingWei:FUNDING.toString(),creditsPerFunding:20,guaranteedTopHolders:10,allocationPolicy:'top10-plus-eligible-proportional-v2',pendingEvents:pending,snapshot:'block-before-funding',transferable:false,fixedRedemptionValue:false};});}
 draw(address,count,requestId){return this.s.serial(async()=>{const s=this.s;
  if(![1,5].includes(count)||!/^[a-f0-9]{32}$/.test(requestId||''))reject('Invalid coupon draw');
  let order=s.db.prepare("SELECT * FROM orders WHERE address=? AND kind='coupon' AND requestId=?").get(address,requestId);
  if(order){await s.settle(order.id);return s.get(address,order.id);}
  if(!(await s.config()).enabled)reject('Coupon draws are not open',503);
  if(!(await this.eligibility(address)).holdingEligible)reject('holdingRequired',403);
  await this.scan();await this.accrue(address);if(this.scanStatus().scanPending||this.pending(address)>0)reject('couponSyncing',503);const account=this.account(address),cost=BigInt(count)*SCALE;if(BigInt(account.balance)<cost)reject('Not enough draw credits',409);
  const now=Date.now(),id=require('node:crypto').randomBytes(32).toString('hex'),block=await s.provider.getBlockNumber();
  s.db.exec('BEGIN IMMEDIATE');try{s.db.prepare('UPDATE coupon_accounts SET balance=?,spent=? WHERE address=?').run((BigInt(account.balance)-cost).toString(),(BigInt(account.spent)+cost).toString(),address);
   s.db.prepare("INSERT INTO orders(id,address,count,created,expires,block,tx,status,kind,requestId) VALUES(?,?,?,?,?,?,?,'paid','coupon',?)").run(id,address,count,now,now+1800000,block,'coupon:'+id,requestId);
   s.db.prepare('INSERT INTO coupon_debits VALUES(?,?,?)').run(id,address,cost.toString());s.db.exec('COMMIT');
  }catch(err){s.db.exec('ROLLBACK');throw err;}await s.settle(id);return s.get(address,id);
 });}
 welcomeStatus(address){const row=this.s.db.prepare('SELECT orderId FROM welcome_draws WHERE address=?').get(ethers.getAddress(address).toLowerCase());return{available:!row,used:!!row,orderId:row?.orderId||null,count:1,requiresHolding:false};}
 welcomeDraw(address,requestId){return this.s.serial(async()=>{const s=this.s;address=ethers.getAddress(address);if(!/^[a-f0-9]{32}$/.test(requestId||''))reject('Invalid welcome draw');
  const prior=this.welcomeStatus(address);if(prior.orderId){await s.settle(prior.orderId);return s.get(address,prior.orderId);}
  if(!(await s.config()).enabled)reject('Welcome draws are not open',503);
  const now=Date.now(),id=require('node:crypto').randomBytes(32).toString('hex'),block=await s.provider.getBlockNumber();
  s.db.exec('BEGIN IMMEDIATE');try{
   s.db.prepare("INSERT INTO orders(id,address,count,created,expires,block,tx,status,kind,requestId) VALUES(?,?,1,?,?,?,?,'paid','welcome',?)").run(id,address,now,now+1800000,block,'welcome:'+id,requestId);
   s.db.prepare('INSERT INTO welcome_draws VALUES(?,?,?)').run(address.toLowerCase(),id,now);
   s.db.prepare('INSERT INTO coupon_debits VALUES(?,?,?)').run(id,address,'0');s.db.exec('COMMIT');
  }catch(err){s.db.exec('ROLLBACK');throw err;}
  await s.settle(id);return s.get(address,id);
 });}
 verifyDebit(order){if(order.kind==='welcome'){const grant=this.welcomeStatus(order.address),debit=this.s.db.prepare('SELECT * FROM coupon_debits WHERE orderId=? AND address=?').get(order.id,order.address);if(grant.orderId!==order.id||order.count!==1||!debit||debit.units!=='0')reject('Welcome entitlement is missing',503);return;}const debit=this.s.db.prepare('SELECT * FROM coupon_debits WHERE orderId=? AND address=?').get(order.id,order.address);if(!debit||BigInt(debit.units)!==BigInt(order.count)*SCALE)reject('Credit debit is missing',503);}
}
module.exports={CouponStore,SCALE,FUNDING};
