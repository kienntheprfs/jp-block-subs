// Extract ADTS AAC from clear single-program MPEG-TS.
export function extractTsAac(data) {
  if (!data.length || data.length % 188) throw new Error("Invalid TS size");
  let pmt=-1,audio=-1,size=0; const chunks=[];
  for(let i=0;i<data.length;i+=188) {
    if(data[i]!==0x47) throw new Error("Invalid TS sync");
    const pid=((data[i+1]&31)<<8)|data[i+2], start=!!(data[i+1]&64), af=(data[i+3]>>4)&3;
    if(!(af&1)) continue;
    if(data[i+3]&0xc0) throw new Error("Encrypted TS unsupported");
    let p=i+4+((af&2)?1+data[i+4]:0); const end=i+188;
    if(p>=end) continue;
    if((pid===0||pid===pmt)&&start) {
      p+=1+data[p]; if(p+12>end) continue;
      const limit=p+3+(((data[p+1]&15)<<8)|data[p+2])-4;
      if(limit>end) throw new Error("Split TS PSI unsupported");
      if(pid===0&&data[p]===0) {
        for(let j=p+8;j+4<=limit;j+=4) if(data[j]||data[j+1]) {pmt=((data[j+2]&31)<<8)|data[j+3];break;}
      } else if(pid===pmt&&data[p]===2) {
        let j=p+12+(((data[p+10]&15)<<8)|data[p+11]);
        while(j+5<=limit) {
          if(data[j]===15&&audio<0) audio=((data[j+1]&31)<<8)|data[j+2];
          j+=5+(((data[j+3]&15)<<8)|data[j+4]);
        }
      }
    } else if(pid===audio) {
      if(start) {
        if(p+9>end||data[p]||data[p+1]||data[p+2]!==1) throw new Error("Invalid AAC PES");
        p+=9+data[p+8];
      }
      if(p<end) {const c=data.subarray(p,end);chunks.push(c);size+=c.length;}
    }
  }
  if(!size) throw new Error("No ADTS AAC in TS");
  const out=new Uint8Array(size);let pos=0;
  for(const c of chunks) {out.set(c,pos);pos+=c.length;}
  return out;
}
