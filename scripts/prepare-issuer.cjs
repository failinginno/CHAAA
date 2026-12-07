'use strict';
// Never print the private key or pass it on a command line.
const fs=require('node:fs'),path=require('node:path');
const {Wallet}=require('ethers');
const root=path.resolve(__dirname,'..'),file=path.join(root,'backend/.env');
let text=fs.existsSync(file)?fs.readFileSync(file,'utf8'):fs.readFileSync(path.join(root,'deployment/backend-mainnet.env.example'),'utf8');
const existing=text.match(/^DRAW_ISSUER_KEY=(.+)$/m)?.[1]?.trim();
const wallet=existing?new Wallet(existing):Wallet.createRandom();
function set(key,value){const line=new RegExp('^'+key+'=.*$','m');text=line.test(text)?text.replace(line,key+'='+value):text+'\n'+key+'='+value;}
set('DRAW_ISSUER_KEY',wallet.privateKey);set('DRAW_RPC_URL','https://bsc-dataseed.bnbchain.org');
set('DRAW_LIVE_ENABLED','false');set('DRAW_REWARD_POLICY_APPROVED','false');
set('PORT','4182');set('DRAW_ORIGIN','http://127.0.0.1:4182');
fs.writeFileSync(file,text,{mode:0o600});
const publicInfo={chainId:56,address:wallet.address,purpose:'RewardVault issuer only; not treasury owner',privateKeyLocation:'backend/.env (git ignored, never served)',createdOrReused:true};
fs.writeFileSync(path.join(root,'deployment/issuer-public.json'),JSON.stringify(publicInfo,null,2)+'\n');
console.log(JSON.stringify({issuer:wallet.address,reused:!!existing,launchEnabled:false}));
