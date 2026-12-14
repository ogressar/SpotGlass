import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/interface.js', import.meta.url), 'utf8');
const coverCode = source.slice(source.indexOf('  function nativeCover()'), source.indexOf('  function updateTrack()'));

function coverFixture() {
  const native = { tagName: 'IMG', isConnected: true, src: '' };
  const element = () => {
    const events = new Map();
    return {
      addEventListener(name, listener) { events.set(name, listener); },
      dispatch(name) { events.get(name)?.(); },
      replaceWith() {},
    };
  };
  const context = vm.createContext({
    URL,
    element,
    document: { baseURI: 'https://music.yandex.ru', querySelector: () => native },
  });
  vm.runInContext(`
    let artworkTrack, previousNativeCover = '', nativeCoverForTrack = '', lastCover = '', coverNode, dead = false;
    ${coverCode}
    let art = createCoverImage();
    globalThis.currentCover = () => art;
  `, context);
  return { ...context, native };
}

test('right panel upgrades the current Yandex Music CDN and older artwork URLs', () => {
  const { coverUrl } = coverFixture();
  assert.equal(
    coverUrl('music-avatars.music.yandex.net/get-music-content/12/cover/200x200?format=webp', 1000),
    'https://music-avatars.music.yandex.net/get-music-content/12/cover/1000x1000?format=webp',
  );
  assert.equal(
    coverUrl('//avatars.mds.yandex.net/get-music-content/12/cover/%%/', 1000),
    'https://avatars.mds.yandex.net/get-music-content/12/cover/1000x1000/',
  );
  assert.equal(
    coverUrl('https://avatars.yandex.net/get-music-content/12/cover/%25%25', 1000),
    'https://avatars.yandex.net/get-music-content/12/cover/1000x1000',
  );
  assert.equal(
    coverUrl('https://avatars.yandex.net/get-music-content/12/cover?size=m200x200', 1000),
    'https://avatars.yandex.net/get-music-content/12/cover?size=m1000x1000',
  );
  assert.equal(coverUrl('https://music-avatars.music.yandex.net.example.org/cover/200x200', 1000), '');
});

test('native thumbnails are upgraded, while a previous track image is skipped until the native player updates', () => {
  const { safeCover, native } = coverFixture();
  native.src = 'https://music-avatars.music.yandex.net/get-music-content/12/first/200x200';
  assert.deepEqual(Array.from(safeCover({ id: '1' })), [
    native.src.replace('200x200', '1000x1000'),
    native.src.replace('200x200', '400x400'),
    native.src,
  ]);
  assert.deepEqual(Array.from(safeCover({ id: '2' })), []);
  native.src = 'https://music-avatars.music.yandex.net/get-music-content/12/second/200x200';
  assert.equal(safeCover({ id: '2' })[0], native.src.replace('200x200', '1000x1000'));
});

test('an unsuccessful old request cannot replace the current artwork', () => {
  const { updateCover, currentCover } = coverFixture();
  updateCover(['first-high', 'first-low']);
  const old = currentCover();
  updateCover(['second-high', 'second-low']);
  old.dispatch('error');
  assert.equal(currentCover().src, 'second-high');
  currentCover().dispatch('error');
  assert.equal(currentCover().src, 'second-low');
  currentCover().dispatch('load');
  assert.equal(currentCover().hidden, false);
});
