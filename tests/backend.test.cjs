const {test,before,after}=require('node:test');const assert=require('node:assert/strict');const {ethers}=require('ethers');const ganache=require('ganache');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {DrawService,tiers}=require('../backend/service.cjs');const {apiServer}=require('../backend/http.cjs');
let rpc,provider,owner,user,other,token,vault,service,options,temp,api;
before(async()=>{
 rpc=ganache.server({logging:{quiet:true},chain:{chainId:1337},wallet:{totalAccounts:5}});await rpc.listen(0);
 provider=new ethers.JsonRpcProvider('http://127.0.0.1:'+rpc.address().port,undefined,{cacheTimeout:-1,pollingInterval:30});const accounts=Object.values(rpc.provider.getInitialAccounts());[owner,user,other]=accounts.map(a=>new ethers.Wallet(a.secretKey,provider));
 const artifact=require('./fixtures/RewardVault.json');vault=await new ethers.ContractFactory(artifact.abi,artifact.bytecode,owner).deploy(owner.address,owner.address);await vault.waitForDeployment();await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('10')})).wait();
 const compiled=require('./fixtures/PaymentToken.json');
 token=await new ethers.ContractFactory(compiled.abi,compiled.bytecode,user).deploy();await token.waitForDeployment();
 temp=fs.mkdtempSync(path.join(os.tmpdir(),'prismvia-backend-'));options={paymentMode:'legacy',dbPath:path.join(temp,'draw.sqlite'),provider,signer:owner,chainId:1337,token:await token.getAddress(),vault:await vault.getAddress(),recipient:other.address,origin:'http://localhost',confirmations:1};service=new DrawService(options);await service.initialize();
});
after(async()=>{if(api)await new Promise(r=>api.close(r));service?.close();provider?.destroy();await rpc?.close();fs.rmSync(temp,{recursive:true,force:true});});
async function payment(count,recipient=other.address){return(await(await token.transfer(recipient,ethers.parseEther(String(count*100000)))).wait()).hash;}
test('wallet signature challenge is single use and sessions bind account',async()=>{const a=service.challenge(user.address);assert.throws(()=>service.login(a.nonce,'0x'));assert.throws(()=>service.login(a.nonce,ethers.Signature.from({r:ethers.ZeroHash,s:ethers.ZeroHash,v:27}).serialized));const sig=await user.signMessage(a.message),login=service.login(a.nonce,sig);assert.equal(service.account(login.token),user.address);assert.throws(()=>service.login(a.nonce,sig));assert.throws(()=>service.account('bad'));});
test('paid five-pack reserves exact liabilities, hides metadata, reveals and pays real native funds',async()=>{const order=await service.create(user.address,5);const hash=await payment(5);const done=await service.submit(user.address,order.id,hash);assert.equal(done.status,'ready');assert.equal(done.cards.length,5);assert.ok(done.cards.every(c=>Object.keys(c).sort().join(',')==='hidden,id'));assert.throws(()=>service.get(other.address,order.id));
 let sum=0n,gold=0;for(const stub of done.cards){const c=service.reveal(user.address,order.id,stub.id);sum+=BigInt(c.amount);gold+=Number(c.tier===4);const r=await vault.rewards(c.id);assert.equal(r.amount,BigInt(c.amount));assert.equal(r.beneficiary,user.address);}assert.ok(gold<=1);assert.equal(await vault.totalReserved(),sum);
 const c=service.reveal(user.address,order.id,done.cards[0].id);await(await vault.connect(user).claim(c.id)).wait();assert.equal((await vault.rewards(c.id)).claimed,true);
 const repeated=await service.submit(user.address,order.id,hash);assert.deepEqual(repeated.cards,done.cards);
});
test('payment reuse, wrong recipient, wrong cost and unmined hashes cannot draw',async()=>{const o=await service.create(user.address,1);const old=service.list(user.address).find(x=>x.tx);await assert.rejects(service.submit(user.address,o.id,old.tx),/already used/);await assert.rejects(service.submit(user.address,o.id,await payment(1,owner.address)),/recipient/);await assert.rejects(service.submit(user.address,o.id,await payment(5)),/amount/);await assert.rejects(service.submit(user.address,o.id,ethers.ZeroHash),/confirmed/);assert.equal(service.get(user.address,o.id).status,'awaiting');});
test('simultaneous duplicate submit settles once',async()=>{const o=await service.create(user.address,1),hash=await payment(1);const [a,b]=await Promise.all([service.submit(user.address,o.id,hash),service.submit(user.address,o.id,hash)]);assert.deepEqual(a.cards,b.cards);assert.equal(a.cards.length,1);});
test('persist-before-broadcast survives interruption and restart without resampling',async()=>{const o=await service.create(user.address,5),hash=await payment(5);const original=provider.waitForTransaction.bind(provider);provider.waitForTransaction=async()=>{throw Error('simulated crash after broadcast');};await assert.rejects(service.submit(user.address,o.id,hash));provider.waitForTransaction=original;
 const before=service.db.prepare('SELECT cards,raw FROM orders WHERE id=?').get(o.id);assert.ok(before.raw);assert.equal((await service.config()).enabled,false);assert.throws(()=>new DrawService(options),/already in use/);service.close();service=new DrawService(options);await service.initialize();await service.recover();const after=service.db.prepare('SELECT cards FROM orders WHERE id=?').get(o.id);assert.equal(after.cards,before.cards);assert.equal(service.get(user.address,o.id).status,'ready');});
