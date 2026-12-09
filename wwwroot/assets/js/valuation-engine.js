/* One deterministic, side-effect-free engine for initial values, scenarios and validation.
   Dollar amounts retain filing units (USD); only period flows are annualized. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PeerValuation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const number = x => x == null ? null : finite(Number(x)) ? Number(x) : null;
  const div = (a,b) => finite(a) && finite(b) && b !== 0 ? a/b : null;
  const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
  function factor(r,g,gt,n,d) {
    if (![r,g,gt,n,d].every(finite) || r<=0 || g<=-1 || d<0 || n<1 || n>30 || !Number.isInteger(n)) return null;
    const re=(1+r)*(1+d)-1;
    if (re-gt<.005) return null;
    let x=1,pv=0;
    for (let t=1;t<=n;t++) { x*=1+gt+(g-gt)*(n-t+1)/n;pv+=x/(1+re)**t; }
    return pv+x*(1+gt)/(re-gt)/(1+re)**n;
  }
  function bankValue(book,roe,r,g,gt,n,d,spread=0,residual=false) {
    if (![book,roe,r,g,gt,n,d,spread].every(finite)||book<=0||r<=0||d<0||!Number.isInteger(n)||n<1||n>30) return null;
    const re=(1+r)*(1+d)-1,terminalRoe=r+spread,terminalGrowth=Math.min(gt,terminalRoe);
    if(terminalRoe<=0||re-terminalGrowth<.005)return null;
    let B=book,earningsPV=0,retentionPV=0,residualPV=0,firstRetention=null;
    for(let t=1;t<=n;t++){
      const rt=terminalRoe+(roe-terminalRoe)*(n-t+1)/n,E=rt*B;
      const growth=E>0?Math.min(gt+(g-gt)*(n-t+1)/n,rt):rt,nextB=B*(1+growth),discount=(1+re)**t;
      if(nextB<=0||!finite(nextB))return null;
      earningsPV+=E/discount;retentionPV+=(nextB-B)/discount;residualPV+=(E-re*B)/discount;
      if(t===1&&E>0)firstRetention=(nextB-B)/E;
      B=nextB;
    }
    const terminalDistribution=(terminalRoe-terminalGrowth)*B/(re-terminalGrowth)/(1+re)**n;
    const terminalResidual=(terminalRoe-re)*B/(re-terminalGrowth)/(1+re)**n;
    const value=residual?book+residualPV+terminalResidual:earningsPV-retentionPV+terminalDistribution;
    return {value:finite(value)?Math.max(0,value):null,book,earningsPV,retentionPV,residualPV,terminalDistribution,terminalResidual,firstRetention};
  }
  const projected=(a,key)=>number(Object.hasOwn(a,'valuation_'+key)?a['valuation_'+key]:a[key]);
  function calculate(row, override={}) {
    if(row.model_version==='3.0.0') return (typeof module==='object'&&module.exports?require('./sector-valuation-engine.js'):globalThis.SectorValuation).calculate(row,override);
    const a=Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v]));
    const v=k=>projected(a,k);
    const baseline = {
      revenue:v('revenue'), gross_margin:div(v('gross_profit'),v('revenue')),
      operating_margin:div(v('operating_income'),v('revenue')),
      fcf:v('fcf'), sbc:v('sbc'), interest:number(a.interest_used),
      debt:number(a.debt),cash:number(a.cash),ebitda:v('ebitda'),equity:number(a.equity),net_income:v('net_income'),
      shares:number(a.share_basis),rf:number(a.rf),rp:number(a.rp),growth:number(a.growth_rate),
      terminal:number(a.gt),years:number(a.n),dilution:number(a.d),tax:number(a.tax_rate),quality:number(a.quality),
      bank_terminal_spread:number(a.bank_terminal_roe_spread)??0,peer_weight:number(a.w),unit_volume:number(a.unit_volume),take_rate:number(a.unit_take_rate)
    };
    const x={...baseline,...override},errors=[];
    for (const [k,v] of Object.entries(override)) if (!finite(v)) errors.push(k+': enter a finite number');
    if (!(x.shares>0)) errors.push('Shares must be positive');
    if (!(x.tax>=0 && x.tax<=.5)) errors.push('Tax must be between 0% and 50%');
    if (!(x.quality>=.5 && x.quality<=1)) errors.push('Quality must be between 0.5 and 1');
    if (!(x.peer_weight>=0 && x.peer_weight<=1)) errors.push('Peer weight must be between 0% and 100%');
    if (Object.hasOwn(override,'revenue') && x.revenue<=0) errors.push('Revenue must be positive');
    if (Object.hasOwn(override,'sbc') && x.sbc<0) errors.push('SBC must be nonnegative');
    if (Object.hasOwn(override,'interest') && x.interest<0) errors.push('Interest expense must be nonnegative');
    if (Object.hasOwn(override,'debt') && x.debt<0) errors.push('Debt must be nonnegative');
    if (Object.hasOwn(override,'cash') && x.cash<0) errors.push('Cash must be nonnegative');
    if (Object.hasOwn(override,'gross_margin') && (x.gross_margin<0 || x.gross_margin>1)) errors.push('Gross margin must be between 0% and 100%');
    if ((Object.hasOwn(override,'operating_margin')||Object.hasOwn(override,'gross_margin')) && x.operating_margin!=null && x.gross_margin!=null && x.operating_margin>x.gross_margin) errors.push('Operating margin must not exceed gross margin');
    const annual=number(a.annual_factor),financial=number(a.is_financial)===1;
    const leverage=div(x.debt!=null&&x.cash!=null?x.debt-x.cash:null,x.ebitda>0?x.ebitda*annual:null);
    const kd=x.debt>0?div(x.interest*annual,x.debt):x.debt===0?0:null;
    const premium=financial?0:Math.min(.04,leverage==null?(finite(x.debt)&&finite(x.cash)&&x.debt>x.cash&&x.ebitda!=null&&x.ebitda<=0?.04:0):number(a.leverage_penalty)*Math.max(0,leverage-2))+
      (kd!=null&&x.revenue>0?Math.max(0,kd-x.rf)*Math.min(1,x.debt/(x.revenue*annual)):0);
    const rate=x.rf+x.rp+premium,K=factor(rate,x.growth,x.terminal,x.years,x.dilution);
    if (x.growth==null || (annual===4 && !(number(a.history_count)>=2))) errors.push('At least two consecutive quarterly observations are required for a quarterly forecast');
    else if (K==null) errors.push('Required return after dilution must exceed terminal growth by at least 0.5 percentage points; use 1–30 whole forecast years');
    // Peer aggregate includes the selected issuer. Replacing it updates the group mean.
    const count=number(a.expected_peer_count),pcount=number(a.peer_report_count);
    const adjustMean=(mean,oldValue,newValue,coverage)=>coverage===count&&finite(mean)&&finite(oldValue)&&finite(newValue)?mean+(newValue-oldValue)/count:mean;
    const pg=adjustMean(number(a.peer_gross_margin),baseline.gross_margin,x.gross_margin,number(a.gross_profit_count));
    const po=adjustMean(number(a.peer_opex_margin),baseline.gross_margin-baseline.operating_margin,x.gross_margin-x.operating_margin,number(a.operating_count));
    const gm=finite(x.gross_margin)&&finite(pg)?(1-x.peer_weight)*x.gross_margin+x.peer_weight*pg:null;
    const om=finite(x.gross_margin)&&finite(x.operating_margin)&&finite(po)?(1-x.peer_weight)*(x.gross_margin-x.operating_margin)+x.peer_weight*po:null;
    let economicRevenue=x.revenue;
    if(a.unit_metric_key!=='revenue_dollar') economicRevenue=x.unit_volume*x.take_rate;
    let baseCash=null,baseEconomics=null,bridgeCash=[],bridgeEconomics=[],bankCash=null,bankEconomics=null;
    const mult=K!=null&&x.shares>0?K/x.shares:null;
    if(financial) {
      const ownRoe=div(x.net_income==null?null:x.net_income*annual,x.equity>0?x.equity:null);
      const oldRoe=div(baseline.net_income==null?null:baseline.net_income*annual,baseline.equity>0?baseline.equity:null);
      const peerRoe=adjustMean(number(a.peer_roe),oldRoe,ownRoe,number(a.income_count));
      if(finite(ownRoe))bankCash=bankValue(x.equity,ownRoe*x.quality,rate,x.growth,x.terminal,x.years,x.dilution,x.bank_terminal_spread,false);
      if(number(a.income_count)===count&&number(a.equity_count)===count&&finite(ownRoe)&&finite(peerRoe))
        bankEconomics=bankValue(x.equity,((1-x.peer_weight)*ownRoe+x.peer_weight*peerRoe)*x.quality,rate,x.growth,x.terminal,x.years,x.dilution,x.bank_terminal_spread,true);
      if(bankCash?.value!=null)bridgeCash=[['Forecast equity earnings',bankCash.earningsPV/x.shares],['Capital retention / release',-bankCash.retentionPV/x.shares],['Terminal equity distributions',bankCash.terminalDistribution/x.shares]];
      if(bankEconomics?.value!=null)bridgeEconomics=[['Starting book equity',bankEconomics.book/x.shares],['Excess earnings above required return',bankEconomics.residualPV/x.shares],['Terminal excess earnings',bankEconomics.terminalResidual/x.shares]];
    } else {
      if(finite(x.fcf)&&finite(x.sbc)) {baseCash=(x.fcf-x.sbc)*annual;
        bridgeCash=[['Free cash flow',x.fcf*annual*mult],['Stock compensation',-x.sbc*annual*mult]];}
      if(number(a.revenue_count)===count&&number(a.gross_profit_count)===count&&number(a.operating_count)===count&&[economicRevenue,gm,om,x.interest].every(finite)) {
        const gp=economicRevenue*gm,opex=economicRevenue*om,pretax=gp-opex-x.interest;
        baseEconomics=pretax*(1-x.tax)*annual*x.quality;
        bridgeEconomics=[['Gross profit at comparable margin',gp*annual*x.quality*mult],['Operating costs including SBC',-opex*annual*x.quality*mult],['Interest expense',-x.interest*annual*x.quality*mult],['Income tax',-pretax*x.tax*annual*x.quality*mult]];
      }
    }
    const value=base=>errors.length||!finite(base)||!finite(mult)||!finite(base*mult)?null:Math.max(0,base*mult);
    const usd=(a.currency??a.income_currency)==='USD';
    const cash=usd?(financial?(errors.length?null:bankCash?.value==null?null:bankCash.value/x.shares):value(baseCash)):null,economics=usd&&a.peer_currencies==='USD'?(financial?(errors.length?null:bankEconomics?.value==null?null:bankEconomics.value/x.shares):value(baseEconomics)):null;
    const vals=[cash,economics].filter(finite),fair=vals.length?vals.reduce((s,n)=>s+n,0)/vals.length:null;
    const selected=[...(cash!=null?bridgeCash:[]),...(economics!=null?bridgeEconomics:[])];
    let bridge=selected.map(([label,value])=>({label,value:value/vals.length}));
    const adjustment=(fair??0)-bridge.reduce((s,b)=>s+b.value,0);
    if (fair!=null&&Math.abs(adjustment)>1e-8) bridge.push({label:'Zero-equity floor',value:adjustment});
    bridge.sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
    const current={...a,revenue:x.revenue,operating_income:x.revenue!=null&&x.operating_margin!=null?x.revenue*x.operating_margin:null,
      gross_profit:x.revenue!=null&&x.gross_margin!=null?x.revenue*x.gross_margin:null,fcf:x.fcf,sbc:x.sbc,
      debt:x.debt,cash:x.cash,ebitda:x.ebitda,interest_expense:x.interest,net_income:x.net_income,equity:x.equity,
      share_basis:x.shares};
    for(const [key,val] of Object.entries({revenue:x.revenue,operating_income:current.operating_income,gross_profit:current.gross_profit,fcf:x.fcf,sbc:x.sbc,interest_expense:x.interest,ebitda:x.ebitda,net_income:x.net_income}))current['valuation_'+key]=val;
    return {cash,economics,fair,bridge,rate,factor:K,leverage,kd,errors,inputs:x,baseline,current,financial,
      bankCash,bankEconomics,normalizedGrossMargin:gm,normalizedOpexMargin:om,hasFullPeerSet:pcount===count};
  }
  function ratios(a) {
    const n=k=>number(a[k]),R=n('revenue'),OI=n('operating_income'),NI=n('net_income'),F=n('fcf'),A=n('annual_factor'),S=n('share_basis'),P=n('market_price'),positiveR=R>0?R:null;
    const marketShares=number(a.assumption_market_cap_shares)??(n('end_shares')>0?n('end_shares'):n('basic_shares')>0?n('basic_shares'):n('diluted_shares')>0?n('diluted_shares'):null);
    const VR=projected(a,'revenue'),VN=projected(a,'net_income'),VF=projected(a,'fcf'),VE=projected(a,'ebitda');
    const cap=P!=null&&marketShares>0?P*marketShares:null;
    const ev=cap!=null&&n('debt')!=null&&n('cash')!=null?cap+n('debt')-n('cash'):null;
    return {
      revenue:R,operating_income:OI,cet1_ratio:n('cet1_ratio'),tier1_ratio:n('tier1_ratio'),
      debt:n('debt'),cash:n('cash'),sbc:n('sbc')==null?null:n('sbc')*A,
      operating_margin:div(OI,positiveR),gross_margin:div(n('gross_profit'),positiveR),net_margin:div(NI,positiveR),
      pe:VN>0?div(cap,VN*A):null,price_nav:n('nav')>0?div(cap,n('nav')):null,
      price_book:n('equity')>0?div(cap,n('equity')):null,ev_revenue:n('is_financial')===1?null:div(ev,VR>0?VR*A:null),
      net_debt_ebitda:n('is_financial')===1?null:div(n('debt')!=null&&n('cash')!=null?n('debt')-n('cash'):null,VE>0?VE*A:null),
      sbc_revenue:div(n('sbc'),positiveR),fcf_operating_income:OI>0?div(F,OI):null,
      cash_earnings_quality:NI>0?div(n('cfo'),NI):null,
      cost_of_debt:n('debt')>0?div(n('interest_expense')==null?null:n('interest_expense')*A,n('debt')):n('debt')===0?0:null,
      dilution:n('basic_shares')>0&&n('diluted_shares')!=null?n('diluted_shares')/n('basic_shares')-1:null,
      roe:div(VN==null?null:VN*A,n('equity')>0?n('equity'):null),interest_coverage:n('interest_expense')>0?div(OI,n('interest_expense')):null,
      fcf_yield:div(VF==null?null:VF*A,cap),ffo_yield:div(n('ffo')==null?null:n('ffo')*A,cap)
    };
  }
  function rating(value,config) {
    if(!finite(value)||!config?.bands) return null;
    const bands=typeof config.bands==='string'?JSON.parse(config.bands):config.bands;
    let index=bands.filter(b=>value>b).length;
    if(config.preference==='lower') index=4-index;
    return ['bad','weak','average','good','excellent'][index];
  }
  return {calculate,factor,bankValue,ratios,rating,finite,number,projected};
});
