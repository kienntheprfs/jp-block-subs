import fs from 'node:fs';

export function normalizeJapanese(text) {
  return String(text ?? '').normalize('NFKC').toLocaleLowerCase('ja').replace(/\s+/gu, '');
}

export function levenshtein(a, b) {
  const left = Array.from(a), right = Array.from(b);
  let prev = Array.from({length:right.length+1},(_,i)=>i);
  for(let i=1;i<=left.length;i++) {
    const next=[i];
    for(let j=1;j<=right.length;j++) next[j]=Math.min(
      next[j-1]+1, prev[j]+1, prev[j-1]+(left[i-1]===right[j-1]?0:1)
    );
    prev=next;
  }
  return prev[right.length];
}

export function benchmarkEngine(reference, actual, audioDurationSec) {
  const refText=normalizeJapanese(reference.map(x=>x.text).join(''));
  const hypText=normalizeJapanese(actual.cues.map(x=>x.text).join(''));
  const edits=levenshtein(refText,hypText);
  const refCharCount=Array.from(refText).length;
  const used=new Set(), deltas=[];
  for(const ref of reference) {
    let best=-1, bestDistance=Infinity;
    for(let i=0;i<actual.cues.length;i++) {
      if(used.has(i)) continue;
      const cue=actual.cues[i];
      const distance=Math.abs(Number(cue.startTime)-Number(ref.startTime));
      if(distance<bestDistance) {best=i;bestDistance=distance;}
    }
    if(best>=0) {
      used.add(best);
      const cue=actual.cues[best];
      deltas.push({startMs:Math.abs(Number(cue.startTime)-Number(ref.startTime))*1000,
        endMs:Math.abs(Number(cue.endTime)-Number(ref.endTime))*1000});
    }
  }
  const mean=key=>deltas.length?deltas.reduce((sum,x)=>sum+x[key],0)/deltas.length:null;
  const duration=Number(audioDurationSec)||0, elapsed=Number(actual.elapsedMs)||0;
  return {
    referenceChars:refCharCount,
    hypothesisChars:Array.from(hypText).length,
    cer:refCharCount?edits/refCharCount:null,
    timestampMatched:deltas.length,
    timestampUnmatched:Math.max(0,reference.length-deltas.length),
    meanStartDriftMs:mean('startMs'), meanEndDriftMs:mean('endMs'),
    elapsedMs:elapsed, audioDurationSec:duration,
    realTimeFactor:duration>0&&elapsed>0?elapsed/(duration*1000):null,
  };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const input=JSON.parse(fs.readFileSync(process.argv[2]||'', 'utf8'));
  if(!Array.isArray(input.reference)||!input.engines||typeof input.engines!=='object') {
    throw new Error('Input schema: {audioDurationSec, reference:[{startTime,endTime,text}], engines:{name:{elapsedMs,cues:[...]}}}');
  }
  const report={audioId:input.audioId||'sample',audioDurationSec:input.audioDurationSec,results:{}};
  for(const [name,result] of Object.entries(input.engines)) report.results[name]=benchmarkEngine(input.reference,result,input.audioDurationSec);
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
