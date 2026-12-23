const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function createTranslator(translateBatch,statuses,updates=[]){
 const window={JPBlockSubs:{}};
 vm.runInNewContext(fs.readFileSync('src/core/translator.js','utf8'),{window,console});
 return new window.JPBlockSubs.PrefetchTranslator(translateBatch,(...args)=>updates.push(args),s=>statuses.push(s));
}
async function waitDone(statuses,count){
 for(let i=0;i<100;i++){
  if(statuses.filter(s=>s.state==='done').length>=count)return;
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 throw new Error('translator did not finish');
}

test('translator accumulates token and latency metrics across incremental cue batches',async()=>{
 const statuses=[];
 const translator=createTranslator(async({targetLines})=>({
  translations:targetLines.map(x=>'vi:'+x),mode:'groq',modelName:'llama',
  usage:{inputTokens:2,outputTokens:3,totalTokens:5},latencyMs:10,
 }),statuses);
 translator.setBlocks([{jpText:'一'},{jpText:'二'}],new Map());
 await waitDone(statuses,1);
 assert.equal(statuses.at(-1).metrics.totalTokens,5);
 translator.setBlocks([{jpText:'一'},{jpText:'二'},{jpText:'三'}],new Map(),true);
 await waitDone(statuses,2);
 assert.equal(statuses.at(-1).metrics.requests,2);
 assert.equal(statuses.at(-1).metrics.totalTokens,10);
 assert.equal(statuses.at(-1).metrics.latencyMs,20);
});

test('placeholder responses never enter translation cache or reach subtitle updates',async()=>{
 const statuses=[];
 const updates=[];
 const translator=createTranslator(async()=>({
  translations:['[Chưa dịch] こんにちは'],
  mode:'placeholder',
  modelName:'placeholder',
  warning:'Không có bộ dịch khả dụng'
 }),statuses,updates);
 translator.setBlocks([{jpText:'こんにちは'}],new Map());
 for(let i=0;i<100 && !statuses.some(s=>s.state==='error');i++){
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 assert.equal(statuses.at(-1).state,'error');
 assert.match(statuses.at(-1).message,/Không có bộ dịch khả dụng/);
 assert.equal(translator.getTranslatedCount(),0);
 assert.equal(translator.getTranslation(0),undefined);
 assert.equal(updates.length,0);
});
