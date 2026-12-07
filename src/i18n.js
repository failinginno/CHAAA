import {EN} from './translations.js';
export const LANGUAGE_KEY='4relic-language';
export function savedLanguage(storage){try{return storage?.getItem(LANGUAGE_KEY)==='zh'?'zh':'en';}catch{return 'en';}}
const terms=Object.keys(EN).sort((a,b)=>b.length-a.length);
const escapeRE=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const pattern=new RegExp(terms.map(escapeRE).join('|'),'g');
export function translateText(text,lang='en'){
 if(lang==='zh')return text;
 let result=text.replace(pattern,key=>EN[key]);
 const replacements=[[/已收集\s*(\d+)\s*张/g,'$1 cards collected'],[/已领取\s*([\d.]+)/g,'Claimed $1'],[/已选择\s*(\d+)\s*\/\s*5\s*张素材/g,'$1 / 5 materials selected'],[/共\s*(\d+)\s*张卡片，合计/g,'$1 cards, total'],[/编号\s*/g,'ID '],[/\s*券/g,' credits'],[/\s*张素材/g,' materials'],[/\s*位原创角色/g,' original characters'],[/已拆\s*(\d+)\s*包 · 累计收录\s*(\d+)\s*张/g,'$1 packs opened · $2 cards collected'],[/图鉴进度/g,'Archive progress'],[/验包感应：封口透出【/g,'Pack aura: '],[/】· 拖动顶部撕开/g,' · Drag the seal to open'],[/查看/g,'View '],[/插画/g,' artwork'],[/首页/g,'Home'],[/新窗口打开/g,'opens in a new tab']];
 for(const [regex,value] of replacements)result=result.replace(regex,value);
 return result;
}
export function startI18n(doc=document,storage=globalThis.localStorage){
 let lang=savedLanguage(storage);const records=new WeakMap();
 const attrs=['aria-label','title','placeholder','alt','content'];
 function localize(node,key,read,write){let map=records.get(node);if(!map){map=new Map();records.set(node,map);}const current=read();let entry=map.get(key);if(!entry||current!==entry.last)entry={source:current,last:current};const next=translateText(entry.source,lang);entry.last=next;map.set(key,entry);if(current!==next)write(next);}
 function apply(root){if(root.nodeType===3){if(root.parentElement?.closest('script,style,code,pre,[data-no-translate]'))return;localize(root,'text',()=>root.nodeValue,v=>root.nodeValue=v);return;}if(root.nodeType!==1&&root.nodeType!==9)return;if(root.nodeType===1){if(root.matches('script,style,code,pre,[data-no-translate]'))return;for(const name of attrs)if(root.hasAttribute(name)&&!(name==='content'&&!root.matches('meta[name="description"],meta[property^="og:"]')))localize(root,name,()=>root.getAttribute(name),v=>root.setAttribute(name,v));}for(const child of root.childNodes)apply(child);}
 const observer=new MutationObserver(changes=>{for(const m of changes){if(m.type==='childList')for(const n of m.addedNodes)apply(n);else if(m.type==='characterData')apply(m.target);else if(m.type==='attributes')apply(m.target);}});
 function refresh(){doc.documentElement.lang=lang==='en'?'en':'zh-CN';apply(doc.documentElement);const button=doc.getElementById('languageToggle');if(button){button.textContent=lang==='en'?'中文':'EN';button.setAttribute('aria-label',lang==='en'?'Switch to Chinese':'切换为英文');}doc.dispatchEvent(new CustomEvent('4relic:language',{detail:{language:lang}}));}
 const button=doc.getElementById('languageToggle');button?.addEventListener('click',()=>{lang=lang==='en'?'zh':'en';try{storage?.setItem(LANGUAGE_KEY,lang);}catch{}refresh();});
 refresh();observer.observe(doc.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attrs});
 return{get language(){return lang;},setLanguage(value){if(!['en','zh'].includes(value))return;lang=value;try{storage?.setItem(LANGUAGE_KEY,lang);}catch{}refresh();},destroy(){observer.disconnect();}};
}
if(typeof document!=='undefined')startI18n();
