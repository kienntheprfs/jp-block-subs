const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function loadSync(){
 const window={JPBlockSubs:{}};
 const context={window,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},console};
 vm.runInNewContext(fs.readFileSync('src/core/sync.js','utf8'),context);
 return window.JPBlockSubs.sync;
}

test('binary search respects half-open cue boundaries and gaps',()=>{
 const {findBlockIndex}=loadSync();
 const blocks=[{displayStart:1,displayEnd:2},{displayStart:2.2,displayEnd:3.5}];
 assert.equal(findBlockIndex(blocks,0.99),-1);
 assert.equal(findBlockIndex(blocks,1),0);
 assert.equal(findBlockIndex(blocks,1.999),0);
 assert.equal(findBlockIndex(blocks,2),-1);
 assert.equal(findBlockIndex(blocks,2.2),1);
 assert.equal(findBlockIndex(blocks,3.5),-1);
});

test('video offset maps currentTime to subtitle timeline without changing playback',()=>{
 const {VideoSyncController}=loadSync();
 const seen=[];
 const controller=new VideoSyncController(index=>seen.push(index));
 const video={currentTime:10.4,paused:true,ended:false,addEventListener(){},removeEventListener(){}};
 controller.attach(video);
 controller.setBlocks([{displayStart:0,displayEnd:1},{displayStart:1,displayEnd:2}]);
 controller.setOffset(10);
 assert.equal(controller.activeIndex,0);
 assert.deepEqual(seen,[0]);
 assert.equal(video.currentTime,10.4);
 controller.detach();
});
