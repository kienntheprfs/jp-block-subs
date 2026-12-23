'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/core/videoFinder.js', 'utf8');

function createHarness(videos = []) {
  const resizeObservers = [];
  const mutationObservers = [];
  const timers = [];
  let nextTimerId = 0;
  const listeners = new Map();
  const document = {
    fullscreenElement: null,
    documentElement: {},
    body: {},
    querySelectorAll: selector => selector === 'video' ? videos : [],
    addEventListener: (name, callback) => listeners.set(name, callback),
  };
  const window = {
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: name => listeners.delete(name),
    getComputedStyle: () => ({ position: 'relative' }),
  };

  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; mutationObservers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }

  class FakeResizeObserver {
    constructor(callback) { this.callback = callback; resizeObservers.push(this); }
    observe(target) { (this.targets ||= new Set()).add(target); }
    disconnect() { this.disconnected = true; }
  }

  const context = vm.createContext({
    window,
    document,
    MutationObserver: FakeMutationObserver,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: callback => callback(),
    setTimeout: (callback, delay) => {
      const timer = { id: ++nextTimerId, callback, delay, cleared: false };
      timers.push(timer);
      return timer.id;
    },
    clearTimeout: id => {
      const timer = timers.find(item => item.id === id);
      if (timer) timer.cleared = true;
    },
    console,
  });
  vm.runInContext(source, context);
  return { finder: window.JPBlockSubs.videoFinder, resizeObservers, mutationObservers, listeners, timers };
}

function makeVideo(width, height) {
  return {
    rect: { width, height },
    parentElement: { rect: { width, height } },
    paused: true,
    ended: false,
    readyState: 0,
    getBoundingClientRect() { return this.rect; },
  };
}

test('detects a video when its layout size grows after initial DOM insertion', () => {
  const video = makeVideo(0, 0);
  const { finder, resizeObservers } = createHarness([video]);
  const changes = [];

  const stop = finder.watchVideos(candidate => changes.push(candidate));
  assert.equal(changes.length, 0);
  assert.equal(finder.findBestVideo(), null);
  assert.equal(resizeObservers.length, 1);
  assert.ok(resizeObservers[0].targets.has(video));
  assert.ok(resizeObservers[0].targets.has(video.parentElement));

  video.rect = { width: 988, height: 550 };
  resizeObservers[0].callback([{ target: video }]);

  assert.equal(changes.length, 1);
  assert.equal(changes[0], video);
  stop();
  assert.equal(resizeObservers[0].disconnected, true);
});

test('rescans delayed CSS/transform layout changes even without a ResizeObserver callback', () => {
  const video = makeVideo(0, 0);
  const { finder, timers } = createHarness([video]);
  const changes = [];
  const stop = finder.watchVideos(candidate => changes.push(candidate));

  video.rect = { width: 988, height: 550 };
  const retry = timers.find(timer => timer.delay === 750);
  assert.ok(retry);
  retry.callback();

  assert.equal(changes.length, 1);
  assert.equal(changes[0], video);
  stop();
  assert.ok(timers.every(timer => timer.cleared));
});

test('observes videos added after startup when the DOM changes', () => {
  const videos = [];
  const { finder, resizeObservers, mutationObservers } = createHarness(videos);
  const changes = [];
  finder.watchVideos(candidate => changes.push(candidate));

  const video = makeVideo(640, 360);
  videos.push(video);
  mutationObservers[0].callback([]);

  assert.ok(resizeObservers[0].targets.has(video));
  assert.equal(changes.length, 1);
  assert.equal(changes[0], video);
});

test('keeps working when ResizeObserver is unavailable', () => {
  const video = makeVideo(640, 360);
  const resizeObservers = [];
  const mutationObservers = [];
  const timers = [];
  const document = {
    fullscreenElement: null,
    documentElement: {},
    body: {},
    querySelectorAll: () => [video],
    addEventListener() {},
  };
  const window = { addEventListener() {}, removeEventListener() {}, getComputedStyle: () => ({ position: 'relative' }) };
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; mutationObservers.push(this); }
    observe() {}
    disconnect() {}
  }

  const context = vm.createContext({
    window, document, MutationObserver: FakeMutationObserver,
    requestAnimationFrame: callback => callback(),
    setTimeout: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeout() {},
    console,
  });
  vm.runInContext(source, context);

  const changes = [];
  context.window.JPBlockSubs.videoFinder.watchVideos(video => changes.push(video));
  assert.equal(changes.length, 1);
  assert.equal(changes[0], video);
  assert.equal(resizeObservers.length, 0);
});
