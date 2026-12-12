'use strict';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const count=(xs,fn)=>xs.filter(fn).length;
const label={overview:'生产总览',relay:'接力任务',review:'人工回传',data:'数据管理',todo:'待办',hold:'暂缓',done:'完成',na:'北美',eu:'欧洲',Q:'合格',C:'候选',S:'剔除'};
const pill=(v,a=false)=>'<span class="pill '+(a?'amber':'')+'">'+esc(v)+'</span>';
const options=(obj,k)=>Object.entries(obj).map(([v,t])=>'<button class="'+(k===v?'on':'')+'" data-value="'+esc(v)+'">'+esc(t)+'</button>').join('');
let timer;
function say(t){$('msg').hidden=false;$('msg').textContent=t;clearTimeout(timer);timer=setTimeout(()=>$('msg').hidden=true,5000)}
async function copy(t){try{await navigator.clipboard.writeText(t);say('已复制')}catch{prompt('复制以下内容',t)}}
function csv(name,rows){
  const lines=rows.map(row=>row.map(v=>'"'+String(v??'').replace(/^(?=\s*[=+@-])/,"'").replaceAll('"','""')+'"').join(','));
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
  a.download=name+'_'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function aggregate(cs,tasks){
  const stats={},contact={},countries=new Map(),reasons=new Map();
  const buckets=['A','B','C'],quals=['Q','C','S'],combined=buckets.map(g=>quals.map(q=>count(cs,c=>c.original===g&&c.qual===q)));
  for(const market of ['na','eu']){
    const arr=cs.filter(c=>c.market===market);
    stats[market]={total:arr.length};
    for(const q of quals)stats[market][q.toLowerCase()]=count(arr,c=>c.qual===q);
    contact[market]={total:arr.length};
    ['email','contact','title','site','phone'].forEach((k,i)=>contact[market][k]=count(arr,c=>c.fields[i]));
  }
  function inc(map,name,m){if(!map.has(name))map.set(name,{name,na:0,eu:0,total:0});const row=map.get(name);row[m]++;row.total++}
  for(const c of cs){inc(countries,c.country||'未知',c.market);if(c.reason)inc(reasons,c.reason,c.market)}
  const ranked=m=>[...m.values()].sort((a,b)=>b.total-a.total);
  const byState=Object.fromEntries(['todo','hold','done'].map(k=>[k,count(tasks,t=>t.state===k)]));
  return {stats,relay:{byState},analysis:{contact,countries:ranked(countries),risks:{reasons:ranked(reasons)},matrix:{buckets,quals,combined}}};
}
function analysisCSV(d){
  const rows=[['图表','维度','系列','数值','单位']];
  for(const m of ['na','eu']){
    for(const q of ['Q','C','S'])rows.push(['市场资格',label[m],label[q],d.stats[m][q.toLowerCase()],'家']);
    for(const [k,n] of Object.entries({email:'公开邮箱',contact:'联系人',site:'官网',phone:'电话',title:'职位'}))rows.push(['联系方式',label[m],n,(d.analysis.contact[m][k]*100/(d.stats[m].total||1)).toFixed(1),'%']);
    for(const [k,list] of [['国别',d.analysis.countries],['剔除原因',d.analysis.risks.reasons]])for(const r of list)rows.push([k,r.name,label[m],r[m],'家']);
  }
  const a=d.analysis.matrix;
  a.buckets.forEach((g,i)=>a.quals.forEach((q,j)=>rows.push(['优先级矩阵',g,label[q],a.combined[i][j],'家'])));
  for(const [k,n] of Object.entries(d.relay.byState))rows.push(['接力',label[k],'全部',n,'项']);
  csv('六图数据',rows);
}

let data,cs,tasks,reviews,map,chartLoaded=false,view='',gap='',page=1,state='',reviewType='';
function focus(dd,from){
  const c=map.get(dd);
  if(!c)return '';
  return '<a href="/focus.html?market='+c.market+'&amp;dd='+encodeURIComponent(dd)+'&amp;from='+from+(from==='overview'?'&amp;minGap='+$('threshold').value+'&amp;gap='+encodeURIComponent(gap)+'&amp;find='+encodeURIComponent($('query').value):'')+'">核查 ↗</a>';
}
function show(){
  view=location.hash.slice(1);
  if(!['relay','review','data'].includes(view))view='overview';
  $('title').textContent=label[view];
  document.querySelectorAll('main>section').forEach(el=>el.hidden=el.id!==view);
  document.querySelectorAll('.hubnav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+view));
  if(view==='overview'&&!chartLoaded){
    chartLoaded=true;
    const script=document.createElement('script');script.src='/charts.js';document.body.append(script);
  }
  window.dispatchEvent(new Event('resize'));window.scrollTo(0,0);
}
function renderGaps(){
  const min=Math.min(100,Math.max(0,Number($('threshold').value)));
  const term=$('query').value.trim().toLowerCase();
  let pool=cs.filter(c=>c.qual==='Q'&&c.score>=min&&c.gaps.length&&(!$('area').value||c.market===$('area').value)&&[c.dd,c.company,c.country].join(' ').toLowerCase().includes(term));
  const picks={'':'全部 '+pool.length};
  for(const k of ['采购路径','商品','邮箱'])picks[k]=k+' '+count(pool,c=>c.gaps.includes(k));
  $('picks').innerHTML=options(picks,gap);
  pool=pool.filter(c=>!gap||c.gaps.includes(gap)).sort((a,b)=>b.score-a.score||b.gaps.length-a.gaps.length||a.dd.localeCompare(b.dd));
  const max=Math.max(1,Math.ceil(pool.length/6));page=Math.min(page,max);
  $('gaps').innerHTML=pool.slice((page-1)*6,page*6).map(c=>'<div class="row"><div><b>'+esc(c.company)+'</b><br><small>'+esc(c.dd+' · '+c.country+' · '+c.priority)+'</small></div><div>'+c.gaps.map(g=>pill(g,true)).join(' ')+'</div><strong title="'+(c.manual?'人工分':'建议分')+'">'+c.score+'</strong>'+focus(c.dd,'overview')+'</div>').join('')||'<p>当前条件没有待补证客户</p>';
  $('page').textContent=page+' / '+max+' 页 · '+pool.length+' 家';$('prev').disabled=page<=1;$('next').disabled=page>=max;
  $('gapExport').onclick=()=>csv('高分补证',[['正式编号','公司','地区','正式优先级','分数','分数来源','待核查'],...pool.map(c=>[c.dd,c.company,c.country,c.priority,c.score,c.manual?'人工':'建议',c.gaps.join('、')])]);
  sessionStorage.setItem('gapView',JSON.stringify([gap,page,$('area').value,$('query').value]));
}
function renderTasks(){
  const opts={'':'全部 '+tasks.length};
  for(const k of ['todo','hold','done'])opts[k]=label[k]+' '+count(tasks,t=>t.state===k);
  $('states').innerHTML=options(opts,state);
  const term=$('searchTask').value.trim().toLowerCase();
  const list=tasks.filter(t=>(!state||t.state===state)&&(!$('riskType').value||t.oldRisk===$('riskType').value)&&(!$('region').value||($('region').value==='pilot'?t.id.startsWith('pilot'):t.id.toLowerCase().startsWith($('region').value)))&&
    (!$('grade').value||t.grade===$('grade').value)&&(!$('prod').checked||t.dd)&&(!$('risk').checked||t.risk)&&(!$('applied').checked||t.production_applied)&&
    [t.company,t.dd,t.id,t.next,t.evidence,t.risk,t.oldNote].join(' ').toLowerCase().includes(term));
  const sort=$('order').value;
  if(sort==='id')list.sort((a,b)=>a.id.localeCompare(b.id));
  if(sort==='grade')list.sort((a,b)=>['A','B','C','候选','试跑','剔除'].indexOf(a.grade)-['A','B','C','候选','试跑','剔除'].indexOf(b.grade));
  if(sort==='risk')list.sort((a,b)=>Number(!!b.risk)-Number(!!a.risk));
  sessionStorage.setItem('taskView',JSON.stringify([state,...['searchTask','region','grade','risk','prod','applied','riskType','order'].map(k=>$(k).type==='checkbox'?$(k).checked:$(k).value)]));
  $('amount').textContent='筛选结果 '+list.length+' 项 · 已入库 '+count(list,t=>t.dd)+' · 本批已写入 '+count(list,t=>t.production_applied);
  $('cards').innerHTML=list.map(t=>{
    const urls=[...new Set((t.evidence||'').match(/https?:\/\/[^\s|<>"，。；、]+/g)||[])];
    return '<details><summary>'+pill(label[t.state],t.state==='hold')+'<code>'+esc(t.id)+'</code><b>'+esc(t.company)+'</b>'+pill(t.grade)+' '+pill(t.dd||'未入库')+'</summary><p>'+esc(t.next)+'</p><small>'+esc([t.risk,...t.missing,t.followup,t.oldNote?'历史备注（第2版） '+t.oldNote:''].filter(Boolean).join(' · '))+'</small><pre>'+esc(t.evidence)+'</pre><div class="tools">'+urls.map((url,i)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">来源 '+(i+1)+' ↗</a>').join(' ')+focus(t.dd,'relay')+'<button data-copy="'+esc(t.id)+'">复制给主控</button></div></details>';
  }).join('')||'<article>当前筛选无任务</article>';
  $('taskExport').onclick=()=>csv('接力看板',[['序号','ID','公司','区域','分级','资格','状态','风险','缺失项','下一步','主表跟进状态','入库编号','证据','本批已写入','历史备注（第2版）'],...list.map(t=>[tasks.indexOf(t)+1,t.id,t.company,t.id.startsWith('pilot')?'欧洲试跑':label[t.id.slice(0,2).toLowerCase()],t.grade,label[t.qual]||'试跑',label[t.state],t.risk,t.missing.join(' / '),t.next,t.followup,t.dd,t.evidence,t.production_applied?'是':'否',t.oldNote])]);
}
function status(r){return !r.decision?'待确认':r.decision.确认结论.includes('暂缓')?'暂缓':r.decision.确认结论.startsWith('通过')?'待主控写表':'保留原值'}
function renderReview(){
  const opts={'':'全部 '+reviews.length};
  for(const s of ['待确认','暂缓','待主控写表','保留原值'])opts[s]=s+' '+count(reviews,r=>status(r)===s);
  $('reviewCounts').innerHTML=options(opts,reviewType);
  $('decisions').innerHTML=reviews.filter(r=>!reviewType||status(r)===reviewType).map(r=>{
    const d=r.decision,o=r.ov,orig=o.original;
    return '<details><summary>'+pill(status(r),!d||status(r)==='暂缓')+'<code>'+esc(r.dd)+'</code><b>'+esc(r.company)+'</b>'+esc(orig.grade+' → '+(o.grade||'不变')+' · '+orig.suggest_total+' → '+o.total+' 分')+'</summary>'+
      '<p>'+esc('正式资格 '+label[r.qual]+' · '+(o.status==='dropped'?'已弃用':'正常')+' · '+(o.note||'无备注'))+'</p>'+focus(r.dd,'review')+
      (d?'<p>'+esc([d.确认结论,d.确认人,d.确认时间,d.归档].join(' · '))+'</p><pre>'+esc(d.依据+'\n'+d.来源)+'</pre>':'')+
      '<details><summary>'+(d?'追加复核记录':'填写确认清单')+'</summary><form data-id="'+esc(r.id)+'">'+
      '<label>确认人<input required name="person" maxlength="70" value="'+esc(localStorage.getItem('reviewer')||'')+'"></label>'+
      '<label>处理决定 <select required name="decision"><option value="">请选择</option><option>暂缓</option><option>保留原值</option><option>通过，待主控写表</option></select></label>'+
      '<label>确认依据<textarea name="basis" required maxlength="1500"></textarea></label><label>来源链接或证据文件<input name="source" required maxlength="1500"></label>'+
      '<button class="on" '+(data.errors.length?'disabled':'')+'>归档并保存确认</button> <small>仅保存清单，正式表不变</small></form></details></details>';
  }).join('')||'<article>暂无记录</article>';
}
async function submit(e){
  e.preventDefault();const form=e.target,r=reviews.find(x=>x.id===form.dataset.id),b=form.querySelector('button');
  const fields=Object.fromEntries(new FormData(form));
  b.disabled=true;
  try{
    const res=await fetch('/api/confirm',{method:'POST',headers:{'X-Board':'local','Content-Type':'application/json'},body:JSON.stringify({...fields,id:r.id,dd:r.dd,updatedAt:r.ov.updatedAt,previous:r.decision?.确认时间||''})});
    const result=await res.json();if(!res.ok)throw Error(result.error);
    localStorage.setItem('reviewer',fields.person);
    location.reload();
  }catch(err){say(err.message);b.disabled=false}
}
function bind(){
  $('threshold').value=localStorage.getItem('minimum')??75;
  const ts=JSON.parse(sessionStorage.getItem('taskView')||'null');
  if(ts){state=ts.shift();['searchTask','region','grade','risk','prod','applied','riskType','order'].forEach((k,i)=>$(k).type==='checkbox'?$(k).checked=ts[i]:$(k).value=ts[i])}
  const saved=JSON.parse(sessionStorage.getItem('gapView')||'null');
  if(saved)[gap,page,$('area').value,$('query').value]=saved;
  $('threshold').onchange=()=>{$('threshold').value=Math.max(0,Math.min(100,Number($('threshold').value)));localStorage.setItem('minimum',$('threshold').value);page=1;renderGaps()};
  $('picks').onclick=e=>{if(e.target.matches('button')){gap=e.target.dataset.value;page=1;renderGaps()}};
  $('area').onchange=$('query').oninput=()=>{page=1;renderGaps()};
  $('prev').onclick=()=>{page--;renderGaps()};$('next').onclick=()=>{page++;renderGaps()};
  $('states').onclick=e=>{if(e.target.matches('button')){state=e.target.dataset.value;renderTasks()}};
  $('filters').oninput=renderTasks;
  $('pending').onclick=e=>{
    const k=e.target.closest('a')?.dataset.filter;
    if(!k)return;
    if(['todo','hold'].includes(k)){$('reset').click();state=k;renderTasks()}
    else{reviewType=k;renderReview()}
  };
  $('reset').onclick=()=>{state='';$('filters').querySelectorAll('input,select').forEach(x=>x.type==='checkbox'?x.checked=false:x.value='');renderTasks()};
  $('cards').onclick=e=>{if(!e.target.dataset.copy)return;const t=tasks.find(x=>x.id===e.target.dataset.copy);copy([data.version,t.id+' '+t.company,label[t.state],t.next,t.evidence,'仅补证，先查重，不自动写表或发信。'].join('\n'))};
  $('reviewCounts').onclick=e=>{if(e.target.matches('button')){reviewType=e.target.dataset.value;renderReview()}};
  $('decisions').onsubmit=submit;
  $('decisionExport').onclick=()=>{
    const keys=['确认人','确认时间','公司ID','看板ID','公司','主表原值到回传建议','确认结论','依据','来源','生产回写','归档'];
    csv('当前回传确认清单',[keys,...reviews.filter(r=>r.decision).map(r=>keys.map(k=>r.decision[k]))]);
  };
  $('analysisExport').onclick=()=>analysisCSV(window.KANBAN_DATA);
  $('summaryCopy').onclick=()=>copy($('summary').textContent);
  window.onhashchange=show;
  setInterval(async()=>{
    try{
      const res=await fetch('/api/meta');if(!res.ok)throw Error();
      const m=await res.json();
      if(m.errors?.length)$('warning').textContent='整批暂停评分 · '+m.errors.join(' ');
      else if(m.lead.revision!==data.lead.revision||m.lead.lead!==data.lead.lead||m.edited!==data.edited){
        if(document.querySelector('form input:valid,form textarea:valid'))$('warning').textContent='数据已更新，请先保留未提交内容再刷新。';
        else location.reload();
      }
    }catch{$('warning').textContent='无法连接本地服务，请重新启动工作台。'}
  },60000);
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
}
async function init(){
  const res=await fetch('/api/hub');if(!res.ok)throw Error('请检查服务状态');
  data=await res.json();cs=data.customers;reviews=data.reviewData.rows;map=new Map(cs.map(c=>[c.dd,c]));
  const past=await (await fetch('/relay-history.json')).json();
  for(const t of data.tasks){
    const prior=past.find(p=>p.id===t.id&&p.company===t.company);
    if(!prior)continue;
    t.oldRisk=prior.risk;
    if(prior.risk)t.risk=[t.risk,'历史风险（第2版） '+prior.risk].filter(Boolean).join(' · ');
    t.oldNote=prior.note;
    for(const url of prior.ev||[])if(!t.evidence.includes(url))t.evidence+=' | 历史来源 '+url;
  }
  for(const k of new Set(data.tasks.map(t=>t.oldRisk).filter(Boolean)))$('riskType').add(new Option(k,k));
  tasks=data.tasks.sort((a,b)=>['todo','hold','done'].indexOf(a.state)-['todo','hold','done'].indexOf(b.state));
  const d=window.KANBAN_DATA=aggregate(cs,tasks),s=d.stats,st=d.relay.byState;
  $('snapshot').textContent=data.lead.lead+' · 第 '+data.lead.revision+' 版  /  本地读取 '+new Date().toLocaleString('zh-CN');
  $('warning').textContent=data.errors.length?'整批暂停评分和确认，等待主控核对。'+data.errors.join(' · '):'';
  const last=map.get(localStorage.getItem('lastDD'));
  if(last){$('resume').hidden=false;$('resume').textContent='继续核查 '+last.dd;$('resume').href='/focus.html?market='+last.market+'&dd='+last.dd}
  $('stats').innerHTML=Object.entries({total:'正式客户',q:'合格买家',c:'候选客户',s:'已剔除'}).map(([k,t])=>'<article>'+t+'<b>'+(s.na[k]+s.eu[k]).toLocaleString()+'</b><small>北美 '+s.na[k]+' · 欧洲 '+s.eu[k]+'</small></article>').join('');
  const n=count(reviews,r=>!r.decision);
  $('pending').innerHTML='<h2>待处理事项</h2>'+[['review','人工回传待确认',n],['review','待主控写表',count(reviews,r=>status(r)==='待主控写表')],['relay','接力待办',st.todo],['relay','暂缓 · 等新证据',st.hold]].map(([v,t,k])=>'<a class="row" data-filter="'+({'人工回传待确认':'待确认','待主控写表':'待主控写表','接力待办':'todo','暂缓 · 等新证据':'hold'}[t])+'" href="#'+v+'">'+t+'<b>'+k+' ↗</b></a>').join('')+'<p>接力完成 '+st.done+' 项 · 试跑未入库 '+count(tasks,t=>!t.dd)+' 项</p>';
  $('quality').innerHTML='<h2>数据状态</h2><p>'+esc(data.version)+'</p>'+pill(data.errors.length?'整批暂停':'编号与版本校验通过',data.errors.length)+'<p>'+esc(data.checks.map(x=>x.label+' '+x.ver).join(' · '))+'</p><a href="#data">检查版本与归档 ↗</a>';
  $('checks').innerHTML='<h2>本地数据源</h2>'+data.checks.map(c=>'<div class="row"><div>'+esc(c.filename)+' · '+c.rows+' 家<br><code>'+esc(c.sha)+'</code></div>'+pill(c.ok?'SHA-256 一致':'需核对',!c.ok)+'</div>').join('')+'<p>修改 JSON 后请重启工作台。</p>';
  $('archives').innerHTML='<h2>回传归档</h2>'+data.reviewData.versions.map(v=>'<p>'+esc(v.tag)+' · '+v.overrides+' 项 · '+v.logEntries+' 条日志 · 三份原始文件哈希通过</p>').join('');
  $('summary').textContent=[data.lead.lead+' '+data.lead.revision+' · '+data.version,...['na','eu'].map(m=>label[m]+' '+s[m].total+' 家，合格 '+s[m].q+'，候选 '+s[m].c+'，剔除 '+s[m].s),data.checks.map(x=>x.label+' '+x.ver).join(' · '),'接力待办 '+st.todo+'，暂缓 '+st.hold+'，完成 '+st.done,'回传待确认 '+n+'，数据异常 '+data.errors.length,...tasks.filter(t=>t.state==='todo').map(t=>t.id+' '+t.next)].join('\n');
  bind();renderGaps();renderTasks();renderReview();show();
}
init().catch(e=>$('warning').textContent='加载失败，请刷新。'+e.message);
