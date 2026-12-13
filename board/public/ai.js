'use strict';
const el = id => document.getElementById(id);
const plans = [
  ['广度快速',30,'跨地区发现新商家，先去重再初筛。','列出官网、地区、相关商品线索和待核项，仅作研究候选。','M2 6h7m5 0h7m5 0h7M2 15h7m5 0h7m5 0h7M2 24h7m5 0h7m5 0h7'],
  ['精准筛选',20,'逐家核实在售产品和公开商务邮箱。','逐家提供在售独立 SKU、商品页、公开商务邮箱及来源、重复和竞争风险，列出资格建议。','M3 5h30L21 17v8l-6 3V17Z'],
  ['垂直深入',5,'深挖细分买家，追踪采购联系路径。','在精准筛选基础上核实经营主体、产品组合、品牌和采购路径，区分采购部门、具名联系人与客服，列出证据缺口及优先顺序。','M28 14a11 11 0 1 1-22 0 11 11 0 1 1 22 0M25 22l7 7M12 14h10m-5-5v10']
];
const fields = [
  ['market','国家 / 地区','先从哪个国家或地区开始？','例如 德国北威州',['美国','加拿大','德国','荷兰']],
  ['buyer','客户类型','优先找哪类商家？','例如 独立园艺中心',['园艺中心','圣诞专门店','家居零售商']],
  ['product','产品 / 关键词','需要看到哪些在售商品？','例如 户外圣诞灯串',['节日灯串','发光小树','发光枝条']],
  ['count','目标数量（1–30）','希望找到多少家客户？','1–30', [5,10,20,30]],
  ['notes','获客目标（自然语言）','这次最想找到什么样的客户？','例如 找有自营网店的德国园艺连锁，优先核实采购渠道。',[]],
  ['industry','行业 / 场景','面向哪个行业或使用场景？','例如 户外圣诞布置',[]],
  ['exclude','排除关键词','哪些商家需要排除？','例如 纯安装服务、永久照明',[]],
 ];
