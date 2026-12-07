// Same injected-wallet / EIP-6963 approach as the previous project.
export const WALLET_CATALOG=[
 {id:'metamask',name:'MetaMask',match:/metamask/i,flag:'isMetaMask',url:'https://metamask.io/download/',bnb:true,color:'#fff3e8',mark:'fox'},
 {id:'okx',name:'OKX Wallet',match:/okx|okex/i,flag:'isOkxWallet',url:'https://www.okx.com/web3',bnb:true,color:'#111',mark:'okx'},
 {id:'trust',name:'Trust Wallet',match:/trust/i,flag:'isTrust',url:'https://trustwallet.com/download',bnb:true,color:'#fff',mark:'shield'},
 {id:'binance',name:'Binance Wallet',match:/binance|bnb wallet/i,flag:'isBinance',url:'https://www.binance.com/en/web3wallet',bnb:true,color:'#101213',mark:'binance'},
 {id:'tokenpocket',name:'TokenPocket',match:/tokenpocket/i,flag:'isTokenPocket',url:'https://www.tokenpocket.pro/',bnb:true,color:'#2986ff',mark:'TP'},
 {id:'rabby',name:'Rabby',match:/rabby/i,flag:'isRabby',url:'https://rabby.io/',bnb:true,color:'#edf0ff',mark:'rabbit'},
 {id:'coinbase',name:'Coinbase Wallet',match:/coinbase|base wallet/i,flag:'isCoinbaseWallet',url:'https://www.coinbase.com/wallet',bnb:true,color:'#1652f0',mark:'coinbase'},
 {id:'bitget',name:'Bitget Wallet',match:/bitget|bitkeep/i,flag:'isBitKeep',url:'https://web3.bitget.com/',bnb:true,color:'#111',mark:'bitget'},
 {id:'phantom',name:'Phantom',match:/phantom/i,flag:'isPhantom',url:'https://phantom.com/download',bnb:false,color:'#ab9ff2',mark:'ghost'}
];
export function createWalletRegistry(win,onChange=()=>{}){
 const found=new Map(),seen=new Set();let sequence=0;
 function add(provider,info={}){if(typeof provider?.request!=='function'||seen.has(provider))return;seen.add(provider);
  const byName=WALLET_CATALOG.find(w=>w.match.test(info.name||'')||w.match.test(info.rdns||''));
  const byFlag=[...WALLET_CATALOG].sort((a,b)=>(a.id==='metamask')-(b.id==='metamask')).find(w=>provider[w.flag]);
  const known=byName||byFlag,key='provider-'+(++sequence);found.set(key,{...(known||{}),key,provider,name:String(known?.name||info.name||'浏览器钱包').slice(0,80),icon:info.icon,bnb:known?.bnb??false,mark:known?.mark||'W',color:known?.color||'#3a666d'});onChange();
 }
 function scan(){const list=win.ethereum?.providers?.length?win.ethereum.providers:[win.ethereum];list.forEach(p=>add(p));[[win.phantom?.ethereum,'Phantom'],[win.okxwallet,'OKX Wallet'],[win.trustwallet,'Trust Wallet'],[win.BinanceChain,'Binance Wallet'],[win.bitkeep?.ethereum,'Bitget Wallet'],[win.tokenpocket?.ethereum,'TokenPocket']].forEach(([p,name])=>add(p,{name}));}
 const announce=e=>{if(e.detail?.provider)add(e.detail.provider,e.detail.info||{});};win.addEventListener('eip6963:announceProvider',announce);scan();win.dispatchEvent(new win.Event('eip6963:requestProvider'));
 return{scan,list:()=>{const brands=new Map();for(const w of found.values()){const id=w.id||w.key;const prior=brands.get(id);if(!prior||w.icon)brands.set(id,w);}const installed=[...brands.values()];return[...installed,...WALLET_CATALOG.filter(w=>!installed.some(i=>i.id===w.id))];},get:key=>found.get(key),destroy:()=>win.removeEventListener('eip6963:announceProvider',announce)};
}
export const escapeHTML=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
