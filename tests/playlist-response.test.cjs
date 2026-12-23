const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('extensionless HLS response is reused without refetching playlist',async()=>{
 const {hlsPcm}=await require('./hls-module.cjs');
 const url='https://cdn.test/signed?id=1';
 const initial={ok:true,url,text:async()=>'#EXTM3U\n#EXT-X-MAP:URI="init"\n#EXTINF:1,\nseg\n#EXT-X-ENDLIST'};
 const old=global.fetch, seen=[];
 global.fetch=async u=>{seen.push(String(u));return {ok:true,status:200,url:String(u),arrayBuffer:async()=>new ArrayBuffer(4)}};
 const context={decodeAudioData:async()=>({length:16000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(16000)})};
 try {let n=0;for await(const part of hlsPcm(url,context,new AbortController().signal,0,10,initial)) n+=part.duration;
 assert.equal(n,1);assert.deepEqual(seen,['https://cdn.test/init','https://cdn.test/seg']);}
 finally {global.fetch=old;}
});
test('interceptor detects extensionless playlist by MIME, not audio segments',async()=>{
 const events=[];
 const window={postMessage:m=>events.push(m),fetch:async url=>({ok:true,url,headers:{get:()=>url.includes('playlist')?'application/vnd.apple.mpegurl; charset=utf-8':'audio/mp4'}})};
 function XHR(){} XHR.prototype.open=function(){};XHR.prototype.send=function(){};
 vm.runInNewContext(fs.readFileSync('src/content/interceptor.js','utf8'),{window,XMLHttpRequest:XHR});
 await window.fetch('https://cdn.test/playlist?id=1');
 await window.fetch('https://cdn.test/segment');
 assert.equal(events.length,1);assert.equal(events[0].payload.url,'https://cdn.test/playlist?id=1');
});