test('gold capped at one even with adversarial random sequence',()=>{assert.deepEqual(tiers(5,n=>n-1),[4,3,3,3,3]);for(let i=0;i<10000;i++)assert.ok(tiers(5).filter(t=>t===4).length<=1);});

test('paid draw and preview agree at every revised probability boundary',async()=>{
 const {rollTiers,WEIGHTS}=await import('../src/economy.js');const sampleTiers=(count,rng)=>rollTiers(count,n=>Math.floor(rng()*n));
 assert.deepEqual((await service.config()).weights,WEIGHTS);
 const boundaries=[0,739999,740000,919999,920000,979999,980000,994999,995000,999999];
 const expected=[0,0,1,1,2,2,3,3,4,4];
 boundaries.forEach((pick,i)=>{assert.equal(tiers(1,()=>pick)[0],expected[i]);assert.equal(sampleTiers(1,()=>pick/1000000)[0],expected[i]);});
});
test('launch gate blocks new payment creation but preserves original order reads',async()=>{service.allowNewOrders=false;assert.equal((await service.config()).reason,'launchDisabled');await assert.rejects(service.create(user.address,1),/unavailable/);assert.ok(service.list(user.address).length>0);service.allowNewOrders=true;});
test('concurrent order creation reuses one unpaid order',async()=>{const [a,b]=await Promise.all([service.create(user.address,1),service.create(user.address,5)]);assert.equal(a.id,b.id);await service.submit(user.address,a.id,await payment(a.count));});
test('order cursor is wallet scoped and pages older orders without duplication',()=>{const first=service.list(user.address),older=service.list(user.address,first[0].id);assert.ok(older.length<first.length);assert.ok(!older.some(o=>o.id===first[0].id));assert.throws(()=>service.list(other.address,first[0].id),/not found/);});
test('HTTP API signs in, verifies token debit, reserves, reveals, and denies unauthenticated requests',async()=>{
 api=await apiServer(service,{origin:'http://localhost',port:0});const base='http://127.0.0.1:'+api.address().port;
 assert.equal((await fetch(base+'/api/orders')).status,401);assert.equal((await fetch(base+'/api/config',{headers:{Origin:'https://evil.example'}})).status,403);
 let bearer;const call=async(p,b)=>{const r=await fetch(base+p,{method:b===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},...(b===undefined?{}:{body:JSON.stringify(b)})});assert.equal(r.status,200);return r.json();};
 const challenge=await call('/api/challenge',{address:user.address});bearer=(await call('/api/login',{nonce:challenge.nonce,signature:await user.signMessage(challenge.message)})).token;
 const order=await call('/api/orders',{count:1}),before=await token.balanceOf(user.address),hash=await payment(1);assert.equal(before-await token.balanceOf(user.address),ethers.parseEther('100000'));
 const pack=await call('/api/orders/'+order.id+'/submit',{tx:hash});assert.equal(pack.status,'ready');const card=await call('/api/orders/'+order.id+'/reveal',{cardId:pack.cards[0].id});assert.equal((await vault.rewards(card.id)).amount,BigInt(card.amount));
 await new Promise(r=>api.close(r));api=null;
});
test('unclaimed-only fusion requires beneficiary forfeiture, rejects claimed/mixed cards and persists one result',async()=>{
 const o=await service.create(user.address,5);await service.submit(user.address,o.id,await payment(5));
 const row=service.db.prepare('SELECT cards FROM orders WHERE id=?').get(o.id),cards=JSON.parse(row.cards).map(c=>({...c,tier:0,revealed:true}));
 service.db.prepare('UPDATE orders SET cards=? WHERE id=?').run(JSON.stringify(cards),o.id);const ids=cards.map(c=>c.id);
 await assert.rejects(service.fusion.prepare(other.address,ids,'1'.repeat(32)),/unavailable/);
 const mixed=cards.map((c,i)=>({...c,tier:i===0?1:0}));service.db.prepare('UPDATE orders SET cards=? WHERE id=?').run(JSON.stringify(mixed),o.id);
 await assert.rejects(service.fusion.prepare(user.address,ids,'1'.repeat(32)),/same grade/);
 service.db.prepare('DELETE FROM fusion_materials WHERE address=?').run(user.address);service.db.prepare('UPDATE orders SET cards=? WHERE id=?').run(JSON.stringify(cards),o.id);
 const quote=await service.fusion.prepare(user.address,ids,'2'.repeat(32));assert.deepEqual(quote.drawIds,ids);
 await assert.rejects(service.fusion.fuse(user.address,ids,'2'.repeat(32)),/wallet/);
 await assert.rejects(vault.connect(other).forfeitForFusion(ids));
 const reserved=await vault.totalReserved(),balance=await provider.getBalance(await vault.getAddress());
 const tx=await vault.connect(user).forfeitForFusion(ids);await tx.wait();
 assert.equal(await vault.totalReserved(),reserved-cards.reduce((n,c)=>n+BigInt(c.amount),0n));
 await assert.rejects(vault.connect(user).claim(ids[0]));await assert.rejects(vault.connect(user).forfeitForFusion(ids));
 service.fusion.rng=()=>1;const [a,b]=await Promise.all([service.fusion.fuse(user.address,ids,'2'.repeat(32),tx.hash),service.fusion.fuse(user.address,ids,'2'.repeat(32),tx.hash)]);
 assert.deepEqual(a,b);assert.equal(a.success,true);assert.equal(a.card.tier,1);assert.equal(a.card.amount,'0');assert.equal(await provider.getBalance(await vault.getAddress()),balance);
 await assert.rejects(service.fusion.fuse(user.address,ids,'3'.repeat(32),tx.hash),/unavailable/);
 const synthetic=Array.from({length:5},(_,i)=>'fusion:fixture-'+i);for(const id of synthetic)service.db.prepare('INSERT INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(id,user.address,1,4,'fusion');
 service.fusion.rng=()=>0;const failed=await service.fusion.fuse(user.address,synthetic,'4'.repeat(32));assert.equal(failed.success,false);assert.equal(failed.card,null);assert.deepEqual(await service.fusion.fuse(user.address,synthetic,'4'.repeat(32)),failed);
 const inventory=await service.fusion.inventory(user.address);assert.ok(inventory.cards.some(c=>c.id===a.card.id));assert.ok(synthetic.every(id=>inventory.spent.includes(id)));
 const gold=Array.from({length:5},(_,i)=>'fusion:gold-'+i);for(const id of gold)service.db.prepare('INSERT INTO fusion_materials(id,address,tier,artIndex,origin) VALUES(?,?,?,?,?)').run(id,user.address,4,11,'fusion');await assert.rejects(service.fusion.fuse(user.address,gold,'6'.repeat(32)),/below Legendary/);
 const claimOrder=await service.create(user.address,5);await service.submit(user.address,claimOrder.id,await payment(5));const claimCards=JSON.parse(service.db.prepare('SELECT cards FROM orders WHERE id=?').get(claimOrder.id).cards).map(c=>({...c,tier:0,revealed:true}));service.db.prepare('UPDATE orders SET cards=? WHERE id=?').run(JSON.stringify(claimCards),claimOrder.id);
 await service.fusion.inventory(user.address);await(await vault.connect(user).claim(claimCards[0].id)).wait();
 await assert.rejects(service.fusion.prepare(user.address,claimCards.map(c=>c.id),'7'.repeat(32)),/unclaimed/);
 service.fusion.rng=require('node:crypto').randomInt;service.close();service=new DrawService(options);await service.initialize();const restored=await service.fusion.inventory(user.address);assert.equal(restored.history.length,2);assert.ok(ids.every(id=>restored.spent.includes(id)));
});
test('batch native rewards pay once and a bad member rolls back the entire batch',async()=>{
 const o=await service.create(user.address,5);await service.submit(user.address,o.id,await payment(5));const ids=service.get(user.address,o.id).cards.map(c=>c.id),before=await vault.totalReserved();
 await assert.rejects(vault.connect(other).claimMany(ids));await assert.rejects(vault.connect(user).claimMany([ids[0],ids[0]]));assert.equal((await vault.rewards(ids[0])).claimed,false);assert.equal(await vault.totalReserved(),before);
 await(await vault.connect(user).claimMany(ids)).wait();for(const id of ids)assert.equal((await vault.rewards(id)).claimed,true);await assert.rejects(vault.connect(user).claimMany(ids));await assert.rejects(vault.connect(user).forfeitForFusion([ids[0]]));
});

test('funding issues fractional credits from historical holdings once, and coupon draws debit once without tokens',async()=>{
 const {SCALE}=require('../backend/coupons.cjs');service.paymentMode='coupon';service.rewardPolicyApproved=false;
 assert.equal((await service.config()).reason,'rewardPolicyPending');await assert.rejects(service.create(user.address,1),/Token payments retired/);
 const held=await token.balanceOf(user.address),supply=await token.totalSupply(),otherHeld=await token.balanceOf(other.address);
 await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('0.5')})).wait();
 const first=await service.coupons.balance(user.address),expected=10n*SCALE+170n*SCALE*held/supply;assert.equal(BigInt(first.balance),expected);
 assert.equal((await service.coupons.balance(user.address)).balance,first.balance);
 await(await token.transfer(other.address,ethers.parseEther('1000'))).wait();
 assert.equal((await service.coupons.balance(user.address)).balance,first.balance);
 const otherCredits=await service.coupons.balance(other.address);assert.equal(BigInt(otherCredits.balance),10n*SCALE+170n*SCALE*otherHeld/supply);
 await assert.rejects(service.coupons.draw(user.address,1,'7'.repeat(32)),/not open/);service.rewardPolicyApproved=true;
 const tokenBefore=await token.balanceOf(user.address),free=await vault.availableBalance();
 const [a,b]=await Promise.all([service.coupons.draw(user.address,5,'8'.repeat(32)),service.coupons.draw(user.address,5,'8'.repeat(32))]);assert.deepEqual(a,b);assert.equal(a.kind,'coupon');assert.equal(a.tx,null);
 assert.equal(await token.balanceOf(user.address),tokenBefore);assert.equal(BigInt(service.coupons.account(user.address).balance),expected-5n*SCALE);
 const cards=JSON.parse(service.db.prepare('SELECT cards FROM orders WHERE id=?').get(a.id).cards),payouts=require('../backend/support/reward-policy.cjs').allocate(free,cards.map(c=>c.tier));
 cards.forEach((c,i)=>{assert.equal(c.amount,payouts[i].amount.toString());assert.equal(c.basis,payouts[i].basis.toString());});
 assert.ok(cards.reduce((n,c)=>n+BigInt(c.amount),0n)<=free);assert.ok(cards.filter(c=>c.tier===4).length<=1);
 const before=service.coupons.account(user.address).balance;const original=provider.waitForTransaction.bind(provider);provider.waitForTransaction=async()=>{throw Error('coupon reservation interruption');};
 await assert.rejects(service.coupons.draw(user.address,1,'9'.repeat(32)));provider.waitForTransaction=original;
 assert.equal(BigInt(service.coupons.account(user.address).balance),BigInt(before)-SCALE);
 await service.coupons.draw(user.address,1,'9'.repeat(32));assert.equal(BigInt(service.coupons.account(user.address).balance),BigInt(before)-SCALE);
});