const order=[4,2,0,5,1,6,3];
const limits=[200,200,300,0,500,200,200];
const breadthOptions=[
  ['地理覆盖',['指定地点','指定范围内主要城市','指定范围内城市及周边县镇']],
  ['关键词扩展',['指定关键词','补充当地语言同义词','增加节庆、规格及场景长尾词']],
  ['客户类型扩展',['只找指定类型','含同一类型的其他称谓','补充相邻零售业态，单列结果']],
  ['发现渠道',['官网定向搜索','增加商家及品牌门店目录','增加协会、展会和地区目录']]
];
const form = el('brief');
let step = -1,customCount=false,lastPlan=1;
plans.forEach(([title,n,desc,,icon],i)=>{
  const label=document.createElement('label');
  label.innerHTML='<input type="radio" name="plan" value="'+i+'" '+(i===1?'checked':'')+'>'+
    '<svg width="36" height="32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="'+icon+'"/></svg>'+
    '<strong>'+title+'</strong><small>默认 '+n+' 家</small><p>'+desc+'</p>';
  label.querySelector('input').onchange=()=>{
    lastPlan=i;
    if(!customCount)el('count').value=n;
    configure(defaults[i]);
    enableCard();
  };
  el('plans').append(label);
});
order.forEach(index=>{
  const [id,title,,hint,options]=fields[index];
  const row=document.createElement('div');
  const label=document.createElement('label');
  label.htmlFor=id;
  const input=document.createElement(id==='notes'?'textarea':'input');
  Object.assign(input,{id,placeholder:hint,maxLength:limits[index]||3});
  if(id==='count') Object.assign(input,{type:'number',min:1,max:30,value:20});
  const choices=document.createElement('div');
  choices.className='choices';
  for(const value of options){
    const b=document.createElement('button');
    b.type='button'; b.textContent=value;
    b.onclick=()=>{input.value=value;if(id==='count')customCount=true;preview()};
    choices.append(b);
  }
  row.append(label,input,choices);
  if(limits[index]){
    const counter=document.createElement('small');
    counter.id='limit'+index;
    row.append(counter);
  }
  el('fields').append(row);
});
el('count').oninput=()=>{customCount=true};
function mode(index){
  step=index;
  const guided=step>=0;
  el('guide').setAttribute('aria-pressed',guided);
  el('direct').setAttribute('aria-pressed',!guided);
  el('fields').classList.toggle('guided',guided);
  fields.forEach(([id,title,question],i)=>{
    const row=el(id).parentElement;
    row.hidden=guided && i!==order[step];
    row.firstChild.textContent=guided?question:title;
  });
  el('progress').hidden=el('steps').hidden=!guided;
  el('progress').textContent='问题 '+(step+1)+' / '+fields.length;
  el('back').disabled=step===0;
  el('next').textContent=step===fields.length-1?'回看全部条件':'下一步 →';
}
function valid(i){
  const input=el(fields[i][0]);
  input.setCustomValidity(limits[i]&&input.value.length>limits[i]?'超出字数上限，请缩短内容':'');
  return input.validity.valid;
}
el('direct').onclick=()=>mode(-1);
el('guide').onclick=()=>mode(0);
el('back').onclick=()=>mode(step-1);
el('next').onclick=()=>{
  if(!valid(order[step])) return el(fields[order[step]][0]).reportValidity();
  mode(step===fields.length-1?-1:step+1);
};
function read(){
  const policy=el('useCard').checked?form.elements.priorityMode.value:'only';
  const exceptions=policy==='card'?el('exception').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):[];
  const base={policy,exceptions,apiLimit:el('paid').checked?Number(el('apiLimit').value):0,values:policy==='only'?Array(7).fill(''):fields.map(([id])=>el(id).value.trim())};
  return policy==='only'?base:{...base,plan:Number(form.elements.plan.value),...settings()};
}
function preview(){
  el('notice').textContent='';
  const task=read();
  fields.forEach(([id],i)=>{
    if(limits[i])el('limit'+i).textContent=el(id).value.length+' / '+limits[i]+' 字';
  });
  el('limitRow').hidden=!el('paid').checked;
  el('apiLimit').disabled=!el('paid').checked;
  const api=el('paid').checked?'允许 Google Places，最多 '+task.apiLimit+' 次，每页 20 条。先核实额度，受本次上限和项目剩余额度双重限制，达到任一上限停止调用，禁止强制超限。可能产生费用。':'仅网页搜索。禁用所有付费 API，包括免费额度内的 Google Places。';
  el('cost').textContent=el('paid').checked?
    (el('apiLimit').validity.valid?'最多 '+task.apiLimit+' 次，受已核实的项目额度限制，可能产生费用。':'请输入 1 至 1000 的整数上限。'):
    '仅网页搜索，不调用付费接口或免费额度。';
  if(task.policy==='only'){
    el('summary').replaceChildren();
    el('prompt').textContent=['按本项目搜客和背调 Skill 执行，不使用卡片条件或自定义分数。',api,
      '未指定项沿用当前对话与项目规则。不明确时先在对话中确认市场、产品和数量，再搜索。未确认前不调用 API。',
      '先查重，核实在售产品、公开联系方式及竞争风险，记录来源和核验日期。仅提交研究结果，不写正式表，不生成或发送邮件。'].join('\n');
    renderDirection(null);
    return;
  }

  const {policy,plan,values,weights,depths,batch,channel}=task;
  const {findings,exceptions}=resolveRules(task);
  renderRules(task,findings,exceptions);
  const name=plans[plan][0];
  const detail='按已选的四维核查深度逐项交付事实、证据链接、核验日期及缺口。达到所选深度后停止额外扩查，不为追分延长调查。';
  const adjusted=depths.some((v,i)=>v!==defaults[plan].depths[i])||task.breadth.some((v,i)=>v!==defaults[plan].breadth[i]);
  const effectiveName=name+(adjusted?'（已调整）':'');
  el('jump').hidden=values.slice(0,3).every(Boolean);
  estimate();renderDirection(task);
  const pairs=[
    ['执行规则',rules[policy]],['搜索方式',api],
    ...order.filter(i=>values[i]).map(i=>[fields[i][1],values[i]+(i===3?' 家':'')]),
    ['未填条件','沿用当前对话和项目规则，不自行补填。任务范围不明确时先在对话中确认，再检索或调用 API。'],
    ['起始预设',effectiveName],['获客方向',strategyText(task.breadth)],
    ['搜索广度',breadthOptions.map(([label,opts],i)=>label+' · '+opts[task.breadth[i]]).join('\n')],
    ['核查重点',dimensions.map(([name,levels],i)=>name+' '+weights[i]+'% · '+levels[depths[i]]+'。'+depthNotes[i][depths[i]]).join('\n')],
    ['邮箱要求',el('channel').options[channel].text+'。'+gates[channel]],
    ['汇报频率','每 '+batch+' 家在对话汇报，末批不足也汇报。'],['交付内容',detail]
  ];
  if(exceptions.length)pairs.push(['待确认例外',exceptions.map((x,i)=>(i+1)+'. '+x).join('\n')]);
  el('summary').replaceChildren();
  const compact=[
    ['方案',effectiveName+(values[3]?' · '+values[3]+' 家':' · 数量随对话')],
    ['目标市场',values[0]||'沿用对话与 Skill'],['客户类型',values[1]||'沿用对话与 Skill'],['产品',values[2]||'沿用对话与 Skill'],
    ['匹配范围',strategyText(task.breadth).split(' · ')[0]],
    ['核查深度',new Set(depths).size===1?['快速初筛','标准核实','深入背调'][depths[0]]:'分维度设置'],
    ['联系要求',el('channel').options[channel].text],
    ['对话汇报','每 '+batch+' 家一次']
  ];
  for(const [key,value] of compact){
    if(value==='无')continue;
    const row=document.createElement('div'), label=document.createElement('span');
    label.textContent=key;
    row.append(label,document.createTextNode(value));
    el('summary').append(row);
  }
  el('prompt').textContent=['在外贸获客项目中按 docs/PLAYBOOK.md、docs/WORKFLOW.md 和 skills/ 下的两个 SKILL.md 执行以下研究任务。',
    ...pairs.map(([k,v])=>k+'　'+v),
    ...findings.map(f=>f.title+' · '+f.source+'「'+f.text+'」\n原规则　'+f.rule+'\n影响　'+f.impact+'\n处理　'+(policy==='card'?'已列入待确认例外，确认前不生效。':'自动沿用 Skill，忽略冲突部分。')),
    '起始预设只提供初值，客户匹配范围和每家核查深度独立。以具体设置为准，范围不推导资格，深度不改变目标市场或客户类型。',
    '按本项目搜客和背调 Skill 执行。涉及资格例外时，执行前在当前对话逐项列出原规则、拟变更和影响，等待明确确认。未批不生效，不修改 Skill。先检查任务状态，在对话展示计划，分批汇报。',
    policy==='only'?'按 Skill 确定研究深度和排序。':'按四项各 0–25 分乘以对应百分比再乘 4 排序，缺证标待核。每维贡献为维度分 ÷ 25 × 权重点数。已证实贡献之和为下限，上限为下限加待核维度全部权重点数。显示区间、已核维数与已核权重覆盖率，按下限降序，不改正式评分。各维度按自选颗粒度核查，资格证据不得省略。每批前检查暂停或取消。',
    evidencePrompt(),
    '先与最新主表查重。上述搜索方式是本次费用授权边界，优先于自动调用规则。未经授权不得扩大地区和产品范围。记录来源、核验日期和调用量。',
    '缺少必要条件时先逐项向我提问。按实际证据交付，不凑数，不猜邮箱，不从在售推断采购意向或权限。仅提交研究结果，不改正式表，不生成或发送邮件。'].join('\n');
}
form.noValidate=true;
form.oninput=preview;
async function deliver(event,submit){
  event.preventDefault();
  if(!el('useCard').checked&&event.currentTarget!==el('submitSkill'))return;
  if(el('paid').checked&&!el('apiLimit').reportValidity())return;
  const i=el('useCard').checked?(order.find(i=>!valid(i))??-1):-1;
  if(i>=0){
    if(step>=0) mode(order.indexOf(i));
    return el(fields[i][0]).reportValidity();
  }
  preview();
  if(submit){
    try{
      await syncTask({action:'submit',...read(),prompt:el('prompt').textContent});
      resetPolicy();
      el('notice').textContent='已提交，请查看顶部任务状态。';
      el('delivery').scrollIntoView();
    }catch(err){el('notice').textContent=err.message}
    return;
  }
  try{
    await navigator.clipboard.writeText(el('prompt').textContent);
    el('notice').textContent='已复制，可粘贴到 AI 对话。';
  }catch{
    el('prompt').parentElement.open=true;
    window.getSelection().selectAllChildren(el('prompt'));
    el('notice').textContent='请按 Ctrl+C 复制选中的指令。';
  }
};
form.onsubmit=e=>deliver(e,true);
el('submitSkill').onclick=e=>deliver(e,true);
el('copy').onclick=e=>deliver(e,false);
function fill(data){
  customCount=true;
  const {plan,values}=data;
  resetPolicy();
  if(plan!=null){
    el('useCard').checked=true;
    lastPlan=plan;
    configure(data.weights?data:defaults[plan]);
    form.elements.plan.value=String(plan);
    policyView();
  }
  fields.forEach(([id],i)=>{el(id).value=i===3?(values[i]?Math.min(30,Number(values[i])):''):i===4?[values[4],values[7]].filter(Boolean).join('\n'):values[i]||'';el(id).setCustomValidity('')});
  if(plan==null)enableCard();
  mode(-1);preview();
}
el('example').onclick=()=>fill({plan:2,values:['德国北威州','园艺中心','户外圣诞灯串、发光小树','5','优先自营网店，核实采购部门联系渠道。']});
const key='prospect.drafts.v1';
function drafts(){
  return JSON.parse(localStorage.getItem(key)||'[]');
}
function showDrafts(){
  const list=el('drafts');
  list.textContent='暂无草稿';
  try{
    const items=drafts();
    el('history').hidden=el('draftLink').hidden=!items.length;
    if(items.length)list.replaceChildren();
    for(const item of items){
      const b=document.createElement('button');
      b.textContent=[plans[item.plan]?.[0]||'仅 Skill',...item.values.slice(0,3).filter(Boolean),item.time].join(' · ');
      b.onclick=()=>{fill(item);el('plans').scrollIntoView()};
      list.append(b);
    }
  }catch{list.textContent='本地草稿不可用'}
}
el('save').onclick=()=>{
  try{
    const item={...read(),apiLimit:0,exceptions:[],policy:el('useCard').checked?'skill':'only',time:new Date().toLocaleString('zh-CN')};
    localStorage.setItem(key,JSON.stringify([item,...drafts()].slice(0,10)));
    showDrafts();el('notice').textContent='草稿已保存在此浏览器。';
  }catch{el('notice').textContent='保存失败，请检查浏览器存储设置。'}
};

