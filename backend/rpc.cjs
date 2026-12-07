'use strict';
const {ethers}=require('ethers');
function createProvider(env){const urls=[...new Set([env.DRAW_RPC_URL,...(env.DRAW_RPC_FALLBACK_URLS||'').split(',')].filter(Boolean).map(s=>s.trim()).filter(Boolean))];if(!urls.length)throw Error('RPC URL required');const providers=urls.map(url=>{const request=new ethers.FetchRequest(url);request.timeout=Number(env.DRAW_RPC_TIMEOUT_MS||10000);return new ethers.JsonRpcProvider(request,undefined,{cacheTimeout:-1,batchMaxCount:1});});if(providers.length===1)return providers[0];return new ethers.FallbackProvider(providers.map((provider,i)=>({provider,priority:i+1,weight:1,stallTimeout:1500})),undefined,{quorum:1,cacheTimeout:-1});}
module.exports={createProvider};