test('10000-token boundary gates historical allocation and new draws without blocking recovery',async()=>{
 service.paymentMode='coupon';service.rewardPolicyApproved=true;const minimum=ethers.parseEther('10000'),participant=new ethers.Wallet(Object.values(rpc.provider.getInitialAccounts())[3].secretKey,provider);
 await(await token.transfer(participant.address,minimum-1n)).wait();await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('0.05')})).wait();
 const low=await service.coupons.balance(participant.address);assert.equal(low.holdingEligible,false);assert.equal(low.balance,'0');assert.equal(low.minimumHoldingRaw,minimum.toString());
 await(await token.transfer(participant.address,1n)).wait();await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('0.05')})).wait();
 const exact=await service.coupons.balance(participant.address);assert.equal(exact.holdingEligible,true);assert.equal(BigInt(exact.balance),10n**18n+16n*10n**18n*minimum/await token.totalSupply());
 service.db.prepare('UPDATE coupon_accounts SET balance=? WHERE address=?').run('1000000000000000000',participant.address);
 await(await token.connect(participant).transfer(user.address,1n)).wait();
 await assert.rejects(service.coupons.draw(participant.address,1,'a'.repeat(32)),/holdingRequired/);assert.equal(service.coupons.account(participant.address).balance,'1000000000000000000');
 await(await token.transfer(participant.address,1n)).wait();const order=await service.coupons.draw(participant.address,1,'a'.repeat(32));assert.equal(order.status,'ready');
 await(await token.connect(participant).transfer(user.address,1n)).wait();assert.equal((await service.coupons.draw(participant.address,1,'a'.repeat(32))).id,order.id);
 const card=service.reveal(participant.address,order.id,order.cards[0].id);await(await vault.connect(participant).claim(card.id)).wait();assert.equal((await vault.rewards(card.id)).claimed,true);
});

