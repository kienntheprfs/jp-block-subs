const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const mod=require('./hls-module.cjs');
test('rendition and byte ranges',async()=>{
 const {parsePlaylist}=await mod;
 const p=parsePlaylist('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="ja",URI="ja.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=100\nv.m3u8','https://example.test/master.m3u8');
 assert.equal(p.audio[0].url,'https://example.test/ja.m3u8');
 const q=parsePlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4",BYTERANGE="40@5"\n#EXTINF:5,\n#EXT-X-BYTERANGE:100@20\na.m4s\n#EXTINF:5,\n#EXT-X-BYTERANGE:50\na.m4s\n#EXT-X-ENDLIST','https://example.test/a.m3u8');
 assert.deepEqual(q.segments.map(s=>s.bytes),[[20,119],[120,169]]);
 assert.equal(q.segments[0].map,'https://example.test/init.mp4'); assert.deepEqual(q.segments[0].mapBytes,[5,44]); assert.equal(q.ended,true);
});
test('reject encrypted and discontinuous playlists',async()=>{
 const {parsePlaylist}=await mod;
 for(const s of ['#EXT-X-KEY:METHOD=AES-128,URI="key"','#EXT-X-DISCONTINUITY','#EXTINF:0,\na.ts']) assert.throws(()=>parsePlaylist('#EXTM3U\n'+s,'https://example.test/'));
});
test('reject live',async()=>{
 const {hlsPcm}=await mod; const old=global.fetch;
 try {global.fetch=async url=>({ok:true,url,status:200,text:async()=> '#EXTM3U\n#EXTINF:2,\na.ts'});
 await assert.rejects(async()=>{for await(const x of hlsPcm('https://example.test/a.m3u8',{},new AbortController().signal)){}},/live/);
 } finally {global.fetch=old;}
});

test('master playlist selects Japanese audio from the active variant group',async()=>{
 const {hlsPcm}=await mod; const oldFetch=global.fetch; const seen=[];
 const master='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud-en",LANGUAGE="en",URI="en.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud-ja",LANGUAGE="ja",URI="ja.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="aud-ja"\nvideo.m3u8';
 const media='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\nseg.m4s\n#EXT-X-ENDLIST';
 global.fetch=async url=>{
  seen.push(String(url));
  const u=new URL(String(url));
  const body=u.pathname.endsWith('master.m3u8')?master:u.pathname.endsWith('ja.m3u8')?media:new ArrayBuffer(4);
  return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>body instanceof ArrayBuffer?body:new ArrayBuffer(4)};
 };
 const context={decodeAudioData:async()=>({length:32000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(32000)})};
 try { for await(const _ of hlsPcm('https://cdn.test/master.m3u8',context,new AbortController().signal)){} }
 finally {global.fetch=oldFetch;}
 assert.ok(seen.includes('https://cdn.test/ja.m3u8'));
 assert.ok(!seen.includes('https://cdn.test/video.m3u8'));
 assert.ok(!seen.includes('https://cdn.test/en.m3u8'));
});

test('HLS seek skips earlier segments and trims the segment crossing the seek point',async()=>{
 const {hlsPcm}=await mod; const oldFetch=global.fetch; const seen=[];
 const media='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\nseg0.m4s\n#EXTINF:2,\nseg1.m4s\n#EXTINF:2,\nseg2.m4s\n#EXT-X-ENDLIST';
 global.fetch=async url=>{
  const u=new URL(String(url)); seen.push(u.pathname);
  const body=u.pathname.endsWith('a.m3u8')?media:new ArrayBuffer(4);
  return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>body instanceof ArrayBuffer?body:new ArrayBuffer(4)};
 };
 const context={decodeAudioData:async buffer=>{
   const n=seen.at(-1).includes('seg1')?2:3;
   const samples=new Float32Array(32000).fill(n);
   return {length:samples.length,sampleRate:16000,numberOfChannels:1,getChannelData:()=>samples};
 }};
 try {
  const chunks=[]; for await(const c of hlsPcm('https://cdn.test/a.m3u8',context,new AbortController().signal,3)) chunks.push(c);
  assert.deepEqual(chunks.map(c=>c.mono.length),[16000,32000]);
  assert.equal(chunks[0].mono[0],2);
  assert.equal(chunks[1].mono[0],3);
  assert.ok(!seen.includes('/seg0.m4s'));
 } finally {global.fetch=oldFetch;}
});

