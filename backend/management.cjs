'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
// Never serve directories: only explicit public assets and a generated, secret-free profile.
function managementAssets({origin,settings,env}){const root=path.resolve(__dirname,'..'),files={
 '/admin':'deployment/admin.html','/deployment/admin.js':'deployment/admin.js','/deployment/admin-rewards.js':'deployment/admin-rewards.js','/deployment/admin-vouchers.js':'deployment/admin-vouchers.js','/deployment/admin-backups.js':'deployment/admin-backups.js',
 '/artifacts/RewardVault.json':'artifacts/RewardVault.json','/artifacts/TaxTreasury.json':'artifacts/TaxTreasury.json','/artifacts/VoucherRewardVault.json':'artifacts/VoucherRewardVault.json'};
 return async(req,res)=>{const url=new URL(req.url,'http://localhost').pathname;if(!['GET','HEAD'].includes(req.method))return false;let text,type;
 if(url==='/deployment/bnb-mainnet.json'){text=JSON.stringify({chainId:settings.chainId,managementWallet:env.DRAW_MANAGEMENT_WALLET,tokenAddress:settings.token,rewardVaultAddress:settings.vault,taxTreasuryAddress:env.DRAW_TAX_TREASURY_ADDRESS,rewardRegistration:env.DRAW_REWARD_REGISTRATION||'server',adminApiOrigin:origin,launchEnabled:env.DRAW_LIVE_ENABLED==='true'});type='application/json';}
 else if(url==='/deployment/issuer-public.json'){text=JSON.stringify({address:env.DRAW_PUBLIC_ISSUER||env.DRAW_MANUAL_ISSUER});type='application/json';}
 else if(files[url]){text=await fs.readFile(path.join(root,files[url]),'utf8');type=url.endsWith('.js')?'text/javascript':url.endsWith('.json')?'application/json':'text/html';if(url==='/admin')text=text.replace(/<p><a href="\/voucher">.*?<\/a><\/p>/,'');}
 else return false;
 res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"});res.end(req.method==='HEAD'?undefined:text);return true;};}
module.exports={managementAssets};