test('coupon ledger survives restart and authenticated HTTP retries do not debit twice',async()=>{
 await service.coupons.balance(user.address);const before=service.coupons.account(user.address);service.close();service=new DrawService(options);await service.initialize();service.paymentMode='coupon';
 assert.deepEqual(service.coupons.account(user.address),before);
 api=await apiServer(service,{origin:'http://localhost',port:0});const base='http://127.0.0.1:'+api.address().port;
 assert.equal((await fetch(base+'/api/coupons')).status,401);
 const challenge=service.challenge(user.address),session=service.login(challenge.nonce,await user.signMessage(challenge.message));
 const headers={'Content-Type':'application/json',Authorization:'Bearer '+session.token};
 const balance=await fetch(base+'/api/coupons',{headers});assert.equal(balance.status,200);assert.equal((await balance.json()).balance,before.balance);
 const retry=await fetch(base+'/api/coupon-draw',{method:'POST',headers,body:JSON.stringify({count:5,requestId:'8'.repeat(32)})});assert.equal(retry.status,200);assert.equal((await retry.json()).status,'ready');
 assert.deepEqual(service.coupons.account(user.address),before);
 await new Promise(r=>api.close(r));api=null;
});

test('initial credit scan starts at token deployment and minimum issuer reserve blocks new draws',async()=>{
 const shadow=new DrawService({...options,dbPath:path.join(temp,'scan.sqlite')});try{await shadow.initialize();await shadow.coupons.prepare();const deployed=(await provider.getTransactionReceipt(token.deploymentTransaction().hash)).blockNumber;assert.equal(shadow.coupons.scanStatus().scannedThrough,deployed-1);await shadow.coupons.sync();assert.equal(shadow.coupons.scanStatus().scanPending,false);shadow.minIssuerGasWei=ethers.MaxUint256;assert.equal((await shadow.config()).reason,'issuerGasLow');}finally{shadow.close();}
});

