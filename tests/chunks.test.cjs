const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const mod=import('data:text/javascript;base64,'+fs.readFileSync('src/offscreen/chunks.js').toString('base64'));
test('chunk boundaries, offsets and finalization',async()=>{
 const {pcmChunks}=await mod;
 for(const n of [0,1,4,5,8,9,21]){
  const input=Float32Array.from({length:n},(_,i)=>i);
  const out=[]; for await(const c of pcmChunks([input.subarray(0,3),input.subarray(3)],4)) out.push(c);
  assert.deepEqual(out.flatMap(c=>Array.from(c.pcm)),Array.from(input));
  out.forEach((c,i)=>{assert.equal(c.offset,i*4);assert.equal(c.finalize,i===out.length-1)});
 }
});
test('invalid size rejected',async()=>{const {pcmChunks}=await mod; await assert.rejects(async()=>{for await(const c of pcmChunks([],0)){}},/Invalid/)});

test('seek offset slices PCM by sample index without changing sample values',async()=>{
 const {slicePcmFromOffset}=await mod;
 const pcm=Float32Array.from({length:10},(_,i)=>i);
 assert.deepEqual(Array.from(slicePcmFromOffset(pcm,0.3,10)),[3,4,5,6,7,8,9]);
 assert.deepEqual(Array.from(slicePcmFromOffset(pcm,0.9,10)),[9]);
 assert.equal(slicePcmFromOffset(pcm,1,10).length,0);
});

test('single-file media reader enforces a bounded memory budget',async()=>{
 const {readResponseLimited}=await mod;
 const ok=await readResponseLimited(new Response(new Uint8Array([1,2,3])),3);
 assert.deepEqual(Array.from(new Uint8Array(ok)),[1,2,3]);
 await assert.rejects(()=>readResponseLimited(new Response(new Uint8Array(8)),4),/vượt giới hạn/);
 await assert.rejects(()=>readResponseLimited(new Response(new Uint8Array(2),{headers:{'content-length':'8'}}),4),/vượt giới hạn/);
});
