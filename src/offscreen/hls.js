// Clear HLS VOD: fMP4 audio or MPEG-TS ADTS AAC. No DRM/key handling.
import { extractTsAac } from './ts-aac.js';
export function parsePlaylist(text, base) {
  if (!text.trimStart().startsWith("#EXTM3U")) throw new Error("Không phải HLS");
  const attrs = s => Object.fromEntries([...s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map(m => [m[1],m[2].replace(/^"|"$/g,"")]));
  const lines = text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const audio = [], segments = [];
  let map = null, mapBytes = null, duration = null, range = null, previousEnd = 0, previousUrl = "", pendingVariant = null;
  const variants = [];
  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:") && attrs(line.slice(11)).METHOD !== "NONE") throw new Error("HLS mã hóa không được hỗ trợ");
    if (line.startsWith("#EXT-X-DISCONTINUITY")) throw new Error("HLS discontinuity chưa hỗ trợ");
    if (line.startsWith("#EXT-X-MEDIA:")) {
      const a=attrs(line.slice(13));
      if(a.TYPE==="AUDIO" && a.URI) audio.push({...a,url:new URL(a.URI,base).href});
    } else if(line.startsWith("#EXT-X-STREAM-INF:")) pendingVariant=attrs(line.slice(18));
    else if(line.startsWith("#EXT-X-MAP:")) {
      const a=attrs(line.slice(11));
      if (!a.URI) throw new Error("Thiếu init segment");
      map=new URL(a.URI,base).href;
      mapBytes=null;
      if(a.BYTERANGE) {
        const [len,off]=a.BYTERANGE.split("@").map(Number);
        if(!Number.isSafeInteger(len)||len<=0||!Number.isSafeInteger(off)||off<0) throw new Error("Init byte range không hợp lệ; cần offset tường minh");
        mapBytes=[off,off+len-1];
      }
    } else if(line.startsWith("#EXTINF:")) duration=Number(line.slice(8).split(",")[0]);
    else if(line.startsWith("#EXT-X-BYTERANGE:")) range=line.slice(17);
    else if(!line.startsWith("#")) {
      const url=new URL(line,base).href;
      if(pendingVariant) { variants.push({...pendingVariant,url}); pendingVariant=null; continue; }
      if(duration===null || !Number.isFinite(duration) || duration<=0) throw new Error("Duration HLS không hợp lệ");
      let bytes=null;
      if(range) {
        const [len,off]=range.split("@").map(Number);
        if(!Number.isSafeInteger(len)||len<=0||(off===undefined&&previousUrl!==url)) throw new Error("Byte range không hợp lệ");
        const start=off===undefined?previousEnd:off;
        if(!Number.isSafeInteger(start)||start<0) throw new Error("Byte range không hợp lệ");
        bytes=[start,start+len-1]; previousEnd=start+len; previousUrl=url;
      } else { previousEnd=0; previousUrl=""; }
      segments.push({url,duration,map,mapBytes,bytes}); duration=null; range=null;
    }
  }
  return {audio,variants,segments,master:lines.some(s=>s.startsWith("#EXT-X-STREAM-INF:")),ended:lines.includes("#EXT-X-ENDLIST")};
}
async function get(url,signal,range) {
  if(!/^https?:/.test(url)) throw new Error("URL HLS không hỗ trợ");
  const r=await fetch(url,{signal,credentials:"include",headers:range?{Range:"bytes="+range.join("-")}:{}});
  if(!r.ok || (range && r.status!==206)) throw new Error("HLS HTTP "+r.status);
  return r;
}
export async function* hlsPcm(url,context,signal,startAtSec=0,maxDurationSec=120,initialResponse=null) {
  let currentUrl=url, response, p;
  // Resolve nested master playlists and select the audio rendition belonging
  // to the chosen variant's AUDIO group. Avoid downloading video when a
  // separate audio rendition is available.
  for(let depth=0;depth<4;depth++) {
    response=depth===0 && initialResponse ? initialResponse : await get(currentUrl,signal);
    p=parsePlaylist(await response.text(),response.url);
    if(!p.master) break;
    const japaneseGroups=new Set(p.audio.filter(a=>/^ja(?:-|$)/i.test(a.LANGUAGE||"")).map(a=>a["GROUP-ID"]));
    const codecScore=v=>/mp4a\.40\.2/i.test(v.CODECS||"")?3:/mp4a\./i.test(v.CODECS||"")?2:0;
    const variant=p.variants.slice().sort((a,b)=>
      Number(japaneseGroups.has(b.AUDIO))-Number(japaneseGroups.has(a.AUDIO)) ||
      codecScore(b)-codecScore(a) ||
      (Number(b.BANDWIDTH)||0)-(Number(a.BANDWIDTH)||0)
    )[0];
    if(!variant) throw new Error("Master HLS không có variant URI hợp lệ");
    const groupTracks=p.audio.filter(a=>!variant.AUDIO || a["GROUP-ID"]===variant.AUDIO);
    const track=groupTracks.find(a=>/^ja(?:-|$)/i.test(a.LANGUAGE||"")) ||
      groupTracks.find(a=>a.DEFAULT==="YES") || groupTracks[0];
    currentUrl=track?.url || variant.url;
    if(depth===3) throw new Error("Master HLS lồng quá sâu");
  }
  if(p.master) throw new Error("Không phân giải được master HLS");
  if(!p.ended) throw new Error("HLS live chưa hỗ trợ prefetch");
  if(!p.segments.length) throw new Error("HLS không có segment");
  let initUrl=null,initBytes=null,init=null,elapsed=0;
  const requestedStart=Math.max(0,Number(startAtSec)||0);
  const windowDuration=Number.isFinite(Number(maxDurationSec))?Math.max(0,Number(maxDurationSec)):Infinity;
  const windowEnd=requestedStart+windowDuration;
  let yieldedDuration=0,moreAvailable=false;
  for(const seg of p.segments) {
    const segmentStart=elapsed;
    elapsed+=seg.duration;
    if(elapsed<=requestedStart) continue;
    if(segmentStart>=windowEnd) { moreAvailable=true; break; }
    if(seg.map && (seg.map!==initUrl || JSON.stringify(seg.mapBytes)!==JSON.stringify(initBytes))) {
      init=await (await get(seg.map,signal,seg.mapBytes)).arrayBuffer();
      initUrl=seg.map; initBytes=seg.mapBytes;
    }
    const data=await (await get(seg.url,signal,seg.bytes)).arrayBuffer();
    let audioData;
    if(seg.map) {
      const combined=new Uint8Array(init.byteLength+data.byteLength);
      combined.set(new Uint8Array(init)); combined.set(new Uint8Array(data),init.byteLength);
      audioData=combined.buffer;
    } else audioData=extractTsAac(new Uint8Array(data)).buffer;
    const decoded=await context.decodeAudioData(audioData);
    const mono=new Float32Array(decoded.length);
    for(let ch=0;ch<decoded.numberOfChannels;ch++) {
      const c=decoded.getChannelData(ch);
      for(let i=0;i<mono.length;i++) mono[i]+=c[i]/decoded.numberOfChannels;
    }
    // Playlist durations define the video timeline; decoded frames may include
    // encoder padding. Trim the first segment at the requested video position.
    const length=Math.round(seg.duration*decoded.sampleRate);
    const aligned=new Float32Array(length);
    aligned.set(mono.subarray(0,length));
    const trim=Math.min(length,Math.max(0,Math.round((requestedStart-segmentStart)*decoded.sampleRate)));
    const windowRemaining=Math.max(0,windowDuration-yieldedDuration);
    const windowSamples=Number.isFinite(windowRemaining)?Math.min(length-trim,Math.max(0,Math.round(windowRemaining*decoded.sampleRate))):length-trim;
    if(windowSamples>0) {
      const output=aligned.slice(trim,trim+windowSamples);
      const duration=output.length/decoded.sampleRate;
      yield {mono:output,rate:decoded.sampleRate,duration};
      yieldedDuration+=duration;
    }
    if(windowSamples<length-trim) { moreAvailable=true; break; }
  }
  if(requestedStart>=elapsed) throw new Error("Vị trí tua nằm ngoài thời lượng HLS đã phát hành");
  if(moreAvailable) yield {moreAvailable:true};
}
