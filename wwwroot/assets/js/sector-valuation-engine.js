/* v3 sector/peer equations. Financial inputs come exclusively from the database payload. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SectorValuation=factory();})(globalThis,function(){
 'use strict';
 const finite=Number.isFinite,clamp=(v,l,h)=>Math.min(h,Math.max(l,v)),json=v=>typeof v==='string'?JSON.parse(v):v;
 const has=(...v)=>v.every(finite),ratio=(a,b)=>has(a,b)&&b!==0?a/b:null;
 function owner(ni,f,s){return has(ni,f,s)?(ni+f-s)/2:finite(ni)?ni:has(f,s)?f-s:null;}
 function support(ni,oi,f,s,bank){if(bank)return ni;const a=owner(ni,f,s),b=has(ni,oi)?Math.max(0,(ni+oi)/2):null;return a==null?b:b==null?a:Math.max(a,b);}
 function bankValue(B,roe,r,g,gt,n,d){
  const re=(1+r)*(1+d)-1,tr=r,tg=Math.min(gt,tr);if(!(B>0&&tr>0&&re-tg>=.005))return null;
  let ep=0,ret=0;
  for(let t=1;t<=n;t++){const rt=tr+(roe-tr)*(n-t+1)/n,E=rt*B,gg=E>0?Math.min(gt+(g-gt)*(n-t+1)/n,rt):rt,next=B*(1+gg);if(!(next>0&&finite(next)))return null;ep+=E/(1+re)**t;ret+=(next-B)/(1+re)**t;B=next;}
  return Math.max(0,ep-ret+(tr-tg)*B/(re-tg)/(1+re)**n);
 }
 function evaluate(x,c,p){
  let b=null,u=null,base_status='Missing required base inputs',growth_status='Missing matched unit/peer inputs';
  const fam=c.base_family,financial=c.financial===1,bank=['book_residual','finance_owner'].includes(fam);
  if(!(x.shares>0&&has(x.rf,x.rp,x.quality,x.years,x.dilution)&&x.rf+x.rp>0&&x.quality>=.5&&x.quality<=1.25&&Number.isInteger(x.years)&&x.years>=1&&x.years<=30&&x.dilution>=0))return {base:null,growth:null,midpoint:null,base_status:'Invalid shared inputs',growth_status:'Invalid shared inputs'};
  const R=x.revenue,NI=x.net_income,OI=x.operating_income,FCF=x.fcf,SBC=x.sbc,D=x.debt,C=x.cash,E=x.equity,L=x.liabilities,I=x.interest,S=x.shares;
  const kd=D>0?ratio(I,D):D===0?0:null,lev=x.ebitda>0&&has(D,C)?(D-C)/x.ebitda:null;
  const rate=x.rf+x.rp+(financial?0:Math.min(.04,lev!=null?.005*Math.max(0,lev-2):has(D,C,x.ebitda)&&D>C&&x.ebitda<=0?.04:0)+(has(kd,D,R)&&R!==0?Math.max(0,kd-x.rf)*Math.min(1,D/R):0));
  const ke=(1+rate)*(1+x.dilution)-1,g=finite(x.growth)?clamp(x.growth,-.2,c.growth_cap):null,G=finite(g)?Math.max(0,1+c.growth_weight*g):null;
  const DF=1/(1+Math.max(0,x.reported_dilution??0)*c.dilution_weight),ownm=R>0?ratio(OI,R):null;
  const M=ownm!=null&&p.operating_margin>-.95?clamp((1+ownm)/(1+p.operating_margin),.75,1.25):1;
  const funding=financial?L:D,F=funding>0&&finite(I)?1/(1+Math.max(0,I/funding-x.rf)):1,Q=x.quality;
  const oe=fam==='finance_owner'?NI:owner(NI,FCF,SBC);let stream=oe,fac=has(G)?G*M*F*DF*Q/ke:null,source=fam==='finance_owner'?'Common earnings; SBC and funding already expensed':'owner_earnings',mode=null,h=null,sbcpv=null,unitstream=null,takefactor=1,normalized=null;
  if(fam==='contract_security')base_status=growth_status='Contractual security terms must be configured';
  else if(fam==='asset_book'){
   h=clamp(x.asset_haircut+c.book_volatility_weight*(x.book_volatility??0),0,.8);sbcpv=finite(SBC)?SBC*(1-(1+ke)**(-x.years))/ke:null;
   if(has(E,SBC,h,sbcpv)){
    b=Math.max(0,(1-h)*E-sbcpv)*DF*Q/S;
    if(finite(x.book_growth))u=Math.max(0,(1-h)*E*(1+clamp(x.book_growth,-.2,.2))**x.years/(1+ke)**x.years-sbcpv)*DF*Q/S;
    base_status='ok';growth_status='ok';mode='book_per_share_growth';
   }
  }else{
   if(['book_residual','regulated_income'].includes(fam)){
    if(E>0&&has(NI,g,x.terminal)&&rate-x.terminal>=.005){const v=bankValue(E,NI*Q/E,rate,g,x.terminal,x.years,x.dilution);b=v==null?null:v*M*F*DF/S;base_status='ok';source='Capital retention; earnings include reported SBC';}
   }else{
    if(fam==='cash_gordon'){
     stream=has(FCF,SBC)?FCF-SBC:oe;fac=ke-x.terminal>=.005?((1+x.terminal)*G*M*F*DF*Q/(ke-x.terminal)):null;source=has(FCF,SBC)?'FCF less SBC':'Disclosed earnings proxy; FCF unavailable';
    }else if(fam==='property_income'){
     stream=has(x.affo,SBC)?x.affo-SBC:finite(x.ffo)?x.ffo:oe;fac=ke-x.terminal>=.005?(1+x.terminal)*G*M*F*DF*Q/(ke-x.terminal):null;source=finite(x.affo)?'AFFO less explicit SBC charge':finite(x.ffo)?'FFO; SBC already expensed':'Owner-earnings fallback';
    }
    if(R>0&&p.owner_margin>0&&finite(oe)){
     const fallback=R*p.owner_margin*clamp((1+oe/R)/(1+p.owner_margin),0,2);
     if(fam==='bnpl_owner'||stream<=0){stream=Math.max(stream,fallback);source='Peer-normalized owner earnings';}
    }
    if(has(stream,fac)){b=Math.max(0,stream*fac/S);base_status='ok';}
   }
   let V=x.unit_volume,ur=x.unit_revenue,nu,pu=p.unit_margin;mode=x.unit_measure;
   if(V>0&&ur>0&&p.unit_count>=2&&finite(pu)){
    nu=support(x.unit_income,x.unit_operating_income,x.unit_fcf,x.unit_sbc,bank);takefactor=has(p.unit_take)?(1+ur/V)/(1+p.unit_take):null;
   }else if(c.allow_revenue_fallback===1&&R>0&&p.revenue_count>=2){V=R;nu=support(NI,OI,FCF,SBC,bank);pu=p.revenue_margin;mode='revenue_dollar';}else nu=null;
   if(has(nu,V,pu,G,takefactor)&&V>0){normalized=Math.sqrt(Math.max(0,nu/V)*Math.max(0,pu));unitstream=V*normalized;u=Math.max(0,unitstream*G*takefactor*F*DF*Q/(ke*S));growth_status='ok';}
  }
  return {base:b,growth:u,midpoint:has(b,u)?(b+u)/2:null,base_status,growth_status,family:fam,unit_basis:mode,rate,effective_rate:ke,growth_factor:G,margin_quality:M,funding_factor:F,reported_dilution_factor:DF,owner_earnings:oe,base_stream:stream,base_factor:fac,base_source:source,unit_stream:unitstream,unit_take_factor:takefactor,unit_margin:normalized,asset_haircut:h,future_sbc_pv:sbcpv,leverage:lev,kd};
 }
 function calculate(row,override={}){
  const baseline={...json(row.model_input)},c=json(row.model_profile),p=json(row.model_peer_terms),errors=[];
  baseline.operating_margin=baseline.revenue>0?ratio(baseline.operating_income,baseline.revenue):null;
  baseline.net_margin=baseline.revenue>0?ratio(baseline.net_income,baseline.revenue):null;
  const x={...baseline,...override};
  if(Object.hasOwn(override,'operating_margin')||Object.hasOwn(override,'revenue'))x.operating_income=has(x.revenue,x.operating_margin)?x.revenue*x.operating_margin:x.operating_income;
  if(Object.hasOwn(override,'net_margin')||Object.hasOwn(override,'revenue'))x.net_income=has(x.revenue,x.net_margin)?x.revenue*x.net_margin:x.net_income;
  for(const [k,v]of Object.entries(override))if(!finite(v))errors.push(k+': enter a finite number');
  for(const k of ['sbc','interest','debt','cash','unit_sbc','dilution'])if(Object.hasOwn(override,k)&&x[k]<0)errors.push(k+': must be nonnegative');
  let r=evaluate(x,c,p);if(row.currency!=='USD'&&row.income_currency!=='USD')r={...r,base:null,growth:null,midpoint:null,base_status:'USD inputs required',growth_status:'USD inputs required'};
  if(r.base_status==='Invalid shared inputs')errors.push('Use positive shares and required return, quality 0.5–1.25, and 1–30 whole years');
  if(errors.length)r={...r,base:null,growth:null,midpoint:null};
  // Sequential counterfactual waterfall: every bar is a change in the same midpoint.
  const bridge=[];if(finite(r.midpoint)){
   const stages=[['Stock-compensation charge',{sbc:0,unit_sbc:0}],['Reported share dilution',{reported_dilution:0}],['Additional annual dilution',{dilution:0}],['Revenue growth response',{growth:0}],['Operating-margin quality',null],['Funding and debt cost',null]];
   let neutral={...x,sbc:0,unit_sbc:0,reported_dilution:0,dilution:0,growth:0,interest:0},np={...p,operating_margin:x.operating_margin},prev=evaluate(neutral,c,np).midpoint;
   if(finite(prev)){
    bridge.push({label:'Earnings / book basis at required return',value:prev});
    for(const [label,keys]of stages){if(keys)for(const k of Object.keys(keys))neutral[k]=x[k];else if(label==='Operating-margin quality')np={...p};else neutral.interest=x.interest;
     const next=evaluate(neutral,c,np).midpoint;if(finite(next)){bridge.push({label,value:next-prev});prev=next;}}
    if(Math.abs(r.midpoint-prev)>1e-8)bridge.push({label:'Remaining scenario effects',value:r.midpoint-prev});
   }else bridge.push({label:'Base model · half weight',value:r.base/2},{label:'Growth model · half weight',value:r.growth/2});
  }
  bridge.sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
  const current={...row,share_basis:x.shares};for(const k of ['revenue','net_income','operating_income','fcf','sbc','interest','ebitda'])current['valuation_'+(k==='interest'?'interest_expense':k)]=x[k]/row.annual_factor;
  return {...r,cash:r.base,economics:r.growth,fair:r.midpoint,inputs:x,baseline,profile:c,peer:p,errors,bridge,current,financial:c.financial===1};
 }
 return {evaluate,calculate,owner,support,bankValue,json};
});
