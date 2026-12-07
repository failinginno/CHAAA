import {adminConnection} from './admin.js';
import {adminApiOrigin} from '/src/admin-api-policy.js';
let token=null,busy=false;
const $=s=>document.querySelector(s),show=s=>$('#backupStatus').textContent=s;
async function connection(){const c=adminConnection(),accounts=await c.provider.send('eth_accounts',[]);if(BigInt(await c.provider.send('eth_chainId',[]))!==BigInt(c.config.chainId)||accounts[0]?.toLowerCase()!==c.config.managementWallet.toLowerCase())throw Error('请连接正确的管理员钱包');return c;}
async function api(path,body){const {config}=await connection();const r=await fetch(adminApiOrigin(config)+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||'后端未准备好');return d;}
async function login(){const {signer,config}=await connection();const publicConfig=await api('config');if(['initializing','initializationOrSyncPending','syncUnavailable'].includes(publicConfig.reason))throw Error('奖励账本同步尚未完成，暂不能读取备份。收税提款不依赖此账本。');if(publicConfig.reason==='tokenPending')throw Error('CA 尚未发币，账本还未初始化；备份配置已就绪。');const c=await api('challenge',{address:config.managementWallet}),signature=await signer.signMessage(c.message);await connection();token=(await api('login',{nonce:c.nonce,signature})).token;}
async function load(){if(!token)await login();const d=await api('admin/backups');show(`加密备份：${d.configured?'已配置':'尚未配置'}\n最近成功：${d.lastSuccessAt||'尚未生成'}\n错误：${!!d.error}\n备份记录：\n${d.files.join('\n')||'暂无'}`);}
async function action(fn){if(busy)return;busy=true;try{await fn();}catch(e){show(e.shortMessage||e.message);}finally{busy=false;}}
$('#loadBackups').onclick=()=>action(load);$('#createBackup').onclick=()=>action(async()=>{if(!token)await login();await api('admin/backups',{});await load();});
