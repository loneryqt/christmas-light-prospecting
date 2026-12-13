'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {resolveRules}=require('./public/rules');
const statuses=['待接收','执行中','已暂停','已取消','已完成','受阻'];
function inbox(dir=path.join(__dirname,'..','private','ai-inbox')){
  const file=path.join(dir,'task.json'), pulse=path.join(dir,'listening');
  const read=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
  function save(task){
    const tmp=file+'.'+crypto.randomUUID();
    fs.writeFileSync(tmp,JSON.stringify(task,null,2),'utf8');
    fs.renameSync(tmp,file);
    return task;
  }
  function locked(fn){
    fs.mkdirSync(dir,{recursive:true});
    const lock=file+'.lock';
    const fd=fs.openSync(lock,'wx');
    try{return fn(read())}finally{fs.closeSync(fd);fs.unlinkSync(lock)}
  }
  function submit(data){
    return locked(old=>{
      if(old && !['已取消','已完成'].includes(old.status))throw Error('请先处理当前任务');
      const {apiLimit=0,breadth,policy,exceptions:manual,plan,values,weights,depths,targets,channel,batch,prompt}=data;
      const ints=(a,n,lo,hi)=>Array.isArray(a)&&a.length===n&&a.every(x=>Number.isInteger(x)&&x>=lo&&x<=hi);
      if(!ints([apiLimit],1,0,1000)||!['only','skill','card'].includes(policy)||!Array.isArray(manual)||
        !manual.every(x=>typeof x==='string'&&x.trim())||manual.join('\n').length>500||
        (policy!=='card'&&manual.length)||(policy==='only'?[breadth,plan,weights,depths,targets,channel,batch].some(x=>x!==undefined):
        !ints(breadth,4,0,2)||!ints([plan,channel],2,0,2)||!ints(weights,4,0,100)||weights.reduce((a,b)=>a+b,0)!==100||
        !ints(depths,4,0,2)||(targets!==undefined&&(!ints(targets,4,0,25)||targets.some(x=>x%5)))||!ints([batch],1,1,50))||!Array.isArray(values)||values.length!==7||
        !values.every((x,i)=>typeof x==='string'&&x.length<=[200,200,300,2,500,200,200][i])||
        (values[3]!==''&&!ints([Number(values[3])],1,1,30))||typeof prompt!=='string'||!prompt.trim()||prompt.length>12000)throw Error('任务条件不完整');
      const {exceptions,findings}=resolveRules(data);
      return save({id:crypto.randomUUID(),created:new Date().toISOString(),status:exceptions.length?'待逐项确认':'待接收',decisions:[],apiLimit,breadth,policy,exceptions,findings,plan,values,weights,depths,targets,channel,batch,prompt,progress:'',version:1});
    });
  }
  function decide(id,version,index,approved,reason){
    return locked(t=>{
      if(!t||t.id!==id||t.version!==version||t.status!=='待逐项确认'||
        !Number.isInteger(index)||!t.exceptions[index]||t.decisions.some(d=>d.index===index)||
        typeof approved!=='boolean'||typeof reason!=='string'||!reason.trim())throw Error('请核对例外序号和用户决定');
      const decisions=[...t.decisions,{index,approved,reason,time:new Date().toISOString()}];
      const status=decisions.length===t.exceptions.length?'待接收':'待逐项确认';
      return save({...t,decisions,status,version:version+1,progress:decisions.map(d=>'第 '+(d.index+1)+' 项 '+(d.approved?'同意':'不采用')).join(' · ')});
    });
  }
  function update(id,version,status,progress,fromPage=false){
    return locked(t=>{
      if(!t||id!==t.id||version!==t.version)throw Error('任务已变化，请刷新查看');
      const allowed={'待逐项确认':['已取消'],'待接收':['执行中','已暂停','已取消'],'执行中':['执行中','已暂停','已取消','已完成','受阻'],'受阻':['待接收','已取消'],'已暂停':['待接收','已取消']};
      if(!statuses.includes(status)||!allowed[t.status]?.includes(status)||
        (fromPage&&!['已暂停','待接收','已取消'].includes(status)))throw Error('当前状态不支持此操作');
      return save({...t,status,progress:fromPage?t.progress:String(progress||''),version:t.version+1,updated:new Date().toISOString()});
    });
  }
  function state(){
    const task=read();
    return {task,listening:fs.existsSync(pulse)&&Date.now()-fs.statSync(pulse).mtimeMs<10000};
  }
  async function wait(seconds=120){
    fs.mkdirSync(dir,{recursive:true});
    const end=Date.now()+seconds*1000;
    while(Date.now()<end){
      const t=read();
      if(['待逐项确认','待接收'].includes(t?.status))return t;
      fs.writeFileSync(pulse,'');
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    return null;
  }
  return {read,decide,submit,update,state,wait};
}
module.exports={inbox};
