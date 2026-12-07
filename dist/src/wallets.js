// Same injected-wallet / EIP-6963 approach as the previous project.
export const WALLET_CATALOG=[
 {id:'metamask',name:'MetaMask',match:/metamask/i,flag:'isMetaMask',url:'https://metamask.io/download/',mark:'M',color:'#e98734'},
 {id:'okx',name:'OKX Wallet',match:/okx|okex/i,flag:'isOkxWallet',url:'https://www.okx.com/web3',mark:'OKX',color:'#171c25'},
 {id:'trust',name:'Trust Wallet',match:/trust/i,flag:'isTrust',url:'https://trustwallet.com/download',mark:'T',color:'#2770ee'},
 {id:'binance',name:'Binance Wallet',match:/binance|bnb wallet/i,flag:'isBinance',url:'https://www.binance.com/en/web3wallet',mark:'B',color:'#a98014'},
 {id:'tokenpocket',name:'TokenPocket',match:/tokenpocket/i,flag:'isTokenPocket',url:'https://www.tokenpocket.pro/',mark:'TP',color:'#2986ff'},
 {id:'rabby',name:'Rabby',match:/rabby/i,flag:'isRabby',url:'https://rabby.io/',mark:'R',color:'#8398f4'},
 {id:'coinbase',name:'Coinbase Wallet',match:/coinbase|base wallet/i,flag:'isCoinbaseWallet',url:'https://www.coinbase.com/wallet',mark:'C',color:'#1652f0'},
 {id:'bitget',name:'Bitget Wallet',match:/bitget|bitkeep/i,flag:'isBitKeep',url:'https://web3.bitget.com/',mark:'BG',color:'#237f88'}
];
export function createWalletRegistry(win,onChange=()=>{}){
 const found=new Map(),seen=new Set();let sequence=0;
 function add(provider,info={}){if(typeof provider?.request!=='function'||seen.has(provider))return;seen.add(provider);
  const byName=WALLET_CATALOG.find(w=>w.match.test(info.name||'')||w.match.test(info.rdns||''));
  const byFlag=[...WALLET_CATALOG].sort((a,b)=>(a.id==='metamask')-(b.id==='metamask')).find(w=>provider[w.flag]);
  const known=byName||byFlag,key='provider-'+(++sequence);found.set(key,{...(known||{}),key,provider,name:String(info.name||known?.name||'浏览器钱包').slice(0,80),mark:known?.mark||'W',color:known?.color||'#3a666d'});onChange();
 }
 function scan(){const list=win.ethereum?.providers?.length?win.ethereum.providers:[win.ethereum];list.forEach(p=>add(p));[[win.okxwallet,'OKX Wallet'],[win.trustwallet,'Trust Wallet'],[win.BinanceChain,'Binance Wallet'],[win.bitkeep?.ethereum,'Bitget Wallet'],[win.tokenpocket?.ethereum,'TokenPocket']].forEach(([p,name])=>add(p,{name}));}
 const announce=e=>{if(e.detail?.provider)add(e.detail.provider,e.detail.info||{});};win.addEventListener('eip6963:announceProvider',announce);scan();win.dispatchEvent(new win.Event('eip6963:requestProvider'));
 return{scan,list:()=>{const installed=[...found.values()];return[...installed,...WALLET_CATALOG.filter(w=>!installed.some(i=>i.id===w.id))];},get:key=>found.get(key),destroy:()=>win.removeEventListener('eip6963:announceProvider',announce)};
}
export const escapeHTML=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
