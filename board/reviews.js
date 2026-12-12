'use strict';
const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto');
const sha=b=>createHash('sha256').update(b).digest('hex');
const csv=rows=>'\ufeff'+rows.map(row=>row.map(v=>{
  let t=String(v??'').replace(/"/g,'""');
  return '"'+(/^\s*[=+@-]/.test(t)?"'":'')+t+'"';
}).join(',')).join('\r\n')+'\r\n';
function parse(text){
  const rows=[];let row=[],q=false,s='';
  const input=text.replace(/^\ufeff/,'')+'\n';
  for(let i=0;i<input.length;i++){
    const ch=input[i];
    if(ch==='"'){
      if(q&&input[i+1]==='"'){s+='"';i++}else q=!q;
    }else if(!q&&(ch===','||ch==='\n')){
      row.push(s.replace(/\r$/,''));s='';
      if(ch==='\n'){if(row.length>1||row[0])rows.push(row);row=[]}
    }else s+=ch;
  }
  const keys=rows.shift();
  return rows.map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));
}
const headers=['确认人','确认时间','公司ID','看板ID','公司','主表原值到回传建议','原资格','看板建议分到人工分','回传状态','回传理由','确认结论','依据','来源','生产回写','回传时间','归档'];
function reviews(dir,byId){
  const ar=path.join(dir,'archive'), read=name=>fs.readFileSync(path.join(dir,name));
  const files=()=>fs.existsSync(ar)?fs.readdirSync(ar):[];
  function inspect(ov){
    const decisions=new Map(),versions=[],errors=[];
    const names=files();
    for(const name of names.filter(n=>/^archive_\d{4}-\d\d-\d\d_v\d+_manifest.json$/.test(n)).sort()){
      try{
        const man=JSON.parse(fs.readFileSync(path.join(ar,name),'utf8'));
        const tag=name.slice(8,-14);
        const keys=['overrides_'+tag+'.json','change-log_'+tag+'.jsonl','回传汇总_'+tag+'.csv'];
        if(man.archive!==tag||keys.some(k=>sha(fs.readFileSync(path.join(ar,k)))!==man.sha256[k])) throw Error('归档哈希不符');
        const items=JSON.parse(fs.readFileSync(path.join(ar,keys[0]),'utf8').replace(/^\ufeff/,'')).items;
        versions.push({tag,...man.counts,hash:man.sha256[keys[0]],logHash:man.sha256[keys[1]]});
        for(const f of names.filter(f=>f==='二次确认_'+tag+'.csv'||(f.startsWith('二次确认_'+tag+'_')&&f.endsWith('.csv'))).sort()){
          for(const r of parse(fs.readFileSync(path.join(ar,f),'utf8'))){
            const id=r['看板ID'],c=byId.get(id);
            if(!c||r['公司ID']!==c.dd_id||r['公司']!==c.company) throw Error('确认清单身份冲突 '+id);
            if(items[id]&&ov.items[id]?.updatedAt===items[id].updatedAt&&JSON.stringify(items[id])===JSON.stringify(ov.items[id]))
              decisions.set(id,{...r,归档:tag,确认时间:r['确认时间']||r['确认时间_按答复登记']});
          }
        }
      }catch(e){errors.push(name+' '+e.message)}
    }
    return {versions,errors,rows:Object.entries(ov.items).map(([id,o])=>{
      const c=byId.get(id);
      return {id,company:c?.company,dd:c?.dd_id,grade:c?.priority,qual:c?.qual,ov:o,decision:decisions.get(id)};
    })};
  }
  function confirm(body,ov){
    const {id,person,decision,basis,source}=body,c=byId.get(id),o=ov.items[id];
    if(!c||!o||body.dd!==c.dd_id||o.updatedAt!==body.updatedAt)throw Error('客户或评分已变化，请刷新');
    if(!['通过，待主控写表','保留原值','暂缓'].includes(decision)||![person,basis,source].every(s=>typeof s==='string'&&s.trim()&&s.length<=1500))throw Error('请填写确认人、依据与来源');
    const check=inspect(ov);
    if(check.errors.length)throw Error(check.errors.join(' '));
    const raw=read('overrides.json'),log=read('change-log.jsonl');
    if(JSON.stringify(JSON.parse(raw.toString().replace(/^\ufeff/,'')))!==JSON.stringify(ov))throw Error('文件已更新，请重启服务');
    const lines=log.toString().trim().split(/\r?\n/).map(JSON.parse);
    const last=lines.filter(x=>x.id===id).at(-1);
    if(!last||last.ts!==o.updatedAt||last.company!==c.company)throw Error('回传与日志不一致');
    fs.mkdirSync(ar,{recursive:true});
    const write=(n,b)=>fs.writeFileSync(path.join(ar,n),b,{flag:'wx'});
    let tag=check.versions.find(v=>v.hash===sha(raw)&&v.logHash===sha(log))?.tag;
    const now=new Date(),date=new Date(+now+28800000).toISOString().slice(0,10);
    if(!tag){
      let i=1;
      do{tag=date+'_v'+String(i++).padStart(3,'0')}while(files().some(n=>n.includes(tag)));
      const summary=csv([['看板ID','公司ID','公司','原分级','原资格','建议分','人工分','采购','联系','商品','风险','新分级','状态','备注','回传时间','日志条数'],...check.rows.map(r=>{
        const a=r.ov;
        return [r.id,r.dd,r.company,a.original.grade,a.original.qual,a.original.suggest_total,a.total,a.scores.purchase,a.scores.contact,a.scores.product,a.scores.risk,a.grade,a.status,a.note,a.updatedAt,lines.filter(l=>l.id===r.id).length];
      })]);
      const hashes={};
      for(const [n,b] of [['overrides_'+tag+'.json',raw],['change-log_'+tag+'.jsonl',log],['回传汇总_'+tag+'.csv',summary]]){
        write(n,b);hashes[n]=sha(b);
        if(sha(fs.readFileSync(path.join(ar,n)))!==hashes[n])throw Error('归档校验失败');
      }
      write('archive_'+tag+'_manifest.json',JSON.stringify({archive:tag,createdAt:now.toISOString(),counts:{overrides:check.rows.length,logEntries:lines.length},sha256:hashes},null,2));
    }
    const prior=check.rows.find(r=>r.id===id).decision;
    if((prior?.确认时间||'')!==(body.previous||''))throw Error('已有更新的确认记录，请刷新');
    write('二次确认_'+tag+'_'+now.getTime()+'_'+c.dd_id+'.csv',csv([headers,[person.trim(),now.toISOString(),c.dd_id,id,c.company,o.original.grade+' → '+(o.grade||'不变'),o.original.qual,o.original.suggest_total+' → '+o.total,o.status,o.note,decision,basis.trim(),source.trim(),'否',o.updatedAt,tag]]));
    return {ok:true,tag};
  }
  return {inspect,confirm};
}
module.exports={reviews,csv,parse,sha};
