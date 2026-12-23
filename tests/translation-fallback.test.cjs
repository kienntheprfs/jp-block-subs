const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/background/service-worker.js','utf8');
const handler = source.slice(source.indexOf('async function handleTranslateBatch('), source.indexOf('function normalizeBaseUrl('));
function setup(settings, api, browser) {
  const calls=[];
  const context=vm.createContext({
    getSettings:async()=>settings,
    translateBatchOpenAI:async(c,ctx,lines)=>{calls.push({provider:c.translateProvider,key:c.apiKey,url:c.apiBaseUrl});return api(c,ctx,lines);},
    translateBatchBrowser:async(lines)=>{calls.push({provider:'browser'});return browser(lines);}
  });
  vm.runInContext(handler,context);
  return {run:context.handleTranslateBatch,calls};
}
test('browser Translator API is the shipped default and placeholders are disabled',()=>{
  const start=source.indexOf('const DEFAULT_SETTINGS = {');
  const end=source.indexOf('\n};',start)+3;
  const declaration=source.slice(start,end);
  assert.ok(start>=0 && end>start,'DEFAULT_SETTINGS declaration should exist');
  const context=vm.createContext({});
  vm.runInContext(declaration+'; globalThis.defaults = DEFAULT_SETTINGS;',context);
  const defaults=JSON.parse(JSON.stringify(context.defaults));
  assert.equal(defaults.translateProvider,'browser');
  assert.equal(defaults.translateBrowserFallback,true);
  assert.equal(defaults.enableFallbackMock,false);
});
test('ordered fallback uses separate credentials and stops at first success',async()=>{
  const {run,calls}=setup({translateProvider:'openai',apiKey:'primary',apiBaseUrl:'https://a.test',modelName:'a',
    translateBrowserFallback:true,translateFallbacks:[{translateProvider:'groq',apiKey:'second',apiBaseUrl:'https://b.test',modelName:'b'},
    {translateProvider:'local',apiKey:'',apiBaseUrl:'http://localhost',modelName:'c'}]},
    async c=>{if(c.translateProvider==='openai')throw Error('429');return {translations:['Xin chào']};},async()=>{throw Error('unavailable');});
  const r=await run({targetLines:['こんにちは']});
  assert.equal(r.mode,'groq');assert.deepEqual(calls.map(x=>x.provider),['browser','openai','groq']);assert.deepEqual(calls.slice(1).map(x=>x.key),['primary','second']);
});
test('browser preferred before configured providers; no implicit key reuse',async()=>{
  const {run,calls}=setup({translateProvider:'openai',apiKey:'secret',apiBaseUrl:'https://a.test',modelName:'a',
    translateFallbacks:[{translateProvider:'groq',apiBaseUrl:'https://b.test',modelName:'b'}],translateBrowserFallback:true},
    async()=>{throw Error('offline');},async()=>['Xin chào']);
  const r=await run({targetLines:['こんにちは']});
  assert.equal(r.mode,'browser');assert.deepEqual(calls.map(x=>x.provider),['browser']);
});
test('browser failure uses explicitly configured main API key as fallback',async()=>{
  const {run,calls}=setup({translateProvider:'browser',apiKey:'configured',apiBaseUrl:'https://a.test',modelName:'a',
    translateFallbacks:[],enableFallbackMock:false},
    async()=>({translations:['Xin chào']}),async()=>{throw Error('pending');});
  const r=await run({targetLines:['こんにちは']});
  assert.equal(r.mode,'openai-compatible');
  assert.deepEqual(calls.map(x=>x.provider),['browser','openai-compatible']);
  assert.equal(calls[1].key,'configured');
});
test('no fallback returns failure rather than silently sending placeholder',async()=>{
  const {run}=setup({translateProvider:'openai',apiKey:'',apiBaseUrl:'https://a.test',modelName:'a',translateBrowserFallback:false,enableFallbackMock:false},async()=>{},async()=>{});
  assert.equal((await run({targetLines:['こんにちは']})).ok,false);
});