const rules={
  only:'当前沿用项目 Skill。选择下方方案或调整范围、深度，即可启用本次预设。',
  skill:'Skill 优先。卡片只补充本次条件，冲突时沿用 Skill。',
  card:'本次卡片优先。搜索、排序和交付按卡片，资格例外须在对话中逐项确认。'
};
function policyView(){
  const policy=el('useCard').checked?form.elements.priorityMode.value:'only';
  const off=policy==='only';
  el('customPanel').hidden=el('taskPreview').hidden=el('tune').hidden=el('priority').hidden=off;
  el('skillPreview').hidden=!off;
  el('activeMode').textContent=off?'Skill 默认':policy==='card'?'卡片优先':'Skill 优先';
  el('resetDirection').disabled=off;
  if(off)form.elements.plan.forEach(input=>input.checked=false);
  else if(!form.elements.plan.value)form.elements.plan.value=String(lastPlan);
  el('exceptions').hidden=policy!=='card';
  el('ruleHint').textContent=rules[policy];
  preview();
}
function resetPolicy(){
  el('paid').checked=false;
  el('apiLimit').value=5;
  el('useCard').checked=false;
  form.elements.priorityMode.value='skill';
  el('exception').value='';
  if(!customCount)el('count').value=plans[1][1];
  lastPlan=1;form.elements.plan.value='1';
  configure(defaults[1]);
  policyView();
}
function enableCard(){
  el('useCard').checked=true;
  policyView();
}
function goToConditions(){
  el('conditions').scrollIntoView({block:'start'});
  const id=step>=0?fields[order[step]][0]:['product','market','buyer'].find(id=>!el(id).value.trim())||'notes';
  el(id).focus({preventScroll:true});
}
el('begin').onclick=()=>{enableCard();goToConditions()};
el('jump').onclick=goToConditions;
el('useCard').onchange=()=>{
  if(!el('useCard').checked){
    form.elements.priorityMode.value='skill';
    el('exception').value='';
  }
  policyView();
};
el('priority').onchange=policyView;
const dimensions=[
  ['采购信号',['品类经营','补货线索','采购窗口及来源']],
  ['联系渠道',['官网联系方式','核实邮箱用途','核实人员和权限']],
  ['产品匹配',['在售单品','多款规格与价格','品牌组合与库存']],
  ['风险可控',['查重与排除','主体与竞争','集团关系与采购壁垒']]
];
const defaults=[
  {breadth:[2,2,2,2],weights:[15,15,50,20],depths:[0,0,0,0],channel:0,batch:10},
  {breadth:[1,1,1,1],weights:[25,25,30,20],depths:[1,1,1,1],channel:0,batch:5},
  {breadth:[0,0,0,0],weights:[30,35,20,15],depths:[2,2,2,2],channel:1,batch:1}
];
const gates=[
  '通用邮箱须标注具体用途，不推定采购权限。',
  '采购共享邮箱与具名采购邮箱均可，排除客服与销售邮箱。',
  '须有公开具名邮箱及职务证据，不凭 CEO 或 Owner 职称推断采购权。'
];
function setWeights(weights){
  weights.forEach((v,i)=>{
    el('w'+i).value=v;
    el('v'+i).textContent=dimensions[i][0]+' '+v+'%';
  });
}
const strategies=[
  ['广泛扩散',[2,2,2,2],'在指定市场广找潜客，相邻业态单列，优先扩大覆盖。'],
  ['偏重拓新',[2,2,1,2],'扩展城市、当地词和发现渠道，客户仍限定在同类业态。'],
  ['均衡探索',[1,1,1,1],'覆盖主要城市和同义词，兼顾新线索与客户匹配度。'],
  ['聚焦细分',[1,1,0,1],'锁定指定客户类型，在主要城市查找同义产品。'],
  ['精准垂类',[0,0,0,0],'仅查指定地区、关键词及客户类型，优先逐家核实官网。']
];
const spreadLabels=[
  ['指定地点','主要城市','覆盖县镇'],
  ['原关键词','本地同义词','长尾场景词'],
  ['严格匹配','同类称谓','相邻业态'],
  ['官网定向','品牌门店目录','协会与展会']
];
function strategyText(values){
  const match=strategies.find(([,v])=>v.every((n,i)=>values[i]===n));
  return match?match[0]+' · '+match[2]:'自定义 · 按下方四项组合搜索。相邻业态如有命中须单列。';
}
function choice(group,title,action){
  const b=document.createElement('button');
  b.type='button';b.textContent=title;b.onclick=action;group.append(b);
  return b;
}
function chooseBreadth(values){
  enableCard();
  values.forEach((v,i)=>el('breadth'+i).selectedIndex=v);
  preview();
}
strategies.forEach(([name,values])=>choice(el('scale'),name,()=>chooseBreadth(values)));
el('resetDirection').onclick=()=>chooseBreadth(defaults[read().plan].breadth);
breadthOptions.forEach(([title,opts],i)=>{
  const row=document.createElement('div'),label=document.createElement('strong');
  const group=document.createElement('div'),select=document.createElement('select');
  label.textContent=title;
  group.className='segments';group.id='spread'+i;
  group.setAttribute('role','group');group.setAttribute('aria-label',title);
  select.id='breadth'+i;select.hidden=true;
  opts.forEach((text,j)=>{
    select.add(new Option(text));
    choice(group,spreadLabels[i][j],()=>{enableCard();select.selectedIndex=j;preview()}).title=text;
  });
  row.append(label,group,select);
  el('breadths').append(row);
});
['快速初筛','标准核实','深入背调'].forEach((title,j)=>choice(el('depthQuick'),title,()=>{
  enableCard();dimensions.forEach((_,i)=>el('d'+i).selectedIndex=j);preview();
}));
function renderDirection(task){
  function highlight(id,test){
    Array.from(el(id).children).forEach((b,i)=>b.setAttribute('aria-pressed',test(i)));
  }
  if(!task){
    for(const id of ['scale','depthQuick','spread0','spread1','spread2','spread3'])highlight(id,()=>false);
    el('strategy').textContent='范围决定找哪些客户。可以单独扩大地区或渠道，保留产品和客户类型限制。';
    el('depthHint').textContent='深度决定每家查到哪一步。可先广泛发现，再深入核实重点客户。';
    return;
  }
  task.depths.forEach((level,i)=>{
    el('depthNote'+i).textContent=['初筛','核实','深查'][level]+' · '+depthNotes[i][level];
  });
  highlight('scale',i=>strategies[i][1].every((v,j)=>task.breadth[j]===v));
  task.breadth.forEach((v,i)=>highlight('spread'+i,j=>v===j));
  highlight('depthQuick',i=>task.depths.every(v=>v===i));
  el('strategy').textContent=strategyText(task.breadth);
  el('depthHint').textContent=dimensions.map(([name,opts],i)=>name+' · '+opts[task.depths[i]]).join('　/　');
}
function settings(){
  return {breadth:breadthOptions.map((_,i)=>el('breadth'+i).selectedIndex),weights:dimensions.map((_,i)=>Number(el('w'+i).value)),
    depths:dimensions.map((_,i)=>el('d'+i).selectedIndex),
    channel:el('channel').selectedIndex,batch:Number(el('batch').value)};
}
function configure(data){
  const breadth=data.breadth||defaults[Number(form.elements.plan.value)].breadth;
  breadth.forEach((v,i)=>el('breadth'+i).selectedIndex=v);
  setWeights(data.weights);
  data.depths.forEach((v,i)=>el('d'+i).selectedIndex=v);
  el('channel').selectedIndex=data.channel;
  el('batch').value=data.batch;
  el('gate').textContent=gates[data.channel];
}
dimensions.forEach(([name,levels],i)=>{
  const row=document.createElement('div');
  row.className='weight';
  row.innerHTML='<label id="v'+i+'" for="w'+i+'"></label><input type="range" min="0" max="100" id="w'+i+'"><select aria-label="'+name+'颗粒度" id="d'+i+'"></select>';
  const help=document.createElement('p');
  help.className='depthNote';help.id='depthNote'+i;
  help.setAttribute('aria-live','polite');
  el('weights').append(row,help);
  el('d'+i).setAttribute('aria-describedby',help.id);
  levels.forEach(v=>el('d'+i).add(new Option(v)));
  const panel=document.createElement('details');
  panel.className='rubric';
  const title=document.createElement('summary');
  title.textContent=name+' · 查看五档评分依据';
  panel.append(title);
  const trial=document.createElement('select');
  trial.id='trial'+i;
  trial.add(new Option('待核',''));
  trial.add(new Option('0 分 · 已证实不符合',0));
  for(const [index,[label,proof]] of criteria[i].entries()){
    const points=(index+1)*5;
    const item=document.createElement('div');
    item.innerHTML='<b>'+points+' 分</b><div><strong>'+label+'</strong><p>'+proof+'</p></div>';
    panel.append(item);
    trial.add(new Option(points+' 分 · '+label,points));
  }
  const testLabel=document.createElement('label');
  testLabel.append(name,trial);
  const note=document.createElement('p');
  note.textContent='按已证实的最高档计分，不叠加。证据不足标待核，已证实不符合记 0 分。';
  panel.append(note);el('weights').append(panel);el('trial').append(testLabel);
  el('w'+i).oninput=()=>{
    const w=settings().weights;
    const others=w.map((_,j)=>j).filter(j=>i!==j);
    const total=others.reduce((sum,j)=>sum+w[j],0);
    let used=0,cumulative=0;
    others.forEach(j=>{
      cumulative+=total?w[j]:1;
      const end=Math.round((100-w[i])*cumulative/(total||3));
      w[j]=end-used;used=end;
    });
    setWeights(w);
  };
});
el('channel').oninput=()=>{el('gate').textContent=gates[el('channel').selectedIndex]};
el('restore').onclick=()=>{
  const {plan,breadth,channel,batch}=read();
  configure({...defaults[plan],breadth,channel,batch});preview();
};
const presetKey='prospect.custom.v1';
function renderPresets(){
  el('presets').replaceChildren();
  for(const item of JSON.parse(localStorage.getItem(presetKey)||'[]')){
    const b=document.createElement('button');
    b.type='button';b.textContent=item.name;
    b.onclick=()=>{
      if(item.values){
        fill(item);
        el('presetName').value=item.name;
        return;
      }
      resetPolicy();el('useCard').checked=true;policyView();
      lastPlan=item.plan;form.elements.plan.value=String(item.plan);
      configure(item);
      el('count').value=Math.min(30,item.count);
      el('presetName').value=item.name;
      preview();
    };
    el('presets').append(b);
  }
}
el('savePreset').onclick=()=>{
  const name=el('presetName').value.trim();
  if(!name)return el('presetMsg').textContent='请先填写预设名称';
  if(!valid(3))return el('presetMsg').textContent='请填写 1 至 30 的目标数量';
  try{
    const old=JSON.parse(localStorage.getItem(presetKey)||'[]');
    const item={name,plan:read().plan,values:read().values,...settings()};
    localStorage.setItem(presetKey,JSON.stringify([item,...old.filter(p=>p.name!==name)]));
    renderPresets();
    el('presetMsg').textContent='已保存七项条件与策略。付费授权、例外与本次优先级不保存。';
  }catch{el('presetMsg').textContent='本地预设保存失败'}
};
let lastState='',requestIndex=0;
async function syncTask(body){
  const index=++requestIndex;
  if(location.protocol==='file:')throw Error('请从 8791 工作台打开，离线可复制指令。');
  const r=await fetch('/api/ai-task',{method:body?'POST':'GET',headers:{'X-Board':'local','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(6000)});
  const data=await r.json();
  if(!r.ok)throw Error(data.error);
  if(index!==requestIndex&&!body)return;
  el('listener').textContent=data.listening?'对话正在监听':'未监听，可在对话中领取任务';
  el('listener').classList.toggle('live',data.listening);
  const t=data.task;
  el('delivery').hidden=!t;
  if(JSON.stringify(t)===lastState)return;
  lastState=JSON.stringify(t);
  el('controls').replaceChildren();
  el('current').textContent=t?[t.status,rules[t.policy],plans[t.plan]?.[0],...t.values.slice(0,3),t.values[3]?t.values[3]+' 家':'数量随对话',new Date(t.created).toLocaleString()].filter(Boolean).join(' · ')+'\n'+t.progress:'暂无提交。预设仅影响本次研究，不修改正式资格和评分。';
  if(!t)return;
  const flags=detectRules(t);
  if(flags.length){
    const applied=document.createElement('p');
    applied.textContent=flags.map(f=>f.title).join('、')+' · '+(t.policy==='card'?'以对话中的逐项决定为准':'已沿用 Skill 原规则');
    el('current').append(applied);
  }
  const info=document.createElement('details'),title=document.createElement('summary'),content=document.createElement('pre');
  title.textContent='查看已提交条件';content.textContent=t.prompt;
  info.append(title,content);el('current').append(info);
  const actions={'待逐项确认':['已取消'],'待接收':['已暂停','已取消'],'执行中':['已暂停','已取消'],'受阻':['待接收','已取消'],'已暂停':['待接收','已取消']};
  for(const action of [...(actions[t.status]||[]),'载入条件']){
    const b=document.createElement('button');
    b.textContent=({'已暂停':'暂停','已取消':'取消任务','待接收':'继续等待接收'})[action]||action;
    b.onclick=async()=>{
      if(action==='载入条件')return fill(t);
      try{await syncTask({action,id:t.id,version:t.version})}
      catch(e){el('listener').textContent=e.message}
    };
    el('controls').append(b);
  }
}
function poll(){
  syncTask().catch(e=>{el('listener').textContent='收件箱未连接 · '+e.message;el('listener').classList.remove('live')});
}
mode(-1);resetPolicy();showDrafts();
try{renderPresets()}catch{el('presetMsg').textContent='本地预设不可用'}
poll();if(location.protocol!=='file:')setInterval(poll,4000);
function evidencePrompt(){
  return [
    '逐维只取实际证据达到的最高一档，不叠加。0 分仅用于已证实不符合该维度，未查到、网页受限或证据冲突标待核。风险分越高表示风险越可控。排除项独立裁决。',
    '五档只用于事后评分，不指定目标分，不从深度推算得分或设置录取门槛。逐项列明分档、事实、来源 URL、日期、未决缺口和下一步。采购部门共享邮箱与具名采购邮箱同档。',
    ...criteria.map((rows,i)=>dimensions[i][0]+'\n'+rows.map(([title,proof],j)=>((j+1)*5)+' 分 '+title+' / '+proof).join('\n'))
  ].join('\n');
}
function estimate(){
  const grades=dimensions.map((_,i)=>el('trial'+i).value===''?null:Number(el('trial'+i).value));
  const {weights}=settings();
  const {known,lower,missing}=scoreSummary(grades,weights);
  el('estimate').textContent='已核 '+known+'/4 维 · 权重覆盖 '+(100-missing)+'% · '+lower.toFixed(1)+(missing?' – '+(lower+missing).toFixed(1):'')+' 分 · 排序按 '+lower.toFixed(1)+' 分';
  el('math').textContent=grades.map((v,i)=>dimensions[i][0]+' '+(v===null?'待核':(v*weights[i]/25).toFixed(1)+' 分')).join(' · ');
}
function renderRules(task,findings,exceptions){
  const box=el('conflicts');
  box.hidden=!findings.length&&!exceptions.length&&task.channel!==2&&!task.weights?.includes(0)&&!/(?:付费|places)/i.test(task.values.join(' '));
  box.replaceChildren();
  box.classList.toggle('alert',exceptions.length>0);
  const line=(tag,text)=>{
    const n=document.createElement(tag);
    n.textContent=text;box.append(n);
  };
  line('strong',exceptions.length?'提交后待对话逐项确认 · '+exceptions.length+' 项':
    findings.length?'已沿用 Skill 原规则 · '+findings.length+' 项':'未发现常见规则冲突');
  for(const f of findings){
    line('h3',f.title);
    line('p',f.source+'「'+f.text+'」');
    line('p','项目规则　'+f.rule);
    line('p','可能影响　'+f.impact);
    line('b',task.policy==='card'?'已自动加入待确认例外，未批准前不执行。':'本次自动沿用 Skill，忽略上述冲突要求。');
  }
  if(!task.apiLimit&&/(?:启用|调用|开启|使用)\s*(?:付费|places|google places)/i.test(task.values.join(' ')))line('p','文字提到了 API，但开关已关闭。本次仅用网页搜索。');
  if(task.channel===2)line('p','仅具名邮箱是本批交付筛选。合规的采购部门共享邮箱仍保留正式资格。');
  if(task.weights?.includes(0))line('p','零权重只影响排序，必要核验仍执行。');
  if(exceptions.length)line('p','待确认清单　'+exceptions.map((x,i)=>(i+1)+'. '+x).join(' / '));
  line('small','按常见表述预检。提交后由对话核对最新 Skill 与项目规则。');
  el('brief').querySelector('[type=submit]').textContent=exceptions.length?'提交并等待逐项确认':'提交到对话收件箱';
}
