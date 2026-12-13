'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {inbox}=require('./ai-inbox');
test('本地收件箱单任务、重载、对话接收与暂停保护',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'board-inbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const q=inbox(dir);
  const data={policy:"skill",exceptions:[],plan:1,breadth:[1,1,1,1],values:['德国','园艺中心','灯串','5','','',''],batch:1,weights:[25,25,30,20],depths:[1,1,1,1],channel:0,prompt:'模拟任务'};
  assert.throws(()=>q.submit({...data,weights:[10,10,10,10]}));
  assert.throws(()=>q.submit({...data,policy:'only'}));
  assert.throws(()=>q.submit({...data,exceptions:['临时例外']}));
  const waiting=q.wait(5);
  assert.equal(q.state().listening,true);
  const task=q.submit(data);
  assert.equal((await waiting).id,task.id);
  assert.equal(inbox(dir).read().status,'待接收');
  assert.throws(()=>q.submit(data));
  assert.throws(()=>q.update(task.id,1,'执行中','',true));
  q.update(task.id,1,'执行中','核查 1 家');
  q.update(task.id,2,'已暂停','',true);
  assert.throws(()=>q.update(task.id,2,'已完成'));
  assert.equal(q.read().progress,'核查 1 家');
  q.update(task.id,3,'待接收','',true);
  q.update(task.id,4,'已取消','',true);
  assert.notEqual(q.submit(data).id,task.id);
});
test('资格例外必须由对话逐条裁决，不能由网页指定批准结果',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'board-inbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const q=inbox(dir);
  const task=q.submit({policy:'card',exceptions:['A','B'],decisions:[true,true],plan:0,breadth:[1,1,1,1],values:['德国','店','灯','5','','',''],batch:5,weights:[25,25,25,25],depths:[0,0,0,0],channel:0,prompt:'测试'});
  assert.equal(task.status,'待逐项确认');
  assert.throws(()=>q.update(task.id,1,'执行中'));
  q.decide(task.id,1,0,false,'测试拒绝');
  assert.throws(()=>q.update(task.id,2,'待接收','',true));
  assert.throws(()=>q.decide(task.id,2,0,true,'重复'));
  assert.equal(q.decide(task.id,2,1,true,'测试同意').status,'待接收');
  assert.equal(q.update(task.id,3,'执行中','已接收').decisions[0].approved,false);
});
test('评分试算分别处理零分、缺证和不同权重',()=>{
  const {criteria,scoreSummary}=require('./public/evidence');
  assert.deepEqual(criteria.map(items=>items.length),[5,5,5,5]);
  assert.deepEqual(scoreSummary([15,20,25,null],[25,25,30,20]),{known:3,lower:65,missing:20});
  assert.deepEqual(scoreSummary([15,20,25,0],[25,25,30,20]),{known:4,lower:65,missing:0});
  assert.equal(scoreSummary([25,25,25,25],[100,0,0,0]).lower,100);
});
test('同一条件在 Skill 与单次卡片模式分流，排除词不反向命中',()=>{
  const {resolveRules}=require('./public/rules');
  const data={policy:'skill',exceptions:[],values:['德国','园艺中心','灯串','10','只要官网表单就算合格','','同类制造商']};
  assert.equal(resolveRules(data).findings.length,1);
  assert.equal(resolveRules(data).exceptions.length,0);
  data.policy='card';
  assert.equal(resolveRules(data).exceptions.length,1);
  data.values[4]='仅交付具名邮箱，排除同类制造商';
  assert.equal(resolveRules(data).findings.length,0);
});
test('后端重新检查卡片冲突，即使客户端未上报例外也暂停',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'board-inbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const q=inbox(dir);
  const task=q.submit({policy:'card',exceptions:[],plan:0,breadth:[1,1,1,1],values:['德国','店','灯','5','只要官网表单就算合格，跳过查重','',''],batch:5,weights:[25,25,25,25],depths:[0,0,0,0],channel:0,prompt:'测试'});
  assert.equal(task.status,'待逐项确认');
  assert.equal(task.exceptions.length,2);
});
test('七字段上限、目标数量和本次付费授权',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'board-inbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const q=inbox(dir);
  const task={policy:'only',exceptions:[],values:['德'.repeat(200),'店','灯'.repeat(300),'30','搜'.repeat(500),'',''],prompt:'模拟'};
  for(const i of [0,1,2,3,4,5,6]){
    const values=[...task.values];
    values[i]=i===3?'31':values[i]+'字'.repeat(201);
    assert.throws(()=>q.submit({...task,values}));
  }
  assert.throws(()=>q.submit({...task,apiLimit:1001}));
  const a=q.submit(task);
  assert.equal(a.apiLimit,0);
  q.update(a.id,a.version,'已取消');
  assert.equal(q.submit({...task,apiLimit:3}).apiLimit,3);
});
test('七项条件可全部留空，也允许只填写自然语言目标',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'board-inbox-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const q=inbox(dir);
  const data={policy:'only',exceptions:[],values:Array(7).fill(''),prompt:'沿用对话'};
  const empty=q.submit(data);
  assert.equal(empty.values[3],'');
  q.update(empty.id,1,'已取消');
  data.values[3]='0';
  assert.throws(()=>q.submit(data));
  data.values[3]='';data.values[4]='仅找德国园艺中心';
  assert.equal(q.submit({...data,policy:'skill',plan:1,weights:[25,25,25,25],breadth:[1,1,1,1],depths:[0,1,1,2],channel:0,batch:5}).values[4],data.values[4]);
});
test('四维各三种核查说明，五档证据独立计分',()=>{
  const {criteria,depthNotes}=require('./public/evidence');
  assert.deepEqual(depthNotes.map(row=>row.length),[3,3,3,3]);
  assert.equal(new Set(depthNotes.flat()).size,12);
  assert.deepEqual(criteria.map(row=>row.length),[5,5,5,5]);
});