test('changing the sign-in origin retains orders and credits but invalidates old logins',async()=>{
 const before=service.list(user.address),credit=service.coupons.account(user.address),challenge=service.challenge(user.address),session=service.login(challenge.nonce,await user.signMessage(challenge.message));service.close();options={...options,origin:'https://moonbop.example'};service=new DrawService(options);await service.initialize();assert.deepEqual(service.list(user.address),before);assert.deepEqual(service.coupons.account(user.address),credit);assert.throws(()=>service.account(session.token),/again/);assert.ok(service.challenge(user.address).message.includes('https://moonbop.example'));
});

test('prelaunch checks validate the issuer and vault before the token exists without accepting draws',async()=>{
 const app=await require('../backend/start.cjs').start({PORT:'0',DRAW_ORIGIN:'https://moonbop.example',DRAW_RPC_URL:'http://127.0.0.1:'+rpc.address().port,DRAW_CHAIN_ID:'1337',DRAW_TOKEN_ADDRESS:other.address,DRAW_VAULT_ADDRESS:await vault.getAddress(),DRAW_PAYMENT_RECIPIENT:other.address,DRAW_ISSUER_KEY:owner.privateKey,DRAW_LIVE_ENABLED:'true',DRAW_REWARD_POLICY_APPROVED:'true',DRAW_CONFIRMATIONS:'1',DRAW_START_BLOCK:'0'});const base='http://127.0.0.1:'+app.server.address().port;
 try{let health;for(let i=0;i<40;i++){health=await(await fetch(base+'/healthz')).json();if(health.reason==='tokenPending')break;await new Promise(r=>setTimeout(r,50));}assert.equal(health.reason,'tokenPending');assert.equal(health.readiness.issuerMatches,true);assert.equal(health.readiness.vaultVerified,true);assert.equal(health.settlement,false);assert.equal(health.paidLaunchRequested,true);const c=await(await fetch(base+'/api/config')).json();assert.equal(c.enabled,false);assert.equal(c.reason,'tokenPending');assert.equal(JSON.stringify(c).includes(owner.privateKey),false);}finally{await app.close();}
});

