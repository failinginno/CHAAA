'use strict';
const {ethers}=require('ethers');
const SCALE=10n**18n;
function distribute(holders,batches){
 const sorted=[...holders].sort((a,b)=>a.balance===b.balance?a.address.toLowerCase().localeCompare(b.address.toLowerCase()):a.balance>b.balance?-1:1);
 const total=sorted.reduce((n,h)=>n+h.balance,0n),top=sorted.slice(0,10),budget=BigInt(batches)*20n*SCALE;
 const remainder=budget-BigInt(top.length)*BigInt(batches)*SCALE;
 return Object.fromEntries(sorted.map((h,i)=>[h.address.toLowerCase(),((i<10?BigInt(batches)*SCALE:0n)+(total?remainder*h.balance/total:0n)).toString()]));
}
class HolderCredits{
 constructor(store){this.store=store;const {db}=store.s;db.exec(`CREATE TABLE IF NOT EXISTS credit_holders(address TEXT PRIMARY KEY,firstBlock INTEGER);
 CREATE TABLE IF NOT EXISTS credit_holder_scan(singleton INTEGER PRIMARY KEY CHECK(singleton=1),block INTEGER);
 CREATE TABLE IF NOT EXISTS credit_policy_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1),carry TEXT);
 INSERT OR IGNORE INTO credit_policy_state VALUES(1,'0');`);}
 async snapshot(at){
  const {s}=this.store,{db,provider}=s;
  let cursor=db.prepare('SELECT block FROM credit_holder_scan WHERE singleton=1').get()?.block;
  if(cursor===undefined){let low=s.c.startBlock,high=at;
   if(await provider.getCode(s.c.token,at)==='0x')return[];
   while(low<high){const mid=Math.floor((low+high)/2);if(await provider.getCode(s.c.token,mid)==='0x')low=mid+1;else high=mid;}
   cursor=low-1;db.prepare('INSERT INTO credit_holder_scan VALUES(1,?)').run(cursor);
  }
  const end=Math.min(at,cursor+20000),topic=ethers.id('Transfer(address,address,uint256)');
  while(cursor<end){const to=Math.min(end,cursor+2000),logs=await provider.getLogs({address:s.c.token,topics:[topic],fromBlock:cursor+1,toBlock:to});
   db.exec('BEGIN IMMEDIATE');try{for(const log of logs)for(const raw of log.topics.slice(1,3)){const address='0x'+raw.slice(-40).toLowerCase();db.prepare('INSERT INTO credit_holders VALUES(?,?) ON CONFLICT(address) DO UPDATE SET firstBlock=MIN(firstBlock,excluded.firstBlock)').run(address,log.blockNumber);}db.prepare('UPDATE credit_holder_scan SET block=? WHERE singleton=1').run(to);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}cursor=to;
  }
  if(cursor<at){const e=Error('couponSyncing');e.status=503;throw e;}
  const excluded=new Set([ethers.ZeroAddress,'0x000000000000000000000000000000000000dead',s.c.token,s.c.vault].map(a=>a.toLowerCase())),eligible=[];
  const candidates=db.prepare('SELECT address FROM credit_holders WHERE firstBlock<=? ORDER BY address').all(at);
  // Bound RPC concurrency; historical balanceOf is authoritative, not log arithmetic.
  for(let i=0;i<candidates.length;i+=8){const batch=await Promise.all(candidates.slice(i,i+8).map(async({address})=>{
   if(excluded.has(address))return null;const balance=await this.store.token.balanceOf(address,{blockTag:at});
   if(balance<this.store.minimumHolding()||await provider.getCode(address,at)!=='0x')return null;
   return{address,balance};}));eligible.push(...batch.filter(Boolean));}
  return eligible;
 }
}
module.exports={HolderCredits,distribute};
