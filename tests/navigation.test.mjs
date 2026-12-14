import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../src/interface.js',import.meta.url),'utf8');
const functions=source.slice(source.indexOf('  function safeHref('),source.indexOf('  function libraryEntry('));

async function follow(entry, links) {
  const calls=[];
  const context={
    location:{href:'https://music.yandex.ru/',origin:'https://music.yandex.ru',protocol:'https:'},
    navigator:{clipboard:{writeText:async href=>calls.push(['copy',href])}},
    document:{querySelectorAll:()=>links},
    bridge:{showToast:message=>calls.push(['toast',message])},
    own:()=>false, URL, entry,
  };
  await vm.runInNewContext(functions+';follow(entry)',context);
  return calls;
}

test('a matching native link takes the user to the saved page',async()=>{
  let clicked=0;
  const link={getAttribute:()=>'/playlists/123',click:()=>clicked++};
  assert.deepEqual(await follow({href:'https://music.yandex.ru/playlists/123'},[link]),[]);
  assert.equal(clicked,1);
});

test('a saved page can be copied when the native link is not rendered',async()=>{
  assert.deepEqual(await follow({href:'https://music.yandex.ru/playlists/123'},[]),[
    ['copy','https://music.yandex.ru/playlists/123'],
    ['toast','Ссылка скопирована.'],
  ]);
  assert.deepEqual(await follow({href:'https://example.org/playlists/123'},[]),[]);
});
