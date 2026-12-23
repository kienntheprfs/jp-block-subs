const {test}=require('node:test');
const assert=require('node:assert/strict');
const mod=import('../tools/benchmark-asr.mjs');

test('Japanese CER normalizes Unicode and ignores whitespace',async()=>{
 const {normalizeJapanese,levenshtein}=await mod;
 assert.equal(normalizeJapanese(' ﾃｽﾄ　日本 語 '),'テスト日本語');
 assert.equal(levenshtein('日本語','日本誤'),1);
});

test('ASR benchmark reports character error, timestamp drift and real-time factor',async()=>{
 const {benchmarkEngine}=await mod;
 const reference=[{startTime:1,endTime:2,text:'こんにちは'},{startTime:3,endTime:4,text:'日本語です'}];
 const actual={elapsedMs:5000,cues:[{startTime:1.1,endTime:2.2,text:'こんにちは'},{startTime:3,endTime:4.1,text:'日本語です'}]};
 const r=benchmarkEngine(reference,actual,10);
 assert.equal(r.cer,0);
 assert.equal(r.timestampMatched,2);
 assert.equal(r.timestampUnmatched,0);
 assert.ok(Math.abs(r.meanStartDriftMs-50)<1e-6);
 assert.ok(Math.abs(r.meanEndDriftMs-150)<1e-6);
 assert.equal(r.realTimeFactor,0.5);
});
