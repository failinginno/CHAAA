import {test} from 'node:test';
import assert from 'node:assert/strict';
import {savedLanguage,translateText} from '../src/i18n.js';
test('English is default, Chinese is explicit and storage failures are tolerated',()=>{assert.equal(savedLanguage({getItem:()=>null}),'en');assert.equal(savedLanguage({getItem:()=>'zh'}),'zh');assert.equal(savedLanguage({getItem(){throw Error();}}),'en');});
test('financial rules preserve probabilities, percentages and addresses in both languages',()=>{const text='普通 → 优良 → 稀有 → 史诗 → 传说 5% / 10% / 15% / 20% / 35% 0x123';assert.equal(translateText(text),'Common → Uncommon → Rare → Epic → Legendary 5% / 10% / 15% / 20% / 35% 0x123');assert.equal(translateText(text,'zh'),text);assert.match(translateText('新代币 CA 待公布，暂不能分券抽卡'),/to be announced/);});
test('wallet, dynamic counts and character descriptions translate without mutating identifiers',()=>{assert.equal(translateText('已收集 12 张'),'12 cards collected');assert.equal(translateText('选择钱包，连接 4RELIC。'),'Choose a wallet to connect to 4RELIC.');assert.equal(translateText('诺莉 · 月球邮差'),'Nori · Lunar Post Carrier');assert.equal(translateText('assets/art/character-01.webp'),'assets/art/character-01.webp');});
