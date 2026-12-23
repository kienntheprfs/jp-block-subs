// Convert model-relative timestamps into video time. Reject invalid/empty cues.
export function normalizeWhisperCues(result, offset, duration) {
  const chunks=Array.isArray(result?.chunks)?result.chunks:
    result?.text?[{timestamp:[0,duration],text:result.text}]:[];
  return chunks.flatMap(c=>{
    const text=String(c?.text||"").trim();
    if(!text) return [];
    const ts=Array.isArray(c.timestamp)?c.timestamp:[0,duration];
    const start=Number(ts[0]??0);
    const end=ts[1]==null?duration:Number(ts[1]);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||start>=duration) return [];
    return [{startTime:offset+start,endTime:offset+Math.min(end,duration),text}];
  });
}
