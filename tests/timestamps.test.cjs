const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const mod=import('data:text/javascript;base64,'+fs.readFileSync('src/offscreen/timestamps.js').toString('base64'));
test('Whisper timestamps offset, open end and clamp',async()=>{
 const {normalizeWhisperCues:n}=await mod;
 assert.deepEqual(n({chunks:[{timestamp:[1,2],text:' 日本 '},{timestamp:[3,null],text:'語'},{timestamp:[4,20],text:'文'}]},30,5),[
 {startTime:31,endTime:32,text:'日本'},{startTime:33,endTime:35,text:'語'},{startTime:34,endTime:35,text:'文'}]);
});
test('invalid and empty timestamps are discarded',async()=>{
 const {normalizeWhisperCues:n}=await mod;
 assert.deepEqual(n({chunks:[{timestamp:[-1,1],text:'a'},{timestamp:[3,2],text:'b'},{timestamp:[8,9],text:'c'},{text:' '}]},0,5),[]);
 assert.deepEqual(n({text:'hello'},10,2),[{startTime:10,endTime:12,text:'hello'}]);
});
