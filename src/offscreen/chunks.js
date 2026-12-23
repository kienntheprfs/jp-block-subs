// Bounded PCM transport. Input is mono 16 kHz; offsets use sample counts.
export async function* pcmChunks(parts, size=480000) {
  if (!Number.isSafeInteger(size) || size<=0) throw new Error("Invalid chunk size");
  let buf=new Float32Array(size), used=0, offset=0, pending=null;
  for await (const part of parts) {
    let pos=0;
    while(pos<part.length) {
      const n=Math.min(size-used,part.length-pos);
      buf.set(part.subarray(pos,pos+n),used); used+=n; pos+=n;
      if(used===size) {
        if(pending) yield {...pending,finalize:false};
        pending={pcm:buf,offset}; offset+=used;
        buf=new Float32Array(size); used=0;
      }
    }
  }
  if(used) {
    if(pending) yield {...pending,finalize:false};
    pending={pcm:buf.slice(0,used),offset};
  }
  if(pending) yield {...pending,finalize:true};
}

// Slice mono PCM at a video-time offset while preserving the caller's timeline origin.
export function slicePcmFromOffset(pcm, offsetSec, sampleRate=16000) {
  if (!(pcm instanceof Float32Array) || !Number.isFinite(sampleRate) || sampleRate<=0) throw new Error("Invalid PCM input");
  const skip=Math.min(pcm.length,Math.max(0,Math.round((Number(offsetSec)||0)*sampleRate)));
  return pcm.subarray(skip);
}

// Read a single-file media source without allowing unbounded MP4 buffering.
export async function readResponseLimited(response, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes<=0) throw new Error("Invalid media size limit");
  const declared=Number(response?.headers?.get?.("content-length"))||0;
  if(declared>maxBytes) throw new Error(`Media vượt giới hạn prefetch (${declared} > ${maxBytes} bytes)`);
  if(!response?.body?.getReader) {
    const data=await response.arrayBuffer();
    if(data.byteLength>maxBytes) throw new Error(`Media vượt giới hạn prefetch (${data.byteLength} > ${maxBytes} bytes)`);
    return data;
  }
  const reader=response.body.getReader(),parts=[];let total=0;
  try {
    while(true) {
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>maxBytes) { await reader.cancel(); throw new Error(`Media vượt giới hạn prefetch (${total} > ${maxBytes} bytes)`); }
      parts.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const merged=new Uint8Array(total);let offset=0;
  for(const part of parts){merged.set(part,offset);offset+=part.byteLength;}
  return merged.buffer;
}
