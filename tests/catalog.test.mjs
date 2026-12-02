import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {CARD_POOL} from '../src/cards-config.js';
import {ART_BY_TIER} from '../src/economy.js';
const require=createRequire(import.meta.url);
test('36 distinct character assets and three chapters resolve to real project files',()=>{
 assert.equal(CARD_POOL.length,36);assert.equal(new Set(CARD_POOL.map(c=>c.id)).size,36);
 assert.equal(new Set(CARD_POOL.map(c=>c.character.image)).size,36);
 for(const chapter of ['harbor','orbit','dawn'])assert.equal(CARD_POOL.filter(c=>c.collection===chapter).length,12);
 for(const c of CARD_POOL){assert.ok(c.story.length>15);assert.ok(fs.statSync(new URL('../'+c.character.image,import.meta.url)).size>1000);}
});
test('front and backend agree on every expanded art index and grade',()=>{
 const expected=Array.from({length:5},(_,tier)=>CARD_POOL.flatMap((c,i)=>c.tier===tier?[i]:[]));
 assert.deepEqual(ART_BY_TIER,expected);assert.deepEqual(require('../backend/support/art-catalog.cjs').artByTier,expected);
 assert.deepEqual(expected.map(g=>g.length),[12,9,6,6,3]);
});
test('previously issued card indices keep the same identities and grades',()=>{
 assert.deepEqual(CARD_POOL.slice(0,12).map(c=>c.id),['nori','milo','fern','otto','peppa','cosmo','lumi','pip','nova','rio','sol','eon']);
 assert.deepEqual(CARD_POOL.slice(0,12).map(c=>c.tier),[0,0,0,0,1,1,1,2,2,3,3,4]);
});
