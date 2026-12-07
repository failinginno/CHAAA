(function(root){'use strict';
 const rates=[50000,100000,150000,200000,350000];
 function allocate(available,tiers,selectedRates=rates){let remaining=BigInt(available);return tiers.map(tier=>{const basis=remaining,amount=basis*BigInt(selectedRates[tier])/1000000n;remaining-=amount;return{basis,amount};});}
 const policy={minimumHoldingTokens:10000,rates,allocate,calculation:'sequential-remaining',couponFundingWei:'50000000000000000',couponScale:'1000000000000000000'};
 if(typeof module!=='undefined'&&module.exports)module.exports=policy;else root.PrismRewardPolicy=policy;
})(typeof window!=='undefined'?window:globalThis);
