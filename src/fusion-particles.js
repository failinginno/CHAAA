/* Presentation only. The fusion outcome has already been durably settled. */
export function runFusionParticles(layer,{success,reduced=false,duration=4600}={}){
 const canvas=document.createElement('canvas');canvas.className='forge-canvas';layer.prepend(canvas);
 const ctx=canvas.getContext('2d'),cards=[...layer.querySelectorAll('.fusion-orbit-card')],start=performance.now();
 if(!ctx)return()=>canvas.remove();
 let raf,stopped=false,w=0,h=0,dpr=1;
 const resize=()=>{w=innerWidth;h=innerHeight;dpr=Math.min(devicePixelRatio,1.5);canvas.width=w*dpr;canvas.height=h*dpr;};resize();addEventListener('resize',resize);
 const stars=Array.from({length:110},(_,i)=>({x:Math.random(),y:Math.random(),r:.3+Math.random()*1.3,p:Math.random()*6.28}));
 const motes=Array.from({length:reduced?0:140},(_,i)=>({a:Math.random()*Math.PI*2,r:80+Math.random()*300,v:.4+Math.random(),p:Math.random()*6.28}));
 const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n)),ease=n=>n*n*(3-2*n);
 function ring(x,y,r,angle,alpha,dash){ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.globalAlpha=alpha;ctx.strokeStyle='#f6d598';ctx.lineWidth=.75;ctx.setLineDash(dash);ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.stroke();ctx.restore();}
 function frame(now){if(stopped)return;const t=(now-start)/1000,u=clamp((now-start)/duration),after=Math.max(0,(now-start-duration)/1000),cx=w/2,cy=h*.46,R=Math.min(w*.32,h*.27,220),collapse=ease(clamp((u-.56)/.32));
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  for(const s of stars){ctx.globalAlpha=.18+.38*(.5+.5*Math.sin(t*.6+s.p));ctx.fillStyle='#eadbc1';ctx.beginPath();ctx.arc(s.x*w,s.y*h,s.r,0,6.29);ctx.fill();}
  ctx.globalAlpha=1;
  const aura=ctx.createRadialGradient(cx,cy,5,cx,cy,R*2.1);aura.addColorStop(0,success&&after?'#d5a74740':'#a97be52b');aura.addColorStop(.5,'#b37fbc0c');aura.addColorStop(1,'#00000000');ctx.fillStyle=aura;ctx.fillRect(0,0,w,h);
  const alpha=after?Math.max(.1,.65-after*.15):.3+u*.55;
  ring(cx,cy,R*.78,t*.16,alpha,[2,8]);ring(cx,cy,R*.92,-t*.12,alpha,[]);ring(cx,cy,R*1.08,t*.08,alpha*.7,[24,7,2,7]);
  if(!reduced){ctx.save();ctx.translate(cx,cy);ctx.rotate(t*.1);ctx.strokeStyle='#e8c47d';ctx.globalAlpha=alpha*.45;ctx.lineWidth=.7;
   for(let i=0;i<5;i++){const a=i*6.283/5-Math.PI/2,b=(i+2)*6.283/5-Math.PI/2;ctx.beginPath();ctx.moveTo(Math.cos(a)*R*.78,Math.sin(a)*R*.78);ctx.lineTo(Math.cos(b)*R*.78,Math.sin(b)*R*.78);ctx.stroke();}ctx.restore();}
  cards.forEach((el,i)=>{const a=i*6.283/5-Math.PI/2+(reduced?0:t*(.22+u*u*1.8)),rad=R*(1-collapse),x=Math.cos(a)*rad,y=Math.sin(a)*rad;
   el.style.transform=`translate3d(${x}px,${y}px,0) rotate(${Math.sin(a)*9}deg) scale(${1-collapse*.92})`;el.style.opacity=String(1-collapse);
   if(u>.2&&u<.89&&!reduced){const beam=ctx.createLinearGradient(cx+x,cy+y,cx,cy);beam.addColorStop(0,'#d0aee800');beam.addColorStop(1,'#ffe4aacc');ctx.strokeStyle=beam;ctx.globalAlpha=clamp((u-.2)*2);ctx.lineWidth=1+collapse*3;ctx.beginPath();ctx.moveTo(cx+x,cy+y);ctx.quadraticCurveTo(cx-y*.4,cy+x*.4,cx,cy);ctx.stroke();}
  });
  for(const p of motes){let a=p.a+t*p.v*.25,rad=p.r*(1-collapse*.94),x,y,opacity=.2+u*.5;
   if(after){const speed=success?1:.5;rad=(35+after*(110+p.v*150))*speed;a=p.a;x=cx+Math.cos(a)*rad;y=cy+Math.sin(a)*rad+(!success?after*after*80:0);opacity=Math.max(0,1-after/2.8);}
   else{x=cx+Math.cos(a)*rad;y=cy+Math.sin(a)*rad;}
   ctx.globalAlpha=opacity;ctx.fillStyle=success&&after?'#ffe6a5':'#d5b5f8';if(after&&!success){ctx.save();ctx.translate(x,y);ctx.rotate(a+t*p.v);ctx.beginPath();ctx.moveTo(0,-5);ctx.lineTo(2,0);ctx.lineTo(0,3);ctx.lineTo(-2,0);ctx.closePath();ctx.fill();ctx.restore();}else{ctx.beginPath();ctx.arc(x,y,after?1.5:1,0,6.29);ctx.fill();}
  }
  if(after&&after<1.8&&!reduced){for(let i=0;i<3;i++)ring(cx,cy,(after*300+i*30),0,clamp(1-after/1.8)*(.4-i*.1),[]);}
  ctx.globalAlpha=1;layer.style.setProperty('--forge-energy',String(u));layer.classList.toggle('forge-collapse',u>.56&&u<1);
  if(after<4)raf=requestAnimationFrame(frame);
 }
 raf=requestAnimationFrame(frame);
 return()=>{stopped=true;cancelAnimationFrame(raf);removeEventListener('resize',resize);canvas.remove();};
};
