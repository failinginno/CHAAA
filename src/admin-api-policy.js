// Same-origin in production; retain the two-port local operator console.
export function adminApiOrigin(config){
 const target=new URL(config.adminApiOrigin,location.origin),local=['127.0.0.1','localhost','[::1]'].includes(location.hostname);
 if(target.origin!==location.origin&&!(local&&target.origin==='http://127.0.0.1:4182'))throw Error('管理 API 必须与管理页面同源');
 if(!['https:','http:'].includes(target.protocol)||(!local&&target.protocol!=='https:'))throw Error('线上管理 API 必须使用 HTTPS');
 return target.origin;
}