test('variant audio group is respected instead of choosing an unrelated Japanese track',async()=>{
 const {hlsPcm}=await mod; const oldFetch=global.fetch; const seen=[];
 const master='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="ja",LANGUAGE="ja",URI="ja.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",LANGUAGE="en",URI="en.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="en"\nvideo.m3u8';
 const media='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:1,\nseg.m4s\n#EXT-X-ENDLIST';
 global.fetch=async url=>{
  seen.push(String(url)); const u=new URL(String(url));
  const body=u.pathname.endsWith('master.m3u8')?master:media;
  return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>new ArrayBuffer(4)};
 };
 const context={decodeAudioData:async()=>({length:16000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(16000)})};
 try {for await(const _ of hlsPcm('https://cdn.test/master.m3u8',context,new AbortController().signal)){} }
 finally {global.fetch=oldFetch;}
 assert.ok(seen.includes('https://cdn.test/en.m3u8'));
 assert.ok(!seen.includes('https://cdn.test/ja.m3u8'));
});

test('three-hour HLS VOD is consumed segment-by-segment without collecting decoded audio',async()=>{
 const {hlsPcm}=await mod; const oldFetch=global.fetch; const count=5400; let segmentFetches=0,decoded=0,totalSeconds=0;
 const lines=['#EXTM3U','#EXT-X-MAP:URI="init.mp4"'];
 for(let i=0;i<count;i++) lines.push('#EXTINF:2,',`seg${i}.m4s`);
 lines.push('#EXT-X-ENDLIST'); const media=lines.join('\n');
 global.fetch=async url=>{
  const u=new URL(String(url));
  const body=u.pathname.endsWith('long.m3u8')?media:new ArrayBuffer(4);
  if(u.pathname.endsWith('.m4s'))segmentFetches++;
  return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>body instanceof ArrayBuffer?body:new ArrayBuffer(4)};
 };
 const context={decodeAudioData:async()=>{decoded++;const samples=new Float32Array(32000);return {length:samples.length,sampleRate:16000,numberOfChannels:1,getChannelData:()=>samples};}};
 try { for await(const part of hlsPcm('https://cdn.test/long.m3u8',context,new AbortController().signal,0,10800)) totalSeconds+=part.duration; }
 finally {global.fetch=oldFetch;}
 assert.equal(decoded,count);
 assert.equal(segmentFetches,count);
 assert.equal(totalSeconds,10800);
});

test('master variant selection prefers Japanese audio group and AAC over higher-bitrate AC3',async()=>{
 const {hlsPcm}=await mod; const oldFetch=global.fetch; const seen=[];
 const master='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac-ja",LANGUAGE="ja",URI="ja-aac.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="ac3-en",LANGUAGE="en",URI="en-ac3.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="avc1.64002a,ec-3",AUDIO="ac3-en"\nvideo-ac3.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="avc1.64001e,mp4a.40.2",AUDIO="aac-ja"\nvideo-aac.m3u8';
 const media='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:1,\nseg.m4s\n#EXT-X-ENDLIST';
 global.fetch=async url=>{seen.push(String(url));const u=new URL(String(url));const body=u.pathname.endsWith('master.m3u8')?master:media;return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>new ArrayBuffer(4)};};
 const context={decodeAudioData:async()=>({length:16000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(16000)})};
 try{for await(const _ of hlsPcm('https://cdn.test/master.m3u8',context,new AbortController().signal)){} }finally{global.fetch=oldFetch;}
 assert.ok(seen.includes('https://cdn.test/ja-aac.m3u8'));
 assert.ok(!seen.includes('https://cdn.test/en-ac3.m3u8'));
});

test('HLS emits only the configured rolling window and signals remaining segments',async()=>{
 const {hlsPcm}=await mod;const oldFetch=global.fetch;let decoded=0;
 const media='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\nseg0.m4s\n#EXTINF:2,\nseg1.m4s\n#EXTINF:2,\nseg2.m4s\n#EXT-X-ENDLIST';
 global.fetch=async url=>{const u=new URL(String(url));const body=u.pathname.endsWith('window.m3u8')?media:new ArrayBuffer(4);return {ok:true,status:200,url:String(url),text:async()=>body,arrayBuffer:async()=>body instanceof ArrayBuffer?body:new ArrayBuffer(4)};};
 const context={decodeAudioData:async()=>{decoded++;return {length:32000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(32000)};}};
 const chunks=[];try{for await(const part of hlsPcm('https://cdn.test/window.m3u8',context,new AbortController().signal,0,3.5))chunks.push(part);}finally{global.fetch=oldFetch;}
 assert.equal(decoded,2);assert.deepEqual(chunks.slice(0,2).map(x=>x.duration),[2,1.5]);assert.equal(chunks.at(-1).moreAvailable,true);
});
