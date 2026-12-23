// Retry only transient failures. Caller supplies an idempotent or explicitly retryable request.
export async function retryRequest(request, {attempts=3, delay=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
  for(let i=0;i<attempts;i++) {
    let response;
    try { response=await request(); }
    catch(err) { if(i===attempts-1 || err?.name==="AbortError") throw err; }
    if(response && (![429,502,503,504].includes(response.status) || i===attempts-1)) return response;
    if(response?.body) await response.body.cancel().catch(()=>{});
    const seconds=Number(response?.headers?.get("Retry-After"));
    await delay(Number.isFinite(seconds)&&seconds>0?Math.min(seconds*1000,10000):Math.min(500*2**i,4000));
  }
  throw new Error("Không có lần thử hợp lệ");
}
