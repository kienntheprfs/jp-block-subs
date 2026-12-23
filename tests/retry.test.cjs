const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const mod=import('data:text/javascript;base64,'+fs.readFileSync('src/background/retry.js').toString('base64'));
test('transient retry and permanent failure',async()=>{
 const {retryRequest}=await mod; let calls=0; const delays=[];
 const r=await retryRequest(async()=>new Response('',{status:++calls<3?429:200}),{delay:async n=>delays.push(n)});
 assert.equal(r.status,200); assert.equal(calls,3); assert.deepEqual(delays,[500,1000]);
 calls=0; const bad=await retryRequest(async()=>{calls++;return new Response('',{status:401})},{delay:async()=>{}});
 assert.equal(bad.status,401); assert.equal(calls,1);
});
test('abort is not retried',async()=>{
 const {retryRequest}=await mod; let calls=0;
 await assert.rejects(()=>retryRequest(async()=>{calls++;throw new DOMException('cancel','AbortError')},{delay:async()=>{}}),{name:'AbortError'});
 assert.equal(calls,1);
});
