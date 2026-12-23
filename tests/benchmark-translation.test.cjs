const {test}=require('node:test');
const assert=require('node:assert/strict');
const mod=import('../tools/benchmark-translation.mjs');

test('translation benchmark scores identical output and reports provider metrics',async()=>{
 const {chrF,benchmarkTranslation}=await mod;
 assert.equal(chrF('Xin chào','Xin chào'),1);
 const result=benchmarkTranslation([{vi:'Xin chào'},{vi:'Bạn khỏe không?'}],{
  openai:{lines:['Xin chào','Bạn khỏe không?'],latencyMs:1200,requests:2,inputTokens:50,outputTokens:20},
  browser:{lines:['Chào bạn','Bạn có khỏe không?'],latencyMs:800,requests:2},
 });
 assert.equal(result.openai.chrF,1);
 assert.equal(result.openai.totalTokens,70);
 assert.equal(result.browser.latencyMs,800);
 assert.ok(result.browser.chrF<1);
});
