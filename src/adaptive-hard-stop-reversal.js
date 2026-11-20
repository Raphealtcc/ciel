const finitePositive=v=>Number.isFinite(Number(v))&&Number(v)>0;
export function evaluateHardStopReversal({side,entryPrice,currentPrice,stopPrice,targetPrice=0,state={},now=Date.now(),sampleIntervalMs=45000,sampleLimit=16}={}){
 const d=String(side||"LONG").toUpperCase()==="SHORT"?-1:1,e=Number(entryPrice),p=Number(currentPrice),s=Number(stopPrice);
 if(!finitePositive(e)||!finitePositive(p)||!finitePositive(s))return{reverseConfirmed:false,state};
 const h=Array.isArray(state.history)?state.history.filter(x=>Number(x?.at)>0&&finitePositive(x?.price)).slice(-Math.max(8,sampleLimit)):[];
 const last=h[h.length-1];if(!last||now-Number(last.at)>=sampleIntervalMs)h.push({at:Number(now),price:p});if(h.length>sampleLimit)h.splice(0,h.length-sampleLimit);
 const v=h.map(x=>Number(x.price)),r=v.slice(-8),hi=Math.max(Number(state.highWaterPrice)||p,p),lo=Math.min(Number(state.lowWaterPrice)>0?Number(state.lowWaterPrice):p,p),ns={...state,version:1,history:h,highWaterPrice:hi,lowWaterPrice:lo,updatedAt:Number(now)};
 if(r.length<4)return{reverseConfirmed:false,state:ns};
 const pct=(a,b)=>b>0?(a/b-1)*100:0,steps=[];for(let i=1;i<r.length;i++)steps.push(Math.abs(pct(r[i],r[i-1])));
 const atr=steps.length?steps.reduce((a,b)=>a+b,0)/steps.length:0,trend=pct(r.at(-1),r[0]),mom=pct(p,v[Math.max(0,v.length-4)]);
 const at=d*trend < -Math.max(atr*1.2,.035),am=d*mom < -Math.max(atr*.75,.025),mean=r.reduce((a,b)=>a+b,0)/r.length,pm=d*pct(p,mean)<0,n=r.length,sa=n>=4&&d*(r[n-1]-r[n-2])<0&&d*(r[n-2]-r[n-3])<0;
 const score=[at,am,pm,sa].filter(Boolean).length;let streak=0;for(let i=r.length-1;i>0;i--){if(d*(r[i]-r[i-1])<0)streak++;else break;}
 const fav=d*pct(p,e),peak=Math.max(Number(state.peakFavourablePct)||0,d*pct(d===1?hi:lo,e)),give=Math.max(0,peak-fav),target=Number(targetPrice)||0,td=target>0?Math.abs(pct(target,e)):0,sd=Math.abs(pct(s,e)),adv=Math.max(0,-fav),arm=td>0?Math.max(td*.45,atr*3.5,.20):Math.max(.30,atr*4);
 const profit=h.length>=10&&peak>=arm&&give>=Math.max(.20,peak*.45,atr*2.5)&&at&&am&&pm&&sa&&score>=4&&streak>=3;
 const loss=sd>0&&h.length>=12&&score>=4&&adv>=Math.max(sd*.65,atr*4,.25)&&at&&am&&pm&&sa&&streak>=4;
 const reverseConfirmed=(profit&&h.length>=12&&streak>=4)||(loss&&pm&&sa&&h.length>=14&&streak>=5);
 ns.peakFavourablePct=peak;ns.adverseStreak=streak;ns.maxAdversePct=Math.max(Number(state.maxAdversePct)||0,Math.max(0,-d*pct(d===1?lo:hi,e)));
 return{reverseConfirmed,reason:profit?"ADAPTIVE_PROFIT_REVERSAL":loss?"ADAPTIVE_ADVERSE_CUT":"HARD_STOP_WITHOUT_CONFIRMED_REVERSAL",state:ns};
}