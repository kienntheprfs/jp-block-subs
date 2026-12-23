const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const context={window:{},requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}};
vm.runInNewContext(fs.readFileSync('src/core/sync.js','utf8'),context);
const {VideoSyncController}=context.window.JPBlockSubs.sync;
test('frame mediaTime drives subtitle selection, seek and offset use currentTime',()=>{
 let callback,selected=[];const video={currentTime:0,paused:false,ended:false,addEventListener(){},removeEventListener(){},requestVideoFrameCallback(fn){callback=fn;return 1},cancelVideoFrameCallback(){}};
 const sync=new VideoSyncController(i=>selected.push(i));
 sync.setBlocks([{startTime:1,endTime:2,displayStart:1,displayEnd:2},{startTime:2,endTime:3,displayStart:2,displayEnd:3}]);
 sync.attach(video);callback(123,{mediaTime:1.5});assert.equal(selected.at(-1),0);
 callback(124,{mediaTime:2.1});assert.equal(selected.at(-1),1);
 video.currentTime=1.4;sync.evaluate();assert.equal(selected.at(-1),0);
 sync.setOffset(.5);assert.equal(selected.at(-1),-1);sync.detach();
});
