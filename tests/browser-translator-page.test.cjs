const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/popup/translator-setup.js', 'utf8');
function setup() {
  let click, listener, creationOptions, resolveCreate;
  let nextTimerId = 0;
  const timers = [];
  const status = {};
  const button = { addEventListener: (_, fn) => { click = fn; }, disabled: false };
  const translator = { translate: async s => 'vi:' + s, destroy() {} };
  const context = vm.createContext({
    document: { getElementById: id => id === 'prepare' ? button : status },
    chrome: { runtime: { onMessage: { addListener: fn => { listener = fn; } } } },
    Translator: {
      create: options => {
        creationOptions = options;
        return new Promise(resolve => { resolveCreate = () => resolve(translator); });
      }
    },
    AbortController,
    setTimeout: (fn, delay) => {
      const id = ++nextTimerId;
      timers.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout: id => {
      const timer = timers.find(item => item.id === id);
      if (timer) timer.cleared = true;
    }
  });
  vm.runInContext(source, context);
  return {
    click, listener, status, button, timers,
    get creationOptions() { return creationOptions; },
    finishCreate() { resolveCreate(); }
  };
}
test('page rejects requests before activation and translates after successful setup', async () => {
  const page = setup();
  let response;
  const msg = { target: 'browser-translator-page', type: 'BROWSER_TRANSLATE_BATCH', targetLines: ['こんにちは'] };
  assert.equal(page.listener(msg, {}, r => { response = r; }), false);
  assert.equal(response.ok, false);

  const setupPromise = page.click();
  assert.equal(typeof page.creationOptions.monitor, 'function');
  page.creationOptions.monitor({
    addEventListener: (name, callback) => callback({ loaded: 1, total: 1 })
  });
  assert.match(page.status.textContent, /đã tải gói dịch 100%.*đang khởi tạo/i);
  page.finishCreate();
  await setupPromise;
  assert.match(page.status.textContent, /thành công/);

  const result = await new Promise(resolve => assert.equal(page.listener(msg, {}, resolve), true));
  assert.equal(result.ok, true);
  assert.equal(result.translations[0], 'vi:こんにちは');
});
test('a completed download that never creates a session times out with fallback guidance', async () => {
  const page = setup();
  const setupPromise = page.click();
  page.creationOptions.monitor({
    addEventListener: (name, callback) => callback({ loaded: 1, total: 1 })
  });
  const watchdog = page.timers.find(timer => timer.delay === 45000 && !timer.cleared);
  assert.ok(watchdog, '45-second post-download watchdog should be armed');
  watchdog.fn();
  await setupPromise;
  assert.match(page.status.textContent, /không hoàn tất khởi tạo sau 45 giây/i);
  assert.match(page.status.textContent, /provider dự phòng/i);
  assert.equal(page.button.disabled, false);
});

test('unrelated messages are ignored', () => {
  const { listener } = setup();
  assert.equal(listener({ target: 'other' }, {}, () => assert.fail()), false);
});
