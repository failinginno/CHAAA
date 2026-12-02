'use strict';
const {randomInt,randomBytes}=require('node:crypto');
const {artByTier}=require('./support/art-catalog.cjs');
const reject=(message,status=400)=>{const e=Error(message);e.status=status;throw e;};
class FusionStore{
 constructor(service){this.s=service;this.rng=randomInt;service.db.exec(`
 CREATE TABLE IF NOT EXISTS fusion_materials(id TEXT PRIMARY KEY,address TEXT,tier INTEGER,artIndex INTEGER,consumed INTEGER DEFAULT 0,origin TEXT);
 CREATE TABLE IF NOT EXISTS fusions(address TEXT,requestId TEXT,result TEXT,created INTEGER,PRIMARY KEY(address,requestId));`);}
 sourceCards(address){return this.s.db.prepare("SELECT cards FROM orders WHERE address=? AND status='ready'").all(address).flatMap(o=>JSON.parse(o.cards)).filter(c=>c.revealed);}
 async importCard(address,card,blockTag){
  const existing=this.s.db.prepare('SELECT * FROM fusion_materials WHERE id=? AND address=?').get(card.id,address);if(existing)return existing;
  const reward=await this.s.vault.rewards(card.id,{blockTag});
  if(reward.beneficiary.toLowerCase()!==address.toLowerCase()||!reward.claimed)return null;
  this.s.db.prepare('INSERT OR IGNORE INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(card.id,address,card.tier,card.artIndex,'draw');
  return this.s.db.prepare('SELECT * FROM fusion_materials WHERE id=? AND address=?').get(card.id,address);
 }
 async inventory(address){
  const blockTag=Math.max(0,await this.s.provider.getBlockNumber()-this.s.c.confirmations+1),cards=this.sourceCards(address);
  for(let i=0;i<cards.length;i+=4)await Promise.all(cards.slice(i,i+4).map(c=>this.importCard(address,c,blockTag)));
  return{cards:this.s.db.prepare('SELECT * FROM fusion_materials WHERE address=? AND consumed=0 ORDER BY tier,id').all(address),spent:this.s.db.prepare('SELECT id FROM fusion_materials WHERE address=? AND consumed=1').all(address).map(c=>c.id),history:this.s.db.prepare('SELECT result FROM fusions WHERE address=? ORDER BY created DESC LIMIT 20').all(address).map(r=>JSON.parse(r.result))};
 }
 fuse(address,ids,requestId){return this.s.serial(async()=>{
  if(!/^[a-f0-9]{32}$/.test(requestId||''))reject('Invalid fusion request');
  const previous=this.s.db.prepare('SELECT result FROM fusions WHERE address=? AND requestId=?').get(address,requestId);if(previous)return JSON.parse(previous.result);
  if(!Array.isArray(ids)||ids.length!==5||new Set(ids).size!==5||ids.some(id=>typeof id!=='string'))reject('Choose five different cards');
  const blockTag=Math.max(0,await this.s.provider.getBlockNumber()-this.s.c.confirmations+1),sources=this.sourceCards(address),materials=[];
  for(const id of ids){let material=this.s.db.prepare('SELECT * FROM fusion_materials WHERE id=? AND address=?').get(id,address);
   if(!material){const card=sources.find(c=>c.id===id);if(card)material=await this.importCard(address,card,blockTag);}
   if(!material||material.consumed)reject('Material is unavailable or BNB is not claimed');materials.push(material);
  }
  const tier=materials[0].tier;if(tier<0||tier>=4||materials.some(c=>c.tier!==tier))reject('Five cards must have the same grade below Legendary');
  const success=this.rng(2)===1,newTier=tier+1,card=success?{id:'fusion:'+randomBytes(16).toString('hex'),tier:newTier,artIndex:artByTier[newTier][this.rng(artByTier[newTier].length)],origin:'fusion',amount:'0',collectibleOnly:true}:null;
  const result={requestId,success,materials:ids,tier,card,created:Date.now(),collectibleOnly:true};
  this.s.db.exec('BEGIN IMMEDIATE');try{
   for(const id of ids){if(this.s.db.prepare('UPDATE fusion_materials SET consumed=1 WHERE id=? AND address=? AND consumed=0').run(id,address).changes!==1)reject('Material already consumed',409);}
   if(card)this.s.db.prepare('INSERT INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(card.id,address,card.tier,card.artIndex,'fusion');
   this.s.db.prepare('INSERT INTO fusions VALUES(?,?,?,?)').run(address,requestId,JSON.stringify(result),result.created);this.s.db.exec('COMMIT');
  }catch(e){this.s.db.exec('ROLLBACK');throw e;}return result;
 });}
}
module.exports={FusionStore};
