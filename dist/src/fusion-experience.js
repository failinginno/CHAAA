import {CARD_POOL} from './cards-config.js';
import {runFusionParticles} from './fusion-particles.js';
const rarity=['common','rare','holo','ultra','secret'];
const colors=['#aebbc1','#42e49a','#4ccaff','#bd78ff','#ffd15a'];
export function playFusionExperience(cards,result){
 const dialog=document.querySelector('#fusionDialog'),reduced=matchMedia('(prefers-reduced-motion: reduce)').matches,duration=reduced?1800:3400;
 const output=result.card&&CARD_POOL[result.card.artIndex],tier=output?.tier??Math.min(4,cards[0].tier+1);
 dialog.style.setProperty('--fusion-color',colors[tier]);dialog.className='fusion-experience';dialog.dataset.motion=reduced?'gentle':'full';
 dialog.innerHTML=`<div class="fusion-orbit-stage">${cards.map(c=>`<div class="fusion-orbit-card rarity-${rarity[c.tier]}"><img src="${CARD_POOL[c.artIndex].character.image}" alt="${CARD_POOL[c.artIndex].name}"></div>`).join('')}<div class="fusion-core">✦</div></div><div class="fusion-caption"><p>4RELIC / STELLAR FUSION</p><h2>星序正在交汇</h2><span>五张同级素材 · 50% 升阶概率</span></div><div class="fusion-outcome" hidden>${output?`<div class="fusion-new-card rarity-${rarity[tier]}"><img src="${output.character.image}" alt="${output.name}"><strong>${output.name}</strong><small>${['普通','优良','稀有','史诗','传说'][cards[0].tier]} → ${output.rarityLabel}</small><span>${output.rarityLabel} · 合成收藏卡</span></div>`:'<div class="fusion-failed-mark">✧</div>'}<h2>${result.success?'合成成功 · 星序升阶':'本次合成未成功'}</h2><p>${result.success?'新的收藏卡已加入你的收藏。':'五张素材已消耗，星尘回归宇宙。'}</p><p class="fusion-rule">素材卡及其未领取奖励已消耗；合成卡不产生 BNB 奖励。</p><button id="finishFusionBtn">返回合成工坊</button></div>`;
 dialog.showModal();const stop=runFusionParticles(dialog,{success:result.success,reduced,duration});
 return new Promise(resolve=>{let ready=false,finished=false;const finish=()=>{if(!ready||finished)return;finished=true;stop();dialog.removeEventListener('cancel',cancel);dialog.removeEventListener('close',closed);dialog.close();resolve();};const cancel=e=>{e.preventDefault();finish();};const closed=()=>{if(!finished){stop();resolve();}};dialog.addEventListener('cancel',cancel);dialog.addEventListener('close',closed);dialog.querySelector('#finishFusionBtn').onclick=finish;
  setTimeout(()=>{ready=true;dialog.classList.add('fusion-complete',result.success?'fusion-success':'fusion-failure');dialog.querySelector('.fusion-caption').hidden=true;dialog.querySelector('.fusion-outcome').hidden=false;dialog.querySelector('#finishFusionBtn').focus();},duration);
 });
}