test('unconfigured API cannot accept payment',async()=>{api=await apiServer(null,{origin:'http://localhost',port:0});const base='http://127.0.0.1:'+api.address().port;assert.equal((await(await fetch(base+'/api/config')).json()).enabled,false);assert.equal((await fetch(base+'/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,503);});

test('mainnet preflight rejects wrong runtime and exposes pending issuer without activating draws',async()=>{
 const env={PORT:'0',DRAW_ORIGIN:'https://astrava.example',DRAW_RPC_URL:'http://127.0.0.1:'+rpc.address().port,DRAW_CHAIN_ID:'1337',DRAW_TOKEN_ADDRESS:other.address,DRAW_VAULT_ADDRESS:await vault.getAddress(),DRAW_PAYMENT_RECIPIENT:other.address,DRAW_ISSUER_KEY:user.privateKey,DRAW_LIVE_ENABLED:'false',DRAW_REWARD_POLICY_APPROVED:'false',DRAW_CONFIRMATIONS:'1',DRAW_START_BLOCK:'0'};
 const wait=async(app,reason)=>{const base='http://127.0.0.1:'+app.server.address().port;let h;for(let i=0;i<60;i++){h=await(await fetch(base+'/healthz')).json();if(h.reason===reason)return h;await new Promise(r=>setTimeout(r,50));}assert.fail('Expected '+reason+', got '+h?.reason);};
 const wrong=await require('../backend/start.cjs').start({...env,DRAW_VAULT_RUNTIME_HASH:ethers.ZeroHash});try{const h=await wait(wrong,'vaultCodeMismatch');assert.equal(h.ready,false);assert.equal(h.paidLaunchRequested,false);}finally{await wrong.close();}
 await(await vault.scheduleIssuerChange(user.address)).wait();
 const pending=await require('../backend/start.cjs').start(env);try{const h=await wait(pending,'issuerChangePending');assert.equal(h.readiness.issuerChangePending,true);assert.ok(h.readiness.issuerChangeAt>0);assert.equal(h.readiness.vaultVerified,true);assert.equal(h.readiness.tokenDeployed,false);assert.equal(h.ready,false);const c=await(await fetch('http://127.0.0.1:'+pending.server.address().port+'/api/config')).json();assert.equal(c.enabled,false);assert.equal(JSON.stringify(c).includes(user.privateKey),false);}finally{await pending.close();await(await vault.cancelIssuerChange()).wait();}
});


test('ranked allocation guarantees top ten, excludes contracts, locks snapshots and accumulates partial funding',async()=>{
 const {SCALE}=require('../backend/coupons.cjs');
 const participants=Array.from({length:12},()=>ethers.Wallet.createRandom().address);
 for(let i=0;i<participants.length;i++)await(await token.transfer(participants[i],ethers.parseEther(String(10000+i*1000)))).wait();
 await(await token.transfer(await vault.getAddress(),ethers.parseEther('50000'))).wait();
 await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('0.02')})).wait();await service.coupons.sync();
 const partial=service.db.prepare('SELECT * FROM coupon_funding ORDER BY block DESC LIMIT 1').get();assert.equal(partial.units,'0');
 await(await owner.sendTransaction({to:await vault.getAddress(),value:ethers.parseEther('0.03')})).wait();await service.coupons.sync();
 const event=service.db.prepare('SELECT * FROM coupon_funding ORDER BY block DESC LIMIT 1').get(),allocation=JSON.parse(event.allocation),snapshot=await service.coupons.holders.snapshot(event.snapshot);
 const ranked=snapshot.sort((a,b)=>a.balance===b.balance?a.address.localeCompare(b.address):a.balance>b.balance?-1:1);
 assert.equal(event.units,(20n*SCALE).toString());assert.ok(!allocation[(await vault.getAddress()).toLowerCase()]);
 for(const h of ranked.slice(0,10))assert.ok(BigInt(allocation[h.address.toLowerCase()])>=SCALE);
 assert.ok(ranked.slice(10).some(h=>BigInt(allocation[h.address.toLowerCase()])<SCALE));
 const allocated=Object.values(allocation).reduce((n,x)=>n+BigInt(x),0n);assert.ok(allocated<=20n*SCALE);assert.ok(20n*SCALE-allocated<BigInt(ranked.length));
 await(await token.transfer(participants[0],ethers.parseEther('500000'))).wait();await service.coupons.sync();assert.equal(service.db.prepare('SELECT allocation FROM coupon_funding WHERE id=?').get(event.id).allocation,event.allocation);
});
