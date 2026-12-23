'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/core/translationDisplay.js', 'utf8');

function resolve(translation, status) {
  const window = { JPBlockSubs: {} };
  vm.runInNewContext(source, { window });
  return JSON.parse(JSON.stringify(window.JPBlockSubs.translationDisplay.resolve(translation, status)));
}

test('displays an actual Vietnamese translation when available even if a later request failed', () => {
  assert.deepEqual(
    resolve('  Xin chào  ', { state: 'error', message: 'Temporary provider error' }),
    { state: 'translated', text: 'Xin chào', title: '' }
  );
});

test('does not keep showing an endless pending message after all translators fail', () => {
  assert.deepEqual(
    resolve('', { state: 'error', message: 'Chrome Translator unavailable; no provider fallback configured' }),
    {
      state: 'error',
      text: 'Chưa có bản dịch',
      title: 'Chrome Translator unavailable; no provider fallback configured'
    }
  );
});

test('uses pending state only while a translation request can still complete', () => {
  assert.deepEqual(
    resolve('', { state: 'running' }),
    { state: 'pending', text: 'Đang dịch trước...', title: 'Bản dịch đang được xử lý' }
  );
});

test('does not flag an empty optional translation as a failure before translation starts', () => {
  assert.equal(resolve('', { state: 'idle' }).state, 'pending');
});
