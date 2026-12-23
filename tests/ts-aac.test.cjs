const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const mod=import('data:text/javascript;base64,'+fs.readFileSync('src/offscreen/ts-aac.js').toString('base64'));
function packet(pid,payload) {
 const p=new Uint8Array(188).fill(255); p[0]=0x47;p[1]=0x40|(pid>>8);p[2]=pid&255;
 const pad=183-payload.length;p[3]=0x30;p[4]=pad;if(pad) p[5]=0;
 p.set(payload,5+pad);return p;
}
test('extract AAC from TS PAT/PMT and reject invalid input',async()=>{
 const {extractTsAac}=await mod;
 const pat=packet(0,[0,0,0xb0,13,0,1,0xc1,0,0,0,1,0xf0,0,0,0,0,0]);
 const pmt=packet(4096,[0,2,0xb0,23,0,1,0xc1,0,0,0xe1,0,0xf0,0,0x1b,0xe1,0,0xf0,0,15,0xe1,1,0xf0,0,0,0,0,0]);
 const aud=packet(257,[0,0,1,0xc0,0,0,0x80,0,0,0xff,0xf1,0x50,0x80]);
 const ts=new Uint8Array(564);ts.set(pat);ts.set(pmt,188);ts.set(aud,376);
 assert.deepEqual([...extractTsAac(ts)],[255,241,80,128]);
 assert.throws(()=>extractTsAac(new Uint8Array(188)),/sync/);
});
