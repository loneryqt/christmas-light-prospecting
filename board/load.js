'use strict';
const fs=require('node:fs'),path=require('node:path'),{sha}=require('./reviews');
const root=path.dirname(__dirname);
const local=fs.existsSync(path.join(root,'local.json'));
const filename=local?'local.json':'demo.json';
const file=path.join(root,filename),raw=fs.readFileSync(file);
const rows=JSON.parse(raw.toString().replace(/^\uFEFF/,''));
const counts={na:{total:0,q:0,c:0,s:0},eu:{total:0,q:0,c:0,s:0},total:rows.length,dd_unmatched:0};
const tasks=[],seen=new Set();
const customers=rows.map(r=>{
  if(!/^(NA|EU)-[1-9]\d{0,7}$/.test(r.id)||seen.has(r.id)||!r.company?.trim()||
    !['A','B','C','候选','剔除'].includes(r.grade)||!['todo','hold','done'].includes(r.state))
    throw Error('请检查编号、公司、分级与状态 '+r.id);
  seen.add(r.id);
  const market=r.id.slice(0,2).toLowerCase(),row=Number(r.id.slice(3));
  const qual=r.grade==='候选'?'C':r.grade==='剔除'?'S':'Q';
  counts[market].total++;counts[market][qual.toLowerCase()]++;
  const keys=['purchase','contact','product','risk'];
  if(r.scores?.length!==4||!r.scores.every(x=>Number.isInteger(x)&&x>=0&&x<=25))throw Error('分数异常 '+r.id);
  const suggest=Object.fromEntries(keys.map((k,i)=>[k,r.scores[i]]));
  const c=Object.fromEntries('city country website contact title email email_tag own_brand category_evidence product_source person_source email_source verify_date guess_email followup batch_note batch import_ver b2b purchase_signal angle src_note dd_person dd_title dd_email dd_phone dd_identity dd_product dd_trade dd_risk dd_talk dd_next dd_source dd_date type_size'.split(' ').map(k=>[k,String(r[k]||'')]));
  tasks.push({id:r.id,company:r.company,state:r.state,next:c.dd_next,evidence:c.product_source||c.dd_source});
  return {...c,id:market+':'+row,market,row,company:r.company,priority:r.grade,qual,dd_id:r.id,dd_priority:r.grade,dd_suggest:r.grade,dd_matched:true,loaded:true,
    dd_conclusion:r.reason||r.grade,dd_score:r.scores.reduce((a,b)=>a+b),suggest,suggest_total:r.scores.reduce((a,b)=>a+b),
    suggest_reasons:Object.fromEntries(keys.map(k=>[k,['来自本地评分字段']])),risk_present:!!c.dd_risk,
    missing:[!c.email&&!c.dd_email&&'缺邮箱',!c.dd_product&&'缺商品',!c.dd_identity&&'缺主体',!c.product_source&&!c.dd_source&&'缺证据'].filter(Boolean)};
});
const label=local?'本地数据':'虚构演示';
module.exports={customers,dir:path.join(root,'private',local?'local':'demo'),meta:{file,counts,tasks,lead:{lead:label,revision:1},sources:[{label,filename,rows:rows.length,ver:sha(raw).slice(0,8),sha:sha(raw)}]}};
