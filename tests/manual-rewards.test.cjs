const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ethers}=require('ethers'),ganache=require('ganache');
const {DrawService}=require('../backend/service.cjs'),{apiServer}=require('../backend/http.cjs');
test('administrator-wallet registration persists draws without keys, hides rewards until confirmed and pays once',async()=>{
 const rpc=ganache.server({logging:{quiet:true},chain:{chainId:1337}});await rpc.listen(0);
 const provider=new ethers.JsonRpcProvider('http://127.0.0.1:'+rpc.address().port,undefined,{cacheTimeout:-1,pollingInterval:30});
 const [admin,user,other]=Object.values(rpc.provider.getInitialAccounts()).map(a=>new ethers.Wallet(a.secretKey,provider));const temp=fs.mkdtempSync(path.join(os.tmpdir(),'astrava-manual-'));let s,server;
 try{
 const reward=require('./fixtures/RewardVault.json'),asset=require('./fixtures/PaymentToken.json');
 const vault=await new ethers.ContractFactory(reward.abi,reward.bytecode,admin).deploy(admin.address,admin.address);await vault.waitForDeployment();const token=await new ethers.ContractFactory(asset.abi,asset.bytecode,user).deploy();await token.waitForDeployment();await(await admin.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('1')})).wait();
 const options={dbPath:path.join(temp,'manual.sqlite'),provider,chainId:1337,token:await token.getAddress(),vault:await vault.getAddress(),recipient:other.address,origin:'http://localhost',confirmations:2,registrationMode:'admin-wallet',manualIssuer:admin.address};
 async function open(){s=new DrawService(options);await s.initialize();s.allowNewOrders=true;s.rewardPolicyApproved=true;s.coupons.scan=async()=>{};s.coupons.accrue=async()=>{};s.coupons.pending=()=>0;s.signer.signTransaction=()=>assert.fail('Server must not sign');}
 await open();assert.ok(s.signer instanceof ethers.VoidSigner);s.db.prepare("INSERT INTO coupon_accounts VALUES(?,'20000000000000000000','0')").run(user.address);
 const id='a'.repeat(32),draw=await s.coupons.draw(user.address,5,id);assert.equal(draw.status,'awaiting_admin');assert.equal(draw.awaitingAdmin,true);assert.deepEqual(draw.cards,[]);const fixed=s.db.prepare('SELECT cards FROM orders WHERE id=?').get(draw.id).cards;
 assert.equal((await s.config()).reason,'settlementPending');assert.throws(()=>s.reveal(user.address,draw.id,JSON.parse(fixed)[0].id),/not yet reserved/);await assert.rejects(s.manual.pending(user.address),/administrator/);await assert.rejects(vault.connect(user).claim(JSON.parse(fixed)[0].id));
 const again=await s.coupons.draw(user.address,5,id);assert.equal(again.id,draw.id);assert.equal(s.coupons.account(user.address).spent,'5000000000000000000');assert.equal(s.db.prepare('SELECT cards FROM orders WHERE id=?').get(draw.id).cards,fixed);
 s.close();await open();await s.recover();assert.equal(s.db.prepare('SELECT cards FROM orders WHERE id=?').get(draw.id).cards,fixed);
 server=await apiServer(s,{origin:options.origin,port:0});const base='http://127.0.0.1:'+server.address().port;
 async function login(wallet){const c=s.challenge(wallet.address);return s.login(c.nonce,await wallet.signMessage(c.message)).token;}
 const auth=await login(admin),userAuth=await login(user);const headers={'Content-Type':'application/json',Authorization:'Bearer '+auth};
 assert.equal((await fetch(base+'/api/admin/rewards',{headers:{Authorization:'Bearer '+userAuth}})).status,403);
 assert.equal((await fetch(base+'/api/admin/rewards')).status,401);
 let pending=await(await fetch(base+'/api/admin/rewards',{headers})).json();assert.equal(pending.orders[0].requests.length,5);
 for(const [i,r]of pending.orders[0].requests.entries()){assert.equal(r.beneficiary,user.address);assert.equal(r.to,await vault.getAddress());const parsed=vault.interface.parseTransaction({data:r.data});assert.equal(parsed.name,'reserveReward');assert.equal(parsed.args[0],r.rewardId);await(await admin.sendTransaction({to:r.to,data:r.data})).wait();if(i===0){assert.equal((await s.manual.reconcile(admin.address,draw.id)).status,'awaiting_admin');}}
 assert.equal((await s.manual.reconcile(admin.address,draw.id)).status,'awaiting_admin');await provider.send('evm_mine',[]);
 const done=await(await fetch(base+'/api/admin/rewards/'+draw.id+'/reconcile',{method:'POST',headers,body:'{}'})).json();assert.equal(done.status,'ready');assert.equal(done.cards.length,5);assert.equal(s.db.prepare('SELECT cards FROM orders WHERE id=?').get(draw.id).cards,fixed);assert.equal(s.coupons.account(user.address).spent,'5000000000000000000');
 const revealed=done.cards.map(c=>s.reveal(user.address,draw.id,c.id));await(await vault.connect(user).claimMany(revealed.map(c=>c.id))).wait();for(const c of revealed)assert.equal((await vault.rewards(c.id)).claimed,true);await assert.rejects(vault.connect(user).claimMany(revealed.map(c=>c.id)));
 pending=await s.manual.pending(admin.address);assert.equal(pending.orders.length,0);
 const app=await require('../backend/start.cjs').start({PORT:'0',DRAW_ORIGIN:'http://localhost',DRAW_RPC_URL:'http://127.0.0.1:'+rpc.address().port,DRAW_CHAIN_ID:'1337',DRAW_TOKEN_ADDRESS:await token.getAddress(),DRAW_VAULT_ADDRESS:await vault.getAddress(),DRAW_PAYMENT_RECIPIENT:other.address,DRAW_REWARD_REGISTRATION:'admin-wallet',DRAW_MANUAL_ISSUER:admin.address,DRAW_ISSUER_KEY:'intentionally-not-a-key',DRAW_START_BLOCK:'0',DRAW_CONFIRMATIONS:'1',DRAW_DATA_DIR:path.join(temp,'startup'),DRAW_LIVE_ENABLED:'false',DRAW_REWARD_POLICY_APPROVED:'false'});
 try{const url='http://127.0.0.1:'+app.server.address().port;let h;for(let i=0;i<80;i++){h=await(await fetch(url+'/healthz')).json();if(h.ready)break;await new Promise(r=>setTimeout(r,50));}assert.equal(h.ready,true);assert.equal(h.paidLaunchRequested,false);const c=await(await fetch(url+'/api/config')).json();assert.equal(c.rewardRegistration,'admin-wallet');assert.equal(c.enabled,false);assert.equal(c.manualIssuer,admin.address);assert.equal(JSON.stringify(c).includes('intentionally-not-a-key'),false);}finally{await app.close();}
 }finally{if(server)await new Promise(r=>server.close(r));s?.close();provider.destroy();await rpc.close();fs.rmSync(temp,{recursive:true,force:true});}
});
