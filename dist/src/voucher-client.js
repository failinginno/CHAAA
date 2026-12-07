export const VOUCHER_TUPLE='(bytes32 rewardId,address beneficiary,uint256 amount,uint256 sequence,uint8 tier,uint16 artIndex)';
export const BUDGET_TUPLE='(uint256 totalIssued,uint256 count,bool finalBudget)';
export const VOUCHER_ABI=[`function claimVouchers(${VOUCHER_TUPLE}[] vs,bytes[] signatures,${BUDGET_TUPLE} b,bytes budgetSignature)`,`function forfeitVouchers(${VOUCHER_TUPLE}[] vs,bytes[] signatures,${BUDGET_TUPLE} b,bytes budgetSignature)`];
export async function submitVouchers({ids,action,api,signer,config,address,cards=[]}){
 if(!['claimVouchers','forfeitVouchers'].includes(action))throw Error('Unknown voucher action');
 let a;try{a=await api('rewards/authorization',{ids});}catch(error){const own=ids.map(id=>cards.find(c=>c.id===id&&c.revealed));if(own.some(c=>!c?.voucher||!c.signature||!c.authorizationBudget||!c.budgetSignature))throw error;const latest=own.reduce((x,c)=>BigInt(c.authorizationBudget.count)>BigInt(x.authorizationBudget.count)?c:x);a={domain:{name:'ASTRAVA Reward Vouchers',version:'1',chainId:config.chainId,verifyingContract:config.vault},vouchers:own.map(c=>c.voucher),signatures:own.map(c=>c.signature),budget:latest.authorizationBudget,budgetSignature:latest.budgetSignature};}
 if(a.domain.chainId!==config.chainId||a.domain.verifyingContract.toLowerCase()!==config.vault.toLowerCase()||a.vouchers.length!==ids.length||a.vouchers.some((v,i)=>v.rewardId!==ids[i]||v.beneficiary.toLowerCase()!==address.toLowerCase()))throw Error('奖励凭证与账户或金库不匹配');
 if(Number((await signer.provider.getNetwork()).chainId)!==config.chainId||(await signer.getAddress()).toLowerCase()!==address.toLowerCase())throw Error('钱包状态已改变');
 return new ethers.Contract(config.vault,VOUCHER_ABI,signer)[action](a.vouchers,a.signatures,a.budget,a.budgetSignature);
}
