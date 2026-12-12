'use strict';
const fs=require('node:fs'),path=require('node:path');
const {sha,parse,reviews}=require('./reviews');
const read=p=>fs.readFileSync(p,'utf8').replace(/^\ufeff/,'');
const sources={na_main:'',na_dd:'north-america/due-diligence',eu_main:'europe',eu_dd:'europe/due-diligence'};
function gaps(c){
  const out=[],email=c.email+' '+c.dd_email;
  const mailbox=/\b(buying|purchasing|buyers?|procurement|inkoop|einkauf|achats|compras)@/i;
  const role=[c.title,c.dd_title,c.email_tag,c.b2b].some(t=>t&&
    !/待核|未知|不明|未确认|未见|未核|不代表|未公开|不能|非采购|不等于|未证|客服|订单|转交|待确认|未找到|不详|无明确|未明确/.test(t)&&
    /采购经理|采购总监|采购负责人|采购部邮箱|供应商申请表|供应商注册入口|采购专员|\b(buyer|purchasing manager|head of buying|procurement manager|vendor application)\b/i.test(t));
  if(!mailbox.test(email)&&!role)out.push('采购路径');
  if(!c.dd_product||!(/https?:\/\//i.test(c.product_source+' '+c.dd_source))||/未见独立|缺少单品|商品页失效|缺具体|未找到相关|未能复证|仅类目|单品待核/.test(c.dd_product))out.push('商品');
  if(!/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(email))out.push('邮箱');
  return out;
}
function hub(base,customers,meta,byId){
  const dir=require('./load').dir;
  const review=reviews(dir,byId),map=new Map(customers.map(c=>[c.dd_id,c]));
  function state(ov){
    const errors=[],checks=[],tasks=[];let version='',lead={lead:'未读取',revision:0};
    const reviewData=review.inspect(ov);
    errors.push(...reviewData.errors);
    if(!customers.length||byId.size!==customers.length||map.size!==customers.length||!meta.sources?.length)errors.push('客户编号或数据源不完整');
    for(const c of customers){
      c.relay=null;
      if(!c.dd_id||!c.dd_id.startsWith(c.market.toUpperCase()+'-')||!c.dd_matched)errors.push(c.id+' 背调编号异常');
    }
    try{

      const logs=fs.existsSync(path.join(dir,'change-log.jsonl'))?read(path.join(dir,'change-log.jsonl')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse):[];
      for(const entry of logs)if(byId.get(entry.id)?.company!==entry.company)errors.push(entry.id+' 历史回传公司不符 '+entry.company);
      for(const [id,o] of Object.entries(ov.items)){
        const c=byId.get(id);
        if(!c||o.dd_id&&o.dd_id!==c.dd_id||!logs.some(l=>l.id===id&&l.ts===o.updatedAt&&l.company===c.company))errors.push(id+' 回传身份不符');
      }
      if(fs.existsSync(path.join(dir,'overrides.json'))&&JSON.stringify(JSON.parse(read(path.join(dir,'overrides.json'))))!==JSON.stringify(ov))errors.push('外部回传已变化，请主控核对后重启');
      version=meta.sources[0].filename;
      lead=meta.lead;
      const ck={rows:meta.tasks};
      for(const t of ck.rows){
        const dd=t.production_id||(/^(NA|EU)-/.test(t.id)?t.id:'');
        const c=map.get(dd);
        const valid=c&&c.company===t.company&&(!/^(EU|NA)-/.test(t.id)||dd===t.id);
        if(dd&&!valid)errors.push(dd+' 编号冲突 '+t.company+' / '+(c?.company||'未匹配'));
        if(!['todo','hold','done'].includes(t.state))errors.push(t.id+' 任务状态未知');
        if(valid)c.relay={cid:t.id,state:t.state,next:t.next,production:dd,evidence:t.evidence};
        tasks.push({...t,dd:valid?dd:'',risk:c?.risk_present?c.dd_risk:'',missing:c?gaps(c):['尚未入库'],grade:c?.priority||'试跑',qual:c?.qual||'',followup:c?.followup||''});
      }
      meta.lead=lead;meta.counts.relay=tasks.filter(t=>t.dd).length;
      for(const s of meta.sources){
        const filename=s.filename,ok=s.sha===sha(fs.readFileSync(meta.file));
        checks.push({...s,filename,ok});
        if(!ok)errors.push(s.label+' 版本或哈希变化，主控核验后重建看板缓存');
      }
    }catch(e){errors.push('读取失败 '+e.message)}
    return {errors:[...new Set(errors)],checks,version,lead,tasks,reviewData};
  }
  function summary(ov){
    return {...state(ov),customers:customers.map(c=>({
      dd:c.dd_id,id:c.id,market:c.market,company:c.company,country:c.country,priority:c.priority,qual:c.qual,
      original:c.dd_priority,score:ov.items[c.id]?.total??c.suggest_total,manual:!!ov.items[c.id],gaps:gaps(c),
      fields:[c.email,c.contact,c.title,c.website,c.dd_phone].map(Boolean),
      reason:c.qual==='S'?(/重复|同主体|duplicate/i.test(c.dd_conclusion)?'重复主体':/竞争|competitor|批发|wholesale|品牌/i.test(c.dd_conclusion)?'竞争/批发':/服务商|工程|安装|咨询|service|rental|出租/i.test(c.dd_conclusion)?'服务/工程':/无关|不符|unrelated|主营/i.test(c.dd_conclusion)?'无关品类':'其他/受限'):''
    }))};
  }
  return {state,summary,confirm:review.confirm};
}
module.exports={hub,gaps};
