const fs=require('node:fs');
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const dep=url(fs.readFileSync('src/offscreen/ts-aac.js','utf8'));
const source=fs.readFileSync('src/offscreen/hls.js','utf8').replace("'./ts-aac.js'",JSON.stringify(dep));
module.exports=import(url(source));
