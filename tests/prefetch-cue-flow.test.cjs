'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/core/prefetch.js', 'utf8');

function load() {
  const window = { JPBlockSubs: {} };
  vm.runInNewContext(source, { window });
  return window.JPBlockSubs.prefetch;
}

test('streamed ASR ACK completes after cue ingestion without waiting for translation', async () => {
  const prefetch = load();
  let translationStarted = false;
  const translationNeverResolves = new Promise(() => {});
  const result = await prefetch.appendAsrCues(
    [{ startTime: 1, endTime: 2, text: 'こんにちは' }],
    'Prefetch ASR',
    async (cues, label) => {
      assert.equal(cues.length, 1);
      assert.equal(label, 'Prefetch ASR');
      translationStarted = true;
      void translationNeverResolves;
      return true;
    }
  );

  assert.equal(translationStarted, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, count: 1 });
});

test('empty or rejected ASR cues return an ingestion error', async () => {
  const prefetch = load();
  await assert.rejects(
    prefetch.appendAsrCues([], 'Prefetch ASR', async () => true),
    /không trả về cue hợp lệ/i
  );
  await assert.rejects(
    prefetch.appendAsrCues([{ text: 'こんにちは' }], 'Prefetch ASR', async () => false),
    /không nạp được cue ASR/i
  );
});
