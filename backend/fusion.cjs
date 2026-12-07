'use strict';
const {randomInt,randomBytes}=require('node:crypto');
const {ethers}=require('ethers');
const {artByTier}=require('./support/art-catalog.cjs');
const reject=(message,status=400)=>{const e=Error(message);e.status=status;throw e;};
const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const abi=new ethers.Interface(['function forfeitForFusion(bytes32[] rewardIds)','function forfeitVouchers((bytes32 rewardId,address beneficiary,uint256 amount,uint256 sequence,uint8 tier,uint16 artIndex)[] vs,bytes[] signatures,(uint256 totalIssued,uint256 count,bool finalBudget) b,bytes budgetSignature)']);
class FusionStore{
 constructor(service){this.s=service;this.rng=randomInt;service.db.exec(`
 CREATE TABLE IF NOT EXISTS fusion_materials(id TEXT PRIMARY KEY,address TEXT,tier INTEGER,artIndex INTEGER,consumed INTEGER DEFAULT 0,origin TEXT);
 CREATE TABLE IF NOT EXISTS fusions(address TEXT,requestId TEXT,result TEXT,created INTEGER,PRIMARY KEY(address,requestId));
 CREATE TABLE IF NOT EXISTS fusion_pending(address TEXT,requestId TEXT,ids TEXT,drawIds TEXT,tier INTEGER,created INTEGER,tx TEXT,PRIMARY KEY(address,requestId));`);}
 sourceCards(address){return this.s.db.prepare("SELECT cards FROM orders WHERE address=? AND status='ready'").all(address).flatMap(o=>JSON.parse(o.cards)).filter(c=>c.revealed);}
 block(){return this.s.provider.getBlockNumber().then(head=>Math.max(0,head-this.s.c.confirmations+1));}
 async state(address,card,blockTag){const reward=await this.s.vault.rewards(card.id,{blockTag});const owned=reward.amount===0n&&this.s.vouchers?card.voucher?.beneficiary.toLowerCase()===address.toLowerCase():reward.beneficiary.toLowerCase()===address.toLowerCase()&&reward.amount===BigInt(card.amount);const consumed=this.s.fusionSupported?await this.s.vault.fusionConsumed(card.id,{blockTag}):false;return{owned,claimed:reward.claimed,consumed};}
 async importCard(address,card,blockTag,{allowForfeited=false}={}){
  const old=this.s.db.prepare('SELECT * FROM fusion_materials WHERE id=? AND address=?').get(card.id,address);
  if(old?.consumed)return null;
  const state=await this.state(address,card,blockTag);
  if(!state.owned||state.claimed||(!allowForfeited&&state.consumed))return null;
  this.s.db.prepare('INSERT OR IGNORE INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(card.id,address,card.tier,card.artIndex,'draw');
  return this.s.db.prepare('SELECT * FROM fusion_materials WHERE id=? AND address=?').get(card.id,address);
 }
 async inventory(address){
  const blockTag=await this.block(),sources=this.sourceCards(address),eligible=[],claimedIds=[],spent=new Set(this.s.db.prepare('SELECT id FROM fusion_materials WHERE address=? AND consumed=1').all(address).map(c=>c.id));
  for(let i=0;i<sources.length;i+=4){await Promise.all(sources.slice(i,i+4).map(async c=>{const state=await this.state(address,c,blockTag);if(state.claimed)claimedIds.push(c.id);if(state.consumed)spent.add(c.id);if(state.owned&&!state.claimed&&!state.consumed&&!spent.has(c.id)){const m=await this.importCard(address,c,blockTag);if(m)eligible.push(m);}}));}
  eligible.push(...this.s.db.prepare("SELECT * FROM fusion_materials WHERE address=? AND origin='fusion' AND consumed=0").all(address));
  const pending=this.s.db.prepare('SELECT p.* FROM fusion_pending p WHERE p.address=? AND NOT EXISTS(SELECT 1 FROM fusions f WHERE f.address=p.address AND f.requestId=p.requestId) ORDER BY p.created DESC LIMIT 10').all(address).map(p=>({...p,ids:JSON.parse(p.ids),drawIds:JSON.parse(p.drawIds)}));
  return{cards:eligible,claimedIds,spent:[...spent],pending,fusionSupported:!!this.s.fusionSupported,history:this.s.db.prepare('SELECT result FROM fusions WHERE address=? ORDER BY created DESC LIMIT 20').all(address).map(r=>JSON.parse(r.result))};
 }
 validate(ids,requestId){if(!/^[a-f0-9]{32}$/.test(requestId||''))reject('Invalid fusion request');if(!Array.isArray(ids)||ids.length!==5||new Set(ids).size!==5||ids.some(id=>typeof id!=='string'))reject('Choose five different cards');}
 prepare(address,ids,requestId){return this.s.serial(()=>this._prepare(address,ids,requestId));}
 async _prepare(address,ids,requestId){
  this.validate(ids,requestId);const previous=this.s.db.prepare('SELECT * FROM fusion_pending WHERE address=? AND requestId=?').get(address,requestId);
  if(previous){if(!same(ids,JSON.parse(previous.ids)))reject('Fusion request has different materials',409);return{...previous,ids:JSON.parse(previous.ids),drawIds:JSON.parse(previous.drawIds)};}
  const blockTag=await this.block(),sources=this.sourceCards(address),materials=[];
  for(const id of ids){let m=this.s.db.prepare("SELECT * FROM fusion_materials WHERE address=? AND id=? AND origin='fusion'").get(address,id);if(!m){const c=sources.find(c=>c.id===id);if(c)m=await this.importCard(address,c,blockTag);}if(!m||m.consumed)reject('Material unavailable: only unclaimed cards can be fused');materials.push(m);}
  const tier=materials[0].tier;if(tier<0||tier>=4||materials.some(c=>c.tier!==tier))reject('Five cards must have the same grade below Legendary');
  const drawIds=materials.filter(c=>c.origin==='draw').map(c=>c.id);if(drawIds.length&&!this.s.fusionSupported)reject('Vault upgrade required for unclaimed-only fusion',503);
  const created=Date.now();this.s.db.prepare('INSERT INTO fusion_pending(address,requestId,ids,drawIds,tier,created) VALUES(?,?,?,?,?,?)').run(address,requestId,JSON.stringify(ids),JSON.stringify(drawIds),tier,created);
  return{requestId,ids,drawIds,tier,created,tx:null};
 }
 fuse(address,ids,requestId,txHash=null){return this.s.serial(async()=>{
  this.validate(ids,requestId);const previous=this.s.db.prepare('SELECT result FROM fusions WHERE address=? AND requestId=?').get(address,requestId);
  if(previous){const result=JSON.parse(previous.result);if(!same(ids,result.materials))reject('Fusion request has different materials',409);await this.s.persistBackup();return result;}
  const pending=await this._prepare(address,ids,requestId),drawIds=pending.drawIds;
  if(drawIds.length){
   const hash=txHash||pending.tx;if(!/^0x[a-fA-F0-9]{64}$/.test(hash||''))reject('Confirm the fusion material transaction in your wallet',409);
   if(pending.tx&&pending.tx.toLowerCase()!==hash.toLowerCase())reject('A different fusion transaction is already pending',409);
   const tx=await this.s.provider.getTransaction(hash);let decoded;try{decoded=tx&&abi.parseTransaction({data:tx.data});}catch{}
   if(!tx||ethers.getAddress(tx.from)!==ethers.getAddress(address)||!tx.to||ethers.getAddress(tx.to)!==this.s.c.vault||Number(tx.chainId)!==this.s.c.chainId||tx.value!==0n||decoded?.name!==(this.s.vouchers?'forfeitVouchers':'forfeitForFusion')||!same(Array.from(decoded.args[0],v=>this.s.vouchers?v.rewardId:v),drawIds))reject('Wrong fusion transaction');
   this.s.db.prepare('UPDATE fusion_pending SET tx=? WHERE address=? AND requestId=?').run(hash.toLowerCase(),address,requestId);
   const receipt=await this.s.provider.getTransactionReceipt(hash),head=await this.s.provider.getBlockNumber();
   if(!receipt||head-receipt.blockNumber+1<this.s.c.confirmations)reject('Fusion transaction is confirming; retry the same request',409);
   const block=await this.s.provider.getBlock(receipt.blockNumber);
   if(receipt.status!==1||block.hash!==receipt.blockHash||block.timestamp*1000<pending.created-15000)reject('Fusion transaction is invalid or reverted');
  }
  const blockTag=await this.block(),sources=this.sourceCards(address),materials=[];
  for(const id of ids){let m=this.s.db.prepare('SELECT * FROM fusion_materials WHERE address=? AND id=?').get(address,id);if(!m||m.consumed)reject('Material already consumed or unavailable',409);
   if(m.origin==='draw'){const card=sources.find(c=>c.id===id);if(!card)reject('Material unavailable');const state=await this.state(address,card,blockTag);if(!state.owned||state.claimed||!state.consumed)reject('Material must be unclaimed and forfeited for fusion');}
   if(m.tier!==pending.tier)reject('Five cards must have the same grade below Legendary');materials.push(m);
  }
  const success=this.rng(2)===1,tier=pending.tier,newTier=tier+1,card=success?{id:'fusion:'+randomBytes(16).toString('hex'),tier:newTier,artIndex:artByTier[newTier][this.rng(artByTier[newTier].length)],origin:'fusion',amount:'0',collectibleOnly:true}:null;
  const result={requestId,success,materials:ids,tier,card,created:Date.now(),collectibleOnly:true,tx:txHash||pending.tx||null};
  this.s.db.exec('BEGIN IMMEDIATE');try{for(const id of ids)if(this.s.db.prepare('UPDATE fusion_materials SET consumed=1 WHERE id=? AND address=? AND consumed=0').run(id,address).changes!==1)reject('Material already consumed',409);
   if(card)this.s.db.prepare('INSERT INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(card.id,address,card.tier,card.artIndex,'fusion');this.s.db.prepare('INSERT INTO fusions VALUES(?,?,?,?)').run(address,requestId,JSON.stringify(result),result.created);this.s.db.exec('COMMIT');
  }catch(e){this.s.db.exec('ROLLBACK');throw e;}await this.s.persistBackup();return result;
 });}
}
module.exports={FusionStore};
