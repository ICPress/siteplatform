(() => {
    'use strict';
    const root = document.querySelector('.fundamental-value-section[data-url]');
    if (!root) return;
    const scope = root.closest('.instrument-compare');
    const el = key => document.getElementById('pv-' + key);
    const health = key => document.getElementById('ph-' + key);
    const node = (tag, text = '', className = '') => {
        const item = document.createElement(tag); item.textContent = text;
        if (className) item.className = className;
        return item;
    };
    const finite = Number.isFinite;
    const money = value => finite(value) ? new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:2}).format(value) : '—';
    const format = (value, unit = 'ratio') => !finite(value) ? '—' : unit === 'percent' ? (value * 100).toFixed(2) + '%' : unit === 'USD' ? money(value) : unit?.startsWith('USD/') ? '$'+new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(value)+' / '+unit.slice(4) : new Intl.NumberFormat('en-US', {maximumFractionDigits:2}).format(value) + (unit === 'ratio' ? '×' : '');
    const mean = values => { const known = values.filter(finite); return known.length ? known.reduce((a,b) => a+b, 0) / known.length : null; };
    const date = value => value && Number(value.slice(0,4)) > 1900 ? value.slice(0,10) : null;
    const period = snapshot => `${snapshot.periodType === 'annual' ? 'FY' : 'Q' + (snapshot.fiscalQuarter || '?') + ' FY'}${snapshot.fiscalYear || ''}${date(snapshot.periodEndDate) ? ' · ' + date(snapshot.periodEndDate) : ''}`;
    const markerName = index => index === 0 ? 'mk-company' : 'mk-peer-' + index;
    const marker = index => { const item = node('span', '', 'mk ' + markerName(index)); item.setAttribute('aria-hidden', 'true'); return item; };
    const assumptionKeys = new Set(['growthCapexFadeYears','maintenanceCapexFloor','debtRepaymentFraction','fundingCostCarry','debtCostRate','rf','rp','revenueGrowth','forwardDilution','quality','bookGrowth','bookVolatility','growthMomentum','growthCapture','growthPersistenceYears','growthFadeYears','marginPersistenceYears','marginFadeYears','growthAccelerationResponse','growthDecelerationResponse','growthDurationSensitivity','profitabilityRecoveryRatio','maximumMarginRecovery','unitMarginRecoveryCap','unitActivityGrowth','cashConversionCap','rAndDNormalizationYears','replacementAmortizationRatio','resourceRunoffRate','debtPaydownYears','targetNetDebtEbitda','debtRefinanceFraction','assumedDebtRate']);
    const bandNames = ['Bad','Weak','Average','Good','Excellent'];
    let definitions = [
        {key:'gross_margin',name:'Gross margin',group:'profit',preference:'higher'},
        {key:'research_revenue',name:'R&D / revenue',group:'profit',preference:'context'},
        {key:'inventory_days',name:'Days inventory outstanding',group:'capital',preference:'lower'},
        {key:'debt_assets',name:'Debt / assets',group:'capital',preference:'lower'},
        {key:'equity_assets',name:'Common equity / assets',group:'capital',preference:'higher'},
        {key:'cash_assets',name:'Cash / assets',group:'capital',preference:'higher'},
        {key:'asset_turnover',name:'Asset turnover',group:'valuation',preference:'higher'},
        {key:'operating_margin',name:'Operating margin',group:'profit',preference:'higher'},
        {key:'net_margin',name:'Net profit margin',group:'profit',preference:'higher'},
        {key:'roe',name:'Return on equity',group:'profit',preference:'higher'},
        {key:'cash_quality',name:'Cash / earnings',group:'profit',preference:'higher'},
        {key:'fcf_operating_income',name:'FCF / operating income',group:'profit',preference:'higher'},
        {key:'net_debt_ebitda',name:'Net debt / operating EBITDA',group:'capital',preference:'lower'},
        {key:'cost_of_debt',name:'Cost of debt',group:'capital',preference:'lower'},
        {key:'sbc_revenue',name:'SBC / revenue',group:'capital',preference:'lower'},
        {key:'dilution',name:'Additional share dilution',group:'capital',preference:'lower'},
        {key:'pe',name:'Price / earnings',group:'valuation',preference:'lower'},
        {key:'price_nav',name:'Price / net asset value',group:'valuation',preference:'lower'},
        {key:'ev_revenue',name:'Enterprise value / revenue',group:'valuation',preference:'lower'},
        {key:'growth',name:'Observed activity growth',group:'valuation',preference:'context'}
    ];
    const groupDefinitions = [
        {key:'sector',name:'Sector operating KPIs',description:'Reported measures for comparable businesses in this sector'},
        {key:'profit',name:'Profitability & cash conversion',description:'Margins, shareholder returns and cash generation'},
        {key:'capital',name:'Balance sheet & shareholder costs',description:'Debt, funding, compensation and dilution'},
        {key:'valuation',name:'Valuation & growth',description:'Market ratios and the normalized growth basis'}
    ];
    let data, current, comparison, requestId = 0, timer, changes = {};
    const math = target => {
        if (!window.MathJax?.typesetPromise) return;
        window.MathJax.typesetPromise([target]).catch(() => {});
    };
    const canonical = expression => (expression || '').replace(/\\mathrm\{SBC\}/g,'SBC').replace(/(?<![A-Za-z])SBC(?![A-Za-z])/g,'\\mathrm{SBC}');
    const equation = expression => node('div', '\\[' + canonical(expression) + '\\]', 'formula');
    const inline = expression => node('span','\\('+canonical(expression)+'\\)');
    function bandFor(key) { return definitions.find(d=>d.key===key)?.preference==='context'?null:data.bands.find(b => b.metricKey === key); }
    function bandLevel(value, band) {
        if (!finite(value) || !band) return null;
        const bounds = [band.badWeak,band.weakAverage,band.averageGood,band.goodExcellent].filter(finite).sort((a,b) => a-b);
        if (bounds.length !== 4) return null;
        return band.preference === 'lower' ? 4 - bounds.filter(b => value > b).length : bounds.filter(b => value >= b).length;
    }
    function position(value, band, values) {
        if (!finite(value)) return null;
        let bounds = band ? [band.badWeak,band.weakAverage,band.averageGood,band.goodExcellent].filter(finite).sort((a,b) => a-b) : [];
        if (bounds.length === 4) {
            const spread = Math.max(bounds[3]-bounds[0], Math.abs(bounds[3]) * .25, .01);
            bounds = [bounds[0]-spread*.35,...bounds,bounds[3]+spread*.35];
            let segment = bounds.findIndex(b => value <= b) - 1;
            if (value <= bounds[0]) segment = 0;
            if (segment < 0) segment = 4;
            const progress = Math.max(0,Math.min(1,(value-bounds[segment]) / Math.max(1e-12,bounds[segment+1]-bounds[segment])));
            const score = (segment+progress)*20;
            return Math.max(3,Math.min(97,band.preference === 'lower' ? 100-score : score));
        }
        const available = values.filter(finite), min = Math.min(...available), max = Math.max(...available);
        return max > min ? 8 + 84*(value-min)/(max-min) : 50;
    }
    function comparisonStatus(value, average, preference) {
        if (preference === 'context') return {kind:'neutral',label:'Peer context'};
        if (!finite(value) || !finite(average)) return {kind:'na',label:'No peer average'};
        if (Math.abs(value-average) <= 1e-9*Math.max(1,Math.abs(average))) return {kind:'similar',label:'= In line with peers'};
        const lower = value < average;
        return {kind:(preference === 'lower' ? lower : !lower) ? 'better' : 'worse',label:(lower ? '↓ Lower' : '↑ Higher') + ' than peers'};
    }
    function companies() { return [data.focus,...(data.comparisonPeers ?? data.peers.slice(0,3))]; }
    const ratio = (company, key) => company.ratios.find(r => r.metricKey === key);
    function renderHealth() {
        const members = companies(), focus = members[0], peers = members.slice(1);
        const available = def => finite(ratio(focus,def.key)?.value) && (def.key==='transaction_margin_gmv' || !peers.length || peers.some(c=>finite(ratio(c,def.key)?.value)));
        const displayed=definitions.filter(available).slice(0,13);
        const chosen=new Set(displayed.map(d=>d.key));
        data.displayedMetrics=displayed;
        health('content').hidden = false;
        health('status').textContent = !displayed.length ? 'Comparable ratios are not yet available for this reporting period.' : peers.length ? '' : 'No comparable peers are currently mapped to this instrument.';
        health('description').textContent = `${displayed.length} available ratios compared with ${peers.length} mapped ${peers.length === 1 ? 'peer' : 'peers'}. Company markers share the same configured sector scale.`;
        const legend=[];
        members.forEach((c,i)=>{const label=node('span');label.append(marker(i),node('span',c.snapshot.tickerSymbol));legend.push(label);});
        health('legend').replaceChildren(...legend);
        const sectorPreferred=definitions.filter(d=>d.group==='sector').map(d=>d.key);
        const preferred = sectorPreferred.length ? sectorPreferred : data.model.isFinancial ? ['roe','price_nav','cost_of_debt','sbc_revenue','net_margin','dilution'] : ['operating_margin','net_debt_ebitda','sbc_revenue','fcf_operating_income','net_margin','roe'];
        const summaryKeys = [...new Set([...preferred.filter(key => chosen.has(key)),...displayed.map(d=>d.key)])].slice(0,4);
        const summaries = summaryKeys.map(key => {
            const def = definitions.find(d => d.key === key), reported = ratio(focus,key), unit = reported?.unit;
            const card = node('div','','card sum-card'), label = node('div',def.name,'lbl');
            const values = peers.map(c => ratio(c,key)?.value), avg = mean(values), status = comparisonStatus(reported?.value,avg,bandFor(key)?.preference ?? def.preference);
            label.append(node('span',status.label,'status '+status.kind)); card.append(label,node('div',format(reported?.value,unit),'val'),node('div','Peer average '+format(avg,unit),'peers')); return card;
        });
        health('summary').replaceChildren(...summaries);
        const counts = Array(5).fill(0); let rated = 0;
        for (const def of displayed) { const level = bandLevel(ratio(focus,def.key)?.value,bandFor(def.key)); if (level !== null) { counts[level]++; rated++; } }
        health('distribution').replaceChildren(...[4,3,2,1,0].map(level => { const pill = node('span',bandNames[level],'dist-pill'); pill.prepend(node('b',String(counts[level]))); return pill; }));
        const groups = [];
        for (const group of groupDefinitions) {
            if (!displayed.some(d => d.group === group.key)) continue;
            const section = node('div','','group'), heading = node('div','','group-head'); heading.append(node('h3',group.name),node('p',group.description)); section.append(heading);
            const metrics = displayed.filter(d => d.group === group.key);
            const grid = node('div','','metric-grid n'+metrics.length);
            for (const def of metrics) grid.append(metricCard(def,members));
            section.append(grid); groups.push(section);
        }
        health('groups').replaceChildren(...groups);
        const head = node('tr'); head.append(node('th','Metric'));
        members.forEach((c,i) => { const th = node('th','',i === 0 ? 'sel' : ''); th.scope='col'; th.append(marker(i),node('span',c.snapshot.tickerSymbol),node('span',date(c.snapshot.periodEndDate) ?? 'Period pending','sub')); head.append(th); });
        const averageHead = node('th','Peer average'); averageHead.scope='col'; head.append(averageHead); health('table-head').replaceChildren(head);
        const body = [];
        for (const def of displayed) {
            const row = ratio(focus,def.key); if (!row) continue;
            const tr = node('tr'), title = node('th',def.name); title.scope='row'; title.title=row.description; tr.append(title);
            const values = members.map(c => ratio(c,def.key)?.value), avg = mean(values.slice(1));
            const status = comparisonStatus(values[0],avg,bandFor(def.key)?.preference ?? def.preference);
            values.forEach((v,i) => { const td=node('td',format(v,row.unit),i === 0 ? 'sel' : ''); if (i === 0 && ['better','worse'].includes(status.kind)) td.classList.add('comparison-'+status.kind); tr.append(td); });
            const avgCell=node('td',format(avg,row.unit),'peer-average'); avgCell.append(node('span',`${values.slice(1).filter(finite).length} of ${peers.length} peers`,'sub')); tr.append(avgCell); body.push(tr);
        }
        health('table-body').replaceChildren(...body);
        health('table-caption').textContent=`${focus.snapshot.tickerSymbol} and mapped peers · ${period(focus.snapshot)} · reported values`;
        renderOverview(displayed,focus,counts,rated);
        health('period-note').textContent=`Peer reports were available by the selected filing date; their period-end dates are shown above. ${rated} ratios have configured sector bands. Market ratios use dated OHLC prices; missing observations display —.`;
    }
    function renderOverview(displayed,focus,counts,rated){
        const verdict=document.getElementById('overview-verdict');if(!verdict)return;
        const sector=focus.snapshot.groupName || data.model.name;
        verdict.replaceChildren(document.createTextNode(`On the ${sector} scale, ${focus.snapshot.entityName || focus.snapshot.tickerSymbol} is `));
        if(rated){verdict.append(node('strong',`Good or Excellent on ${counts[3]+counts[4]} of ${rated} rated ratios`),document.createTextNode('.'));}
        else{verdict.append(document.createTextNode('not yet rated on the available sector bands.'));}
        const chips=document.getElementById('overview-chips');chips.replaceChildren(node('span',`${displayed.length} comparable ratios`),node('span',`${companies().length-1} mapped peers`),node('span',period(focus.snapshot)));
        document.getElementById('overview-sector').textContent=`${sector} · ratings use configured sector thresholds; peer positions use reported values.`;
    }
    function metricCard(def, members) {
        const reported = ratio(members[0],def.key), values = members.map(c => ratio(c,def.key)?.value), band = bandFor(def.key), level = bandLevel(values[0],band);
        const card = node('article','','metric'+(level === null ? '' : ' band-'+bandNames[level].toLowerCase()));
        const top = node('div','','metric-top'), name = node('div','','metric-name'), heading = node('h4',def.name);
        const help=node('button','?','pv-help'); help.type='button'; help.dataset.explain='metric:'+def.key; help.setAttribute('aria-label','Explain '+def.name); heading.append(help);
        if(def.key==='transaction_margin_gmv'&&members[0].inputs.healthTransactionPeriodEnd)heading.append(node('small','Period ended '+members[0].inputs.healthTransactionPeriodEnd.slice(0,10)));
        name.append(heading,node('small',def.preference === 'context' ? 'Reported peer context' : (band?.preference ?? def.preference) === 'lower' ? 'Lower value preferred' : 'Higher value preferred'));
        const value=node('div','','metric-val'); value.append(node('span',format(values[0],reported.unit),'num'),node('span',level === null ? finite(values[0]) ? 'Not rated' : 'Unavailable' : bandNames[level],'band-word')); top.append(name,value); card.append(top);
        const lanes=node('div','','lanes');
        members.forEach((company,i) => {
            const lane=node('div','','lane'+(i === 0 ? ' lane-main' : '')), ticker=node('span','','lane-tk'); ticker.append(marker(i),node('span',company.snapshot.tickerSymbol));
            const track=node('div','','lane-track'); track.setAttribute('aria-hidden','true'); for (let b=0;b<5;b++) track.append(node('i'));
            const pos=position(values[i],band,values); if (pos !== null) { const dot=node('span','','lane-dot '+markerName(i)); dot.style.setProperty('--x',pos+'%'); track.append(dot); }
            lane.append(ticker,track,node('span',format(values[i],reported.unit),'lane-val')); lanes.append(lane);
        });
        const scale=node('div','','lane lane-scale'), labels=node('span','','lane-scale-labels');
        for (const label of band ? bandNames : ['Low','','Peer range','','High']) labels.append(node('em',label)); scale.append(node('span'),labels,node('span')); lanes.append(scale); card.append(lanes);
        const avg=mean(values.slice(1)), status=comparisonStatus(values[0],avg,band?.preference ?? def.preference), foot=node('div','','metric-foot');
        foot.append(node('span',status.label,'status '+status.kind),node('span','Peer avg '+format(avg,reported.unit),'peer-mean')); card.append(foot); return card;
    }
    function renderSummary(calculation) {
        const s=calculation.snapshot;
        el('fair').textContent=finite(s.midpointValue)?money(s.midpointValue):'Not available'; el('cash').textContent=money(s.baseValue); el('economics').textContent=money(s.unitValue); el('rate').textContent=format(s.requiredReturn,'percent');
        el('cash-name').textContent=({cash_dcf:'Shareholder cash flow',airline_cash:'Sustainable airline cash flow',royalty_cash:'Common royalty cash flow',utility_ratebase:'Regulated rate-base value',resource_nav:'Resource asset value',bank_residual:'Book value & shareholder returns',finance_owner:'Financial shareholder earnings',bdc_nav:'NAV & investment income',mortgage_nav:'Book value & net interest',asset_book:'Net asset value',property_cash:'Property cash flow'})[data.model.baseModelCode] ?? 'Fundamental model';
        el('econ-name').textContent=({book_growth:'Book value growth',bank_distributable:'Capital-funded shareholder earnings',utility_distributable:'Capital-funded utility earnings',franchise_earnings:'Normalized franchise earnings',transaction_owner:'Shareholder transaction economics',development_unit:'Resource operating economics'})[data.model.unitModelCode] ?? 'Operating / unit economics';
        el('cash-description').textContent=s.baseSource; el('econ-description').textContent=(s.unitBasis || data.model.preferredUnit).replaceAll('_',' ')+' · shareholder earnings basis';
        el('stamp').replaceChildren(node('span',s.tickerSymbol),node('span',period(s)),node('span',Object.keys(changes).length ? 'What-if scenario' : 'Reported basis'));
        const both=finite(s.baseValue)&&finite(s.unitValue), min=both?Math.min(s.baseValue,s.unitValue):null, max=both?Math.max(s.baseValue,s.unitValue):null;
        el('range').textContent=both ? `Model range ${money(min)} – ${money(max)}` : 'Both model values are needed for the midpoint';
        const delta=s.midpointValue-data.focus.snapshot.midpointValue;
        el('change').textContent=Object.keys(changes).length && finite(s.midpointValue) && finite(data.focus.snapshot.midpointValue) ? 'Scenario change '+new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',signDisplay:'always',minimumFractionDigits:2,maximumFractionDigits:Math.abs(delta)<.01?6:4}).format(delta) : comparison && finite(s.midpointValue) && finite(comparison.midpointValue) ? `${money(s.midpointValue-comparison.midpointValue)} vs ${period(comparison)}` : '';
        el('basis').textContent=`${(s.unitBasis || data.model.preferredUnit).replaceAll('_',' ')} · share basis ${date(s.shareBasisDate) ?? '—'}`;
        const track=el('range-track'); track.replaceChildren();
        if (both) { const scale=Math.max(max*1.1,1); const bar=node('span','','range-fill'); bar.style.cssText=`left:${100*min/scale}%;width:${100*(max-min)/scale}%`; const dot=node('span','','range-midpoint'); dot.style.left=(100*s.midpointValue/scale)+'%'; track.append(bar,dot); }
        el('range-min').textContent=money(min); el('range-max').textContent=money(max);
        el('status').textContent=!finite(s.midpointValue) ? 'Financial data is currently incomplete, so no fair value estimate can be produced. Available model values are shown separately below.' : '';
        el('status').classList.toggle('pv-incomplete',!finite(s.midpointValue));
        renderBridge(calculation); renderEquations(calculation);
    }
    function renderBridge(calculation) {
        const rows=calculation.contributions.slice().sort((a,b) => a.position-b.position), max=Math.max(.000001,...rows.slice(1).map(c => Math.abs(c.value))), output=[];
        rows.forEach((c,i) => {
            const row=node('div','','contrib-row'), bar=node('span','','bar'), fill=node('i','',i === 0 ? 'base' : c.value < 0 ? 'neg' : c.value>0?'pos':'zero');
            fill.style.width=(i===0?47:47*Math.abs(c.value)/max)+'%';bar.append(fill);
            const value=finite(c.value)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',signDisplay:'exceptZero',maximumFractionDigits:Math.abs(c.value)>0&&Math.abs(c.value)<.01?6:2}).format(c.value):'—';
            row.append(node('span',c.label),bar,node('span',value,'v '+(c.value<0?'neg':'pos')));
            row.title=c.description||(c.value===0?'No incremental contribution at these inputs.':'Ordered contribution to the calculated midpoint.');
            row.setAttribute('aria-label',c.label+': '+value+(c.description?'. '+c.description:''));output.push(row);
        });
        const total=node('div','','contrib-total'); total.append(node('span','Calculated midpoint'),node('strong',money(calculation.snapshot.midpointValue),'num')); output.push(total); el('bridge').replaceChildren(...output);
        const sensitivities=calculation.sensitivities??[], sensitivityOutput=[];
        if(sensitivities.length){
            sensitivityOutput.push(node('h4','Input sensitivities'),node('p','Each row changes one available input and shows the resulting change in USD per share. These separate scenarios do not add up to fair value.','note'));
            const scale=Math.max(.000001,...sensitivities.map(r=>Math.abs(r.midpointChange)));
            for(const r of sensitivities){const row=node('div','','contrib-row sensitivity-row'),bar=node('span','','bar'),fill=node('i','',r.midpointChange<0?'neg':r.midpointChange>0?'pos':'zero');fill.style.width=(47*Math.abs(r.midpointChange)/scale)+'%';bar.append(fill);row.append(node('span',r.label),bar,node('span',new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',signDisplay:'exceptZero',maximumFractionDigits:Math.abs(r.midpointChange)>0&&Math.abs(r.midpointChange)<.01?6:2}).format(r.midpointChange),'v '+(r.midpointChange<0?'neg':'pos')));sensitivityOutput.push(row);}
        }
        el('sensitivities').replaceChildren(...sensitivityOutput);
    }
    function renderEquations(calculation) {
        const cards=[['MODEL 01',el('cash-name').textContent,calculation.snapshot.baseFormula],['MODEL 02',el('econ-name').textContent,calculation.snapshot.unitFormula]].map(([index,title,formula]) => { const card=node('div','','method-card'); card.append(node('span',index,'kicker'),node('h4',title),equation(formula)); return card; });
        el('equations').replaceChildren(...cards);
        if(calculation.projections?.length){
            const section=node('div','','method-card'),table=node('table','','pv-projection-table'),head=node('thead'),header=node('tr');
            section.append(node('h4','Growth and margin path'),node('p',`Starting growth: ${format(calculation.snapshot.initialGrowth,'percent')}. Revenue index starts at 1.00; margin convergence runs from 0% (selected margin) to 100% (own/peer target).`,'note'));
            for(const title of ['Year','Forecast growth','Revenue index','Margin convergence'])header.append(node('th',title));head.append(header);table.append(head);
            const tbody=node('tbody');for(const p of calculation.projections){const row=node('tr');for(const text of [p.year,format(p.growth,'percent'),p.revenueIndex.toFixed(2)+'×',format(p.marginWeight,'percent')])row.append(node('td',String(text)));tbody.append(row);}table.append(tbody);section.append(table);el('equations').append(section);
        }
        if(calculation.capitalProjections?.length){
            const section=node('section','','pv-capital-schedule');section.append(node('h4','Capital investment and debt funding'));
            const table=node('table','','pv-projection-table'),head=node('tr');for(const title of ['Year','Capex','Interest','Debt repayment','Debt remaining','Owner cash'])head.append(node('th',title));table.append(head);
            for(const p of calculation.capitalProjections){const row=node('tr');for(const text of [p.year,money(p.capex),money(p.interest),money(p.debtRepayment),money(p.debtClosing),money(p.shareholderCash)])row.append(node('td',String(text)));table.append(row);}section.append(table);el('equations').append(section);
        }
        const s=calculation.snapshot; el('derived').replaceChildren(...[['Annual anchor',date(s.annualAnchorEnd) ?? '—'],['Recent quarters',s.quartersUsed],['Quarter changes',s.growthChangeCount],['Share basis',date(s.shareBasisDate) ?? '—']].map(([key,value]) => node('span',key+': '+value)));
        if(calculation.currencyConversions?.length){const dates=calculation.currencyConversions.map(r=>date(r.lastRateDate)).filter(Boolean);el('derived').append(node('span',`Comparison currency: USD · reporting currency: ${calculation.inputs.reportingCurrency} · ECB rates through ${dates.sort().at(-1)}`));}
        if (!el('panel-equations').hidden && el('calculation-drawer').open) math(el('equations'));
    }
    function renderInputs() {
        el('inputs').replaceChildren(); el('assumptions').replaceChildren();
        for (const a of data.focus.assumptions.filter(a => a.editable && finite(a.numericValue))) {
            const field=node('div','','field'), label=node('label',a.label), input=document.createElement('input'); input.id='pv-input-'+a.assumptionKey; label.htmlFor=input.id;
            const help=node('button','?','pv-help'); help.type='button'; help.dataset.explain='input:'+a.assumptionKey; help.setAttribute('aria-label','Explain '+a.label); label.append(help);
            const divisor=a.unit === 'percent' ? .01 : a.unit === 'USD' && Math.abs(a.numericValue)>=1e9 ? 1e9 : a.unit === 'USD' && Math.abs(a.numericValue)>=1e6 ? 1e6 : 1;
            input.type='number'; input.step='any'; input.dataset.key=a.assumptionKey; input.value=(changes[a.assumptionKey] ?? a.numericValue)/divisor; input.dataset.edited=String(a.assumptionKey in changes); input.setAttribute('aria-describedby',input.id+'-unit pv-errors');
            const unit=node('small',a.unit === 'percent' ? a.assumptionKey==='maximumMarginRecovery'?'Percentage points of margin':a.assumptionKey==='profitabilityRecoveryRatio'?'Percent of eligible-peer profitability gap':'Percent / reporting basis' : a.unit === 'USD' ? divisor === 1e9 ? 'USD · billions' : divisor === 1e6 ? 'USD · millions' : 'USD' : a.unit === 'years' ? 'Years' : 'Formula coefficient / ratio'); unit.id=input.id+'-unit'; field.append(label,input,unit);
            (assumptionKeys.has(a.assumptionKey)?el('assumptions'):el('inputs')).append(field);
            input.addEventListener('input',() => {
                clearTimeout(timer); const version=++requestId, number=Number(input.value);
                if (!input.value.trim() || !finite(number)) { input.setAttribute('aria-invalid','true'); el('errors').textContent='Enter a finite number.'; return; }
                input.removeAttribute('aria-invalid'); const value=number*divisor;
                if (Math.abs(value-a.numericValue)<=1e-12*Math.max(1,Math.abs(a.numericValue))) delete changes[a.assumptionKey]; else changes[a.assumptionKey]=value;
                input.dataset.edited=String(a.assumptionKey in changes); updateInputStatus(); timer=setTimeout(() => scenario(version),250);
            });
        }
        updateInputStatus();
    }
    function updateInputStatus() { const keys=Object.keys(changes), assumptions=keys.filter(k=>assumptionKeys.has(k)).length, reported=keys.length-assumptions; el('assumptions-status').textContent=assumptions ? assumptions+' changed' : 'Defaults'; el('inputs-status').textContent=reported ? reported+' changed' : 'Reported values'; }
    async function scenario(version) {
        if (!Object.keys(changes).length) { current=data.focus; el('errors').textContent=''; renderSummary(current); return; }
        try {
            const response=await fetch(root.dataset.url+'/scenario',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:data.focus.snapshot.reportId,overrides:changes})});
            if (version !== requestId) return;
            if (!response.ok) throw Error(response.status===429 ? 'Your instrument allowance has been reached.' : 'The scenario is outside the permitted formula bounds.');
            const result=await response.json(); if(version !== requestId)return; current=result; el('errors').textContent=''; renderSummary(current);
            // Health comparisons always retain the reported persisted ratios.
        } catch(error) { if(version===requestId)el('errors').textContent=error.message; }
    }
    function fillPeriods() {
        for (const select of [el('period'),el('compare'),health('period')]) {
            select.replaceChildren(); if (select === el('compare')) { const empty=node('option','None'); empty.value=''; select.append(empty); }
            for (const p of data.periods) { const option=node('option',period(p)); option.value=p.reportId; select.append(option); }
            select.value=select===el('compare') ? '' : data.focus.snapshot.reportId; select.disabled=false;
        }
    }
    async function load(report) {
        clearTimeout(timer); const version=++requestId; el('status').textContent='Loading valuation…'; health('status').textContent='Loading comparable ratios…'; el('content').hidden=true; health('content').hidden=true;
        try {
            const response=await fetch(root.dataset.url+(report?'?reportId='+encodeURIComponent(report):'')); if(version!==requestId)return;
            if (!response.ok) throw Error(response.status===404 ? 'Financial data is currently incomplete, so no fair value estimate can be produced yet.' : response.status===429 ? 'Your instrument allowance has been reached.' : 'Financial comparisons are temporarily unavailable.');
            const result=await response.json(); if(version!==requestId)return; data=result; if(data.metricDefinitions?.length)definitions=data.metricDefinitions.map(d=>({key:d.metricKey,name:d.name,group:d.category,preference:d.preference,symbol:d.latexSymbol,priority:d.priority})).sort((a,b)=>a.priority-b.priority); current=data.focus; comparison=null; changes={}; el('errors').textContent=''; fillPeriods(); el('content').hidden=false; renderSummary(current); renderInputs(); renderHealth();
        } catch(error) { if(version===requestId){el('status').textContent=error.message;health('status').textContent=error.message;} }
    }
    function reset(group) { clearTimeout(timer); const version=++requestId; for(const key of Object.keys(changes))if(group==='all'||(group==='assumptions')===assumptionKeys.has(key))delete changes[key]; renderInputs(); el('errors').textContent=''; scenario(version); }
    el('period').addEventListener('change',()=>load(el('period').value)); health('period').addEventListener('change',()=>load(health('period').value));
    el('compare').addEventListener('change',()=>{comparison=data.periods.find(p=>String(p.reportId)===el('compare').value);renderSummary(current);});
    el('reset').addEventListener('click',()=>reset('all')); el('reset-assumptions').addEventListener('click',()=>reset('assumptions')); el('reset-inputs').addEventListener('click',()=>reset('inputs'));
    function tab(which,focus=false) { for(const key of ['bridge','equations']) { const button=el('tab-'+key), selected=key===which; button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;el('panel-'+key).hidden=!selected;if(selected&&focus)button.focus(); } if(which==='equations')math(el('equations')); }
    for (const key of ['bridge','equations']) { el('tab-'+key).addEventListener('click',()=>tab(key)); el('tab-'+key).addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();tab(event.key==='Home'?'bridge':event.key==='End'?'equations':key==='bridge'?'equations':'bridge',true);}}); }
    el('calculation-drawer').addEventListener('toggle',()=>{if(el('calculation-drawer').open&&!el('panel-equations').hidden)math(el('equations'));});
    const symbols={fundingCostCarry:"F_0",debtCostRate:"k_d",debtRateObservation:"k_d^{obs}",growthCapexFadeYears:"T_C",maintenanceCapexFloor:"f_M",debtRepaymentFraction:"q_D",unitActivityGrowth:"g_U",unitMarginRecoveryCap:"\\Delta e_{max}",cfo:"CFO",capex:"CapEx",debtPaydownYears:"T_D",targetNetDebtEbitda:"L_D",debtRefinanceFraction:"r_D",assumedDebtRate:"k_d",profitabilityRecoveryRatio:'\\rho',maximumMarginRecovery:'\\Delta m_{max}',cashConversionCap:'c_{cash}',rAndDNormalizationYears:'L_R',replacementAmortizationRatio:'q_A',resourceRunoffRate:'\\lambda',transactionMargin:'T',transactionOverheadExSbc:'O',rateBase:'RB',allowedRoe:'r_A',regulatedEquityRatio:'q_E',resourceNav:'NAV_R',intangibleAmortization:'A_I',acquiredIprd:'R_A',latestGrowth:'g_L',growthMomentum:'\\Delta g',growthCapture:'c',growthPersistenceYears:'H',growthFadeYears:'F',marginPersistenceYears:'H_m',marginFadeYears:'F_m',growthAccelerationResponse:'a',growthDecelerationResponse:'b',growthDurationSensitivity:'\\eta',rf:'r_f',rp:'p',revenueGrowth:'g_w',forwardDilution:'d',quality:'Q',bookGrowth:'g_B',bookVolatility:'\\sigma_B',revenue:'R',netIncome:'\\mathrm{NI}',fcf:'\\mathrm{FCF}',sbc:'\\mathrm{SBC}',equity:'B',unitVolume:'U',unitIncome:'Ue_0',unitMargin:'e_0',interestExpense:'I',debt:'D',cash:'C',ebitda:'O_{\\mathrm{EBITDA}}'};

    function responsiveExplanation(body){
        body.append(equation('\\Delta g=g_L-\\operatorname{mean}(g_{L-1},g_{L-2}),\\quad s=\\max(-\\Delta g,0)'),
            equation('z=g_w+a\\max(\\Delta g,0)-bs,\\quad g_0=(1+\\max(-0.95,z))^c-1'),
            equation('H_e=\\min(N-1,H e^{-\\eta s}),\\quad F_e=\\min(N-H_e,\\max(1,F/(1+\\eta s))),\\quad u_t=\\operatorname{clamp}((t-H_e)/F_e,0,1)'),
            equation('g_t=\\exp((1-u_t)\\ln(1+g_0)+u_t\\ln(1+g_\\infty))-1'),
            equation('w_t=\\operatorname{clamp}((t-H_m)/F_m,0,1),\\quad m_t=(1-w_t)m_0+w_tm_\\infty,\\quad R_t=R_{t-1}(1+g_t)'),
            node('p',`g_L is the latest reported growth. For quarterly selections, g_w combines up to three observations with latest-to-oldest weights ${data.model.recentWeightLatest} / ${data.model.recentWeightPrevious} / ${data.model.recentWeightOldest}, reweighted when a slot is missing, and annual-anchor weight ${format(data.model.annualWeight,'percent')}. Δg measures acceleration against previous up to two rates. Changing g_L updates both g_w and Δg. Growth capture c is continuous: growth has no upper cap. Positive momentum is amplified by a; slowdown is charged by b and shortens the growth hold and fade through η.`),
            node('p','H and F are assumed growth persistence and fade years. Hₘ and Fₘ control margins independently; slowdown does not mechanically accelerate margin convergence. Hold/fade fit within the forecast horizon; hold is zero when initial growth is at or below terminal growth. The −95% signal floor keeps revenue positive. Mature growth remains below the required return. Annual selections use annual growth/flows and receive half the default hold; one isolated quarter cannot establish a growth trend.'),
            node('p','The cash model charges SBC in dollars; the operating model uses GAAP earnings already after SBC, tax and funding. Their arithmetic midpoint is per diluted listed share. Cash and earnings conversion follow the displayed margin paths; this assumes the business can fund the projected scale at those margins. Unlike perpetual high growth in Gordon valuation, the elevated rate lasts only for the explicit hold and fade.'));
    }
    const metricSymbols={pe:'P/E=MC/\\mathrm{NI}',price_nav:'P/NAV=MC/B',ev_revenue:'EV/R',net_debt_ebitda:'(D-C)/O_{\\mathrm{EBITDA}}',sbc_revenue:'\\mathrm{SBC}/R',fcf_operating_income:'\\mathrm{FCF}/O',cash_quality:'q=\\mathrm{CFO}/\\mathrm{NI}',operating_margin:'O/R',net_margin:'\\mathrm{NI}/R',roe:'\\mathrm{NI}/B',cost_of_debt:'k_d^{obs}',dilution:'d',growth:'g_{obs}',gross_margin:'G/R',research_revenue:'\\mathrm{R\\&D}/R',inventory_days:'365\\,\\overline{Inv}/COGS',debt_assets:'D/A',equity_assets:'B/A',cash_assets:'C/A',asset_turnover:'R/A'};
    const variables=[['S','Split-normalised diluted listed shares. Known security/ADR claim adjustments are applied by the worker.'],['R, U','Annual revenue or the coherent activity volume used for the selected sector model.'],['m, e','Shareholder cash margin, or after-funding, after-tax shareholder earnings per activity dollar.'],['Q','Cash earnings quality, bounded between 0.25 and 1; financial-institution models use their funding and earnings basis.'],['B','Common book equity or NAV, already net of debt and other liabilities.'],['h, σB, λ','Configured asset haircut, observed book volatility, and its haircut weight.'],['SBC, T','Annual stock compensation and the configured reserve / asset-realisation horizon. Cash-based claims charge SBC explicitly; GAAP common earnings already expense it.'],['k, d','Required return and additional dilution beyond stock compensation already charged. Reported interest is already included in common earnings and cash flow.'],['N, g∞','Forecast years and terminal growth. Terminal growth remains at least 0.5 percentage points below the discount rate.'],['gB, ROE','Bounded book growth and after-funding return on common equity. Terminal ROE is independent of the risk-free rate.']];
    scope.addEventListener('click',event=>{
        const button=event.target.closest('button[data-explain]'); if(!button||!data)return;
        const kind=button.dataset.explain, body=el('dialog-body'); body.replaceChildren();
        if(kind.startsWith('metric:')) {
            const key=kind.slice(7), definition=definitions.find(d=>d.key===key), row=ratio(data.focus,key), band=bandFor(key); el('dialog-title').textContent=definition.name;
            body.append(equation(definition.symbol || metricSymbols[key] || key),node('p',row?.description??'Reported comparable ratio.'),node('p','Peer averages include available mapped peers only; the focused company is excluded. Green means a shareholder-favorable difference according to this metric’s preference.'));
            if(band)body.append(node('p',`Preference: ${band.preference}. Sector band boundaries: ${[band.badWeak,band.weakAverage,band.averageGood,band.goodExcellent].map(v=>format(v,row?.unit)).join(' · ')}.`));
        } else if(kind.startsWith('input:')) {
            const input=data.focus.assumptions.find(a=>a.assumptionKey===kind.slice(6));el('dialog-title').textContent=input.label;body.append(equation(input.assumptionKey==='revenueGrowth'&&data.model.growthMethod!=='semiconductor_responsive'?'g_0':symbols[input.assumptionKey] || input.assumptionKey),node('p',input.description));if(data.model.growthMethod==='semiconductor_responsive'&&['latestGrowth','growthMomentum','growthCapture','growthPersistenceYears','growthFadeYears','marginPersistenceYears','marginFadeYears','growthAccelerationResponse','growthDecelerationResponse','growthDurationSensitivity','revenueGrowth'].includes(input.assumptionKey))responsiveExplanation(body);body.append(equation(current.snapshot.baseFormula),equation(current.snapshot.unitFormula));
        } else if(kind==='peers') {
            el('dialog-title').textContent='Why these peers?';
            const groups=new Map();for(const member of companies()){const sector=member.snapshot.groupName || data.model.name;const names=groups.get(sector)||[];names.push(member.snapshot.tickerSymbol);groups.set(sector,names);}
            for(const [sector,names] of groups)body.append(node('p',`${names.join(', ')} belong to ${sector}.`));
            body.append(node('p','Their reported business and sector metrics provide the comparison shown here. Each ratio uses the same definition; the peer average excludes the focused company.'));

        } else {
            el('dialog-title').textContent=kind==='cash'?el('cash-name').textContent:kind==='economics'?el('econ-name').textContent:'Model assumptions and equations';
            body.append(equation(kind==='cash'?'V_B':kind==='economics'?'V_U':kind==='rate'?'k':'V=(V_B+V_U)/2'),node('p',data.model.description),node('p',kind==='economics'?data.model.unitDescription:data.model.baseDescription),equation(current.snapshot.baseFormula),equation(current.snapshot.unitFormula));
            const asset=data.model.baseModelCode==='asset_book', bank=['bank_residual','finance_owner','bdc_nav','mortgage_nav','utility_ratebase'].includes(data.model.baseModelCode);
            let applicable=asset?variables.filter(v=>['S','B','h, σB, λ','SBC, T','k, d'].includes(v[0])).concat([['N','Book-growth projection years.'],['g_B','Bounded growth of the net common book claim.']]):variables.filter(v=>['S','R, U','m, e','k, d'].includes(v[0]));
            if(!asset){
                applicable.push(finite(current.snapshot.initialGrowth)?variables.find(v=>v[0]==='N, g∞'):['N','Explicit forecast years; activity stays constant and the terminal cash flow has no growth uplift.']);
                if(data.focus.assumptions.some(a=>a.assumptionKey==='quality'))applicable.push(variables.find(v=>v[0]==='Q'));
                if(bank)applicable.push(variables.find(v=>v[0]==='B'),variables.find(v=>v[0]==='gB, ROE'));
                if(finite(current.inputs.fcf)&&finite(current.inputs.sbc)&&!data.model.isFinancial)applicable.push(['SBC','Reported annual stock compensation is charged against cash flow; it is not also deducted from GAAP common earnings.']);
            }
            const list=node('dl');for(const [variable,description] of applicable)list.append((()=>{const term=node('dt');term.append(inline(variable.replaceAll('σB','\\sigma_B').replaceAll('gB','g_B').replaceAll('g∞','g_\\infty')));return term;})(),node('dd',description));body.append(list);
            if(!finite(current.snapshot.initialGrowth)&&!asset)body.append(node('p','Activity is held constant because a suitable growth series is unavailable. No terminal growth uplift is applied.'));
            if(data.model.growthMethod==='semiconductor_responsive'&&finite(current.snapshot.initialGrowth))responsiveExplanation(body);
            else if(finite(current.snapshot.initialGrowth))body.append(equation('g_\\infty=\\min(g_\\infty^{cfg},\\max(0,g_0),k-0.005)'),equation('g_t=g_\\infty+(g_0-g_\\infty)\\max(0,1-t/F),\\quad F=\\max(1,F_0/(1+\\alpha\\max(0,\\Delta g_{slowdown})))'),equation('w_t=\\min(1,t/F),\\quad m_t=(1-w_t)m_0+w_tm_\\infty,\\quad R_t=R_{t-1}(1+g_t)'));
            body.append(node('p',`Forecast years: ${data.model.forecastYears} years; ${data.model.growthMethod==='semiconductor_responsive'?'growth and margin timing are independent':`fade F₀: ${data.model.growthFadeYears} years; slowdown sensitivity α: ${data.model.slowdownSensitivity}`}; annual-anchor weight: ${format(data.model.annualWeight,'percent')}; peer-margin weight: ${format(data.model.peerWeight,'percent')}; terminal growth ceiling: ${finite(current.snapshot.initialGrowth)?format(Math.min(data.model.terminalGrowth,Math.max(0,current.snapshot.initialGrowth),current.snapshot.requiredReturn-.005),'percent'):'no growth uplift'}.`),node('p','Unlike constant-growth Gordon valuation, the explicit forecast allows growth and margins to fade toward observed history and comparable peers. Observed growth averages available reported rates or matched-year observations and uses an annual anchor when available. The growth policy and enabled ceiling are declared by the selected model; disabled ceilings do not limit observed upside growth. A single quarter is never extrapolated. A zero value remains in the midpoint; a missing model remains unavailable.'));
            for(const input of data.focus.assumptions){const text=node('p',input.label+' · ');text.append(inline(symbols[input.assumptionKey] || input.assumptionKey),document.createTextNode(': '+input.description));body.append(text);};
        }
        if(kind!=='peers'&&!kind.startsWith('metric:')){
            body.append(equation('CapEx_t=m_MR_t+G_0\\max(0,1-(t-1)/T_C)'),node('p','Current investment is fully represented in the first forecast year. Maintenance spending scales with revenue and remains in terminal cash; elevated growth investment fades over the chosen cycle and can be outgrown. Only the configured share of excess debt is voluntarily repaid; refinanced debt continues paying interest.'),equation('C_t^{owner}=C_t^{preI}-CapEx_t-SBC_t-(I_t+F_t)(1-\\tau)-P_t'),equation('F_t=F_0R_t/R_0'),equation('I_t=k_dD_{t-1},\\quad D_t=D_{t-1}-P_t'),node('p','CapEx is positive capital spending. I is projected debt interest; operating cash is first reconciled before that interest so it is charged once. P is principal repaid from shareholder cash. Remaining debt continues to carry interest in terminal cash. F is a separately retained funding-cost assumption when financing expense cannot reliably be assigned to borrowing exposure; it prevents reported costs disappearing merely because the yield is unavailable. Common-book models already include debt liabilities and retain growth capital; incremental capital spending is reconciled separately.'));

            body.append(equation('m_\\infty=m_{own}+\\min(\\rho\\max(m_{peer}-m_{own},0),\\Delta m_{max})+\\rho\\min(m_{peer}-m_{own},0)'),node('p','ρ is the configured peer profitability recovery weight; Δm_max caps the upward margin change. Cash margins use after-SBC cash peers, and earnings margins use comparable earnings peers. Missing peers leave the own-company path unchanged.'));
            if(data.model.unitModelCode==='bank_distributable'||data.model.unitModelCode==='utility_distributable')body.append(equation('D_t=B_{t-1}(ROE_t-g^B_t),\\quad B_t=B_{t-1}(1+g^B_t)'),node('p','Both models retain the common capital required for book growth before distributing earnings. Common and tangible-common return denominators are matched.'));
            if(data.model.baseModelCode==='airline_cash')body.append(equation('C_0=\\min(\\mathrm{FCF}-\\mathrm{SBC},c_{cash}\\max(\\mathrm{NI},0))'),node('p','c_cash limits cash conversion to reported earnings capacity, reducing the effect of unusually low aircraft investment or temporary working-capital releases. This is a configurable sustainability assumption.'));
            if(data.model.unitModelCode==='franchise_earnings')body.append(equation('E_F=\\mathrm{NI}+(1-\\tau)[R_A(1-1/L_R)+A_I(1-q_A)]'),node('p','Only reported acquired R&D and acquired-intangible amortization are normalized. L_R retains an annual replacement charge, q_A retains an amortization replacement reserve. Recurring R&D, interest and GAAP SBC remain charged. No unreported pipeline revenue is forecast.'));
            if(data.model.unitModelCode==='bnpl_unit')body.append(equation('e_0=NI_U/U_0'),node('p','NI_U and GMV cover the same annual or multiple-quarter observations. GAAP common earnings already charge funding, credit losses, SBC and tax. Transaction margin / GMV is a separate operating KPI before central overhead. The base follows reported revenue growth; GMV remains flat when its own growth observation is unavailable. Peer convergence is partial and has a separate cap per GMV dollar.'));
            if(data.model.unitModelCode==='transaction_owner')body.append(equation('E_T=(T-O-\\mathrm{SBC})(1-\\tau)'),node('p','T is reported transaction margin after transaction funding/credit costs. O is matched non-transaction overhead before SBC. All terms must cover the same periods; missing terms prevent this model from producing an estimate.'));

            const fundingRisk=!data.model.isFinancial||data.model.baseModelCode==='asset_book';
            const debtRate=fundingRisk&&finite(current.inputs.debtCostRate)&&current.inputs.debt>0;
            const leverage=fundingRisk&&finite(current.inputs.debt)&&finite(current.inputs.cash)&&current.inputs.ebitda>0;
            body.append(equation('k=r_f+p+s'+(leverage?'+\\pi_L':'')+(debtRate?'+\\pi_D,\\quad k_d= k_d^{forward},\\quad \\pi_D=w_D\\max(0,k_d-k_{d,ref})':'')));

            if(debtRate)body.append(equation('k_d^{obs}=\\frac{\\sum_j I_j}{\\sum_j \\bar D_j\\Delta t_j/365.25},\\quad \\bar D_j=(D_{j,0}+D_{j,1})/2'),node('p',current.inputs.debtRateMethod+'; historical expensed interest stays in reported cash/earnings. The rate uses an issuer-weighted borrowing observation, matching-period exposure, or an explicitly configured assumption.')) ;
            if(finite(data.focus.inputs.interestExpense)&&data.model.baseModelCode!=='asset_book')body.append(equation('C_{fund}=I(1-\\tau)'),equation('\\tau='+Number(current.inputs.taxRate).toFixed(4)),node('p','I is reported annual interest expense. The effective tax rate τ is held at the selected reported/configured tax basis for this funding scenario. Funding is already included in earnings; the bridge isolates that effect without a second deduction.'));
            if(data.model.fundingTreatment!=='levered_cash'&&['cash_dcf','property_cash','royalty_cash'].includes(data.model.baseModelCode)&&data.model.unitModelCode!=='franchise_earnings')body.append(equation(finite(current.inputs.fcf) && finite(current.inputs.sbc) && !data.model.isFinancial ? 'm_0=(\\mathrm{FCF}-\\mathrm{SBC})/R,\\quad e_0=\\mathrm{NI}/U' : 'm_0=\\mathrm{NI}/R,\\quad e_0=\\mathrm{NI}/U'));
            if(data.focus.assumptions.some(a=>a.assumptionKey==='quality'))body.append(equation('q=\\mathrm{CFO}/\\mathrm{NI},\\quad Q=\\operatorname{clamp}(q,0.25,1)'));
        }
        el('dialog').showModal(); math(body);
    });
    el('dialog-close').addEventListener('click',()=>el('dialog').close());
    load();
})();
