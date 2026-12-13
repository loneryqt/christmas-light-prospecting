'use strict';
// 只对明确命中的表达作提醒，执行前仍由对话核对最新版项目规则。
const checks=[
  ['邮箱与表单',/(?:只要|仅有|只有|允许|接受|可用|使用).{0,12}表单|表单.{0,12}(?:合格|替代|入库|即可|也行|也算|就行|就算)|(?:无|没有|不需要|无需|不用).{0,5}邮箱.{0,10}(?:也|可|算|入库|合格)/i,
    '普通新增须核实公开商务邮箱。仅历史暂缓客户无邮箱时可用经核实的官方联系表单。','联系条件将放宽，可能增加无邮箱结果。'],
  ['采购部门共享邮箱',/(?:共享邮箱|采购部门邮箱|采购公共邮箱).{0,10}(?:降级|剔除|不合格|不算合格)|(?:无|没有|缺少).{0,5}具名.{0,8}(?:降级|剔除|不合格)|(?:必须|仅有|只有).{0,4}具名.{0,10}(?:合格|入库)/,
    '高匹配且其他条件满足时，已核采购部门共享邮箱与具名采购邮箱同计。','可能改变符合现行标准的客户资格。'],
  ['在售商品',/(?:不查|不用|无需|没有|无|不要求).{0,6}(?:sku|在售商品|在售单品|产品证据)|(?:仅凭|只看|只要).{0,8}(?:店名|地图|业态).{0,8}(?:入库|合格|即可)/i,
    '普通买家要有当前相关独立商品证据。地图条目和商家类型只能用于发现。','可能将未证实经营品类的公司列为合格。'],
  ['竞争与品类',/(?:纳入|保留|包括|也要|允许|寻找|搜索|目标是).{0,8}(?:纯安装|永久照明|同类制造商|同类品牌商|同类批发商)|^(?:纯安装商|永久照明|同类制造商|同类品牌商|同类批发商)$/,
    '纯永久照明、无相关备货证据的安装商和同类竞争方不进入普通买家池。','需要区分战略对象和普通买家。'],
  ['查重',/(?:跳过|不用|无需|不要|不做|不必|免)(?:进行)?(?:查重|去重)|允许重复/,
    '新增研究先与最新主表查重，同一采购主体不重复计数。','可能重复统计同一采购主体。']
];
function detectRules(data){
  const findings=[];
  const names=['目标市场','买家类型','产品方向','数量','获客目标','行业场景','排除词','补充条件'];
  for(const [title,pattern,rule,impact] of checks){
    for(const [i,value] of data.values.entries()){
      if(i===6||i===3)continue;
      const part=value.split(/[。；;，,\n]/).map(v=>v.trim()).find(v=>
        !/^(?:排除|不要纳入|不接受|不允许|禁止|不得|不能|避免|不包括|不含|不考虑)/.test(v)&&
        !(title==='邮箱与表单'&&/(?:仅限|只限|仅对|仅适用于).{0,5}(?:暂缓|hold)/i.test(v))&&pattern.test(v));
      if(part){
        findings.push({title,source:names[i],text:part.slice(0,100),rule,impact});
        break;
      }
    }
  }
  return findings;
}
if(typeof module!=='undefined')module.exports={detectRules};
function resolveRules(data){
  const findings=detectRules(data);
  const exceptions=data.policy==='card'?[...new Set([...data.exceptions,...findings.map(f=>f.title+' · '+f.text)])]:[];
  return {findings,exceptions};
}
if(typeof module!=='undefined')module.exports.resolveRules=resolveRules;
