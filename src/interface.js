import { createToolbarTint } from './toolbar-tint.js';
/* SpotGlass — ogressar. Three-column theme for Yandex Music. */
export function startInterface(bridge) {
  'use strict';

  const root = document.documentElement;
  const toolbarTint = createToolbarTint();
  const defaults = { enabled:true, wide:true, panel:true, compact:false, green:true, waveTile:true, lrclib:false };
  let options = { ...defaults }, store, unsubscribe, timer;
  let trackUpdatePending=false;
  let trackOff, queueOff, syncTimer, cues=[], activeCue=-2;
  let dead = false, lastKey = '', panel, title, artist, album, art;
  let panelDismissed = false, attempts = 0, styleSeen = false, coverNode;
  let artworkTrack, previousNativeCover = '', nativeCoverForTrack = '', lastCover = '';
  const ownedAttributes = ['data-spotglass','data-sg-wide','data-sg-panel','data-sg-compact','data-sg-native','data-sg-chrome','data-sg-rail'];
  const previousAttributes = new Map(ownedAttributes.map(name=>[name,root.getAttribute(name)]));
  const previousAccent = [root.style.getPropertyValue('--sg-accent'),root.style.getPropertyPriority('--sg-accent')];
  const previousScale=[root.style.getPropertyValue('--sg-scale'),root.style.getPropertyPriority('--sg-scale')];
  let lastScaleWidth=-1;
  function updateScale(){
    if(lastScaleWidth===innerWidth)return;
    lastScaleWidth=innerWidth;
    root.style.setProperty('--sg-scale', String(Math.min(1.25, Math.max(1, 1 + (innerWidth - 1440) / 2880))));
  }
  function element(tag, className, text) {
    const el=document.createElement(tag); el.className=className;
    if(text!==undefined) el.textContent=text;
    return el;
  }
  function mount() {
    if(panel || !document.body) return;
    panel=element('aside','');panel.id='spotglass-panel';panel.setAttribute('aria-label','Сейчас играет');
    panel.setAttribute('data-sg-owned','');
    const heading=element('div','sg-heading','Сейчас играет');
    const close=element('button','sg-close','×');close.type='button';close.setAttribute('aria-label','Закрыть панель текущего трека');
    close.addEventListener('click',()=>{panelDismissed=true;apply();});heading.append(close);
    art=createCoverImage();
    title=element('h2','','Включи музыку');artist=element('p','sg-artist','Здесь появится текущий трек');
    const details=element('div','sg-details');album=element('div','sg-album','—');
    details.append(element('div','sg-label','Альбом'),album);
    const coverSlot=element('div','sg-cover-slot');coverSlot.append(art);
    panel.append(heading,coverSlot,title,artist,details);
    mountExtras();
  }
  function apply() {
    updateScale();
    root.setAttribute('data-spotglass',options.enabled?'on':'off');
    root.setAttribute('data-sg-wide',String(options.wide));
    root.setAttribute('data-sg-panel',String(options.enabled&&options.panel&&!panelDismissed));
    root.setAttribute('data-sg-compact',String(options.compact));
    root.setAttribute('data-sg-rail',railMode);
    root.style.setProperty('--sg-accent',options.green?'#1ed760':'#eeeeee');
    if(options.enabled&&options.panel) mount();
    if(options.enabled) {scheduleChrome();resumeLyrics();}
    else {
      toolbarTint.destroy();lyricsAbort?.abort();lyricsTrack='';
      navObserver?.disconnect();contentObserver?.disconnect();nativeNav=null;nativeContent=null;
      sidebar?.remove();toolbar?.remove();shortcuts?.remove();panel?.remove();
      root.removeAttribute('data-sg-chrome');
    }
  }
  function receiveSettings(raw={}) {
    const next={};
    for(const [key,fallback] of Object.entries(defaults)) {
      const entry=raw?.[key];const value=entry&&typeof entry==='object'?(entry.value??entry.default):entry;
      next[key]=typeof value==='boolean'?value:fallback;
    }
    if(JSON.stringify(next)===JSON.stringify(options)) return;
    if(next.panel!==options.panel) panelDismissed=false;
    if(!next.panel||next.lrclib!==options.lrclib){lyricsAbort?.abort();lyricsTrack='';}
    options=next;apply();
  }
  function bindSettings() {
    if(store) return;
    try {
      const candidate=bridge?.getSettings?.('SpotGlass');
      if(candidate?.getCurrent) {
        receiveSettings(candidate.getCurrent());store=candidate;
        unsubscribe=store.onChange?.(next=>{if(!dead)receiveSettings(next);});
      }
    } catch { /* The host may still be starting. */ }
  }
  function nativeCover() {
    if(!coverNode?.isConnected) coverNode=document.querySelector('[class^="PlayerBarMobile_cover__"], [class*=" PlayerBarMobile_cover__"], [class^="PlayerBarDesktopWithBackgroundProgressBar_cover__"], [class*=" PlayerBarDesktopWithBackgroundProgressBar_cover__"]');
    const image=coverNode?.tagName==='IMG'?coverNode:coverNode?.querySelector('img');
    const source=image?.src||image?.currentSrc;
    if(!source)return '';
    try{const u=new URL(source,document.baseURI);return ['https:','http:','blob:'].includes(u.protocol)?u.href:'';}catch{return '';}
  }
  const coverSizePattern = /^(m?)(?:%%|%25%25|\d+x\d+)$/i;

  function coverUrl(value, size=800) {
    if(typeof value!=='string'||!value.trim())return '';
    try {
      const source=value.trim();
      const url=new URL(source.startsWith('//')?'https:'+source:/^https?:\/\//i.test(source)?source:'https://'+source);
      const knownHost=url.hostname==='music-avatars.music.yandex.net'||/^avatars\.(?:mds\.)?yandex\.(?:net|ru)$/.test(url.hostname);
      if(!knownHost||url.username||url.password||url.port)return '';
      url.protocol='https:';
      const parts=url.pathname.split('/');
      const segment=parts.at(-1)||parts.at(-2);
      const dimension=url.searchParams.get('size')||'';
      if(size===null)return /%%|%25%25/i.test(segment)||/%%|%25%25/i.test(dimension)?'':url.href;
      const pixels=size+'x'+size;
      if(coverSizePattern.test(segment)){
        const last=parts.at(-1)?parts.length-1:parts.length-2;
        parts[last]=segment.replace(coverSizePattern,(_,prefix)=>prefix+pixels);
        url.pathname=parts.join('/');
      }else if(coverSizePattern.test(dimension)){
        url.searchParams.set('size',dimension.replace(coverSizePattern,(_,prefix)=>prefix+pixels));
      }
      return url.href;
    }catch{return '';}
  }
  function safeCover(track) {
    const id=track.id??track.title;
    const source=nativeCover();
    if(artworkTrack!==id){
      artworkTrack=id;
      nativeCoverForTrack=source===previousNativeCover?'':source;
    }else if(source&&source!==previousNativeCover)nativeCoverForTrack=source;
    if(source)previousNativeCover=source;
    return [...new Set([
      coverUrl(track.coverUri,1000),
      coverUrl(nativeCoverForTrack,1000),
      coverUrl(track.coverUri,400),
      coverUrl(nativeCoverForTrack,400),
      coverUrl(track.coverUri,null),
      nativeCoverForTrack,
    ].filter(Boolean))];
  }
  function createCoverImage() {
    const image=element('img','sg-art');
    image.alt='Обложка текущего трека';
    image.hidden=true;
    image.decoding='async';
    return image;
  }
  function updateCover(sources) {
    if(sources.length && art?.hidden===false && art.src===sources[0])return;
    const key=JSON.stringify(sources);
    if(lastCover===key)return;
    lastCover=key;
    function load(index) {
      const image=createCoverImage();
      art.replaceWith(image);
      art=image;
      if(!sources[index])return;
      image.addEventListener('load',()=>{if(!dead&&art===image)image.hidden=false;},{once:true});
      image.addEventListener('error',()=>{if(!dead&&art===image)load(index+1);},{once:true});
      image.src=sources[index];
    }
    load(0);
  }
  function updateTrack() {
    if(!panel?.isConnected||!options.enabled||!options.panel||panelDismissed||window.innerWidth<1280) return;
    const track=bridge?.getCurrentTrack?.();
    if(!track||typeof track!=='object'||typeof track.then==='function') {
      if(lastKey){
        lastKey='';lyricsAbort?.abort();lyricsTrack='';showLyrics('');
        title.textContent='Включи музыку';artist.textContent='Здесь появится текущий трек';album.textContent='—';
      }
      updateCover([]);renderQueue();return;
    }
    const data={id:String(track.id??''),title:String(track.title||'Без названия'),artist:Array.isArray(track.artists)?track.artists.map(x=>String(x.name||'')).filter(Boolean).join(', '):'',album:String(track.albums?.[0]?.title||'Сингл'),cover:String(track.coverUri||'')};
    const key=JSON.stringify(data);
    if(key!==lastKey) {lastKey=key;title.textContent=data.title;artist.textContent=data.artist;album.textContent=data.album;}
    updateExtras(track);
    updateCover(safeCover(track));
  }
  function tick() {
    if(dead) return;
    try {
      // One CSS sentinel also detects host removal when currentScript is unavailable.
      const present=getComputedStyle(root).getPropertyValue('--sg-style-loaded').trim()==='1';
      if(present)styleSeen=true;
      if(styleSeen&&!present){destroy();return;}
      bindSettings();bindLive();
      if(!document.hidden){
        if(options.enabled && (!trackOff || !lastKey || !bridge.getCurrentTrack?.()?.coverUri)) updateTrack();
        if(cues.length&&!syncTimer)syncLyrics();
        if(options.enabled&&(!nativeNav?.isConnected||!nativeContent?.isConnected))scheduleChrome();
      }
    } catch(error) {if(attempts<1)console.debug('[SpotGlass] Host API is not ready',error);}
    attempts++;
    timer=setTimeout(tick,document.hidden?10000:2500);
  }
  function destroy() {
    if(dead)return;dead=true;clearTimeout(timer);clearTimeout(syncTimer);trackOff?.();queueOff?.();
    try{if(typeof unsubscribe==='function')unsubscribe();}catch{}
    lyricsAbort?.abort();panel?.remove();teardownChrome();
    for(const [name,value] of previousAttributes){if(value===null)root.removeAttribute(name);else root.setAttribute(name,value);}
    if(previousAccent[0])root.style.setProperty('--sg-accent',...previousAccent);else root.style.removeProperty('--sg-accent');
    if(previousScale[0])root.style.setProperty('--sg-scale',...previousScale);else root.style.removeProperty('--sg-scale');
    window.removeEventListener('pagehide',destroy);

  }
  let lyricsBody, lyricsExpand, lyricsDialog, lyricsAbort, lyricsTrack='', lyricsText='', lyricsState='', nativeLyricsRequested='', nextCard;
  function nativeQueueButton() {
    const footer=[...document.querySelectorAll([
      'CommonLayout_playerBar','CommonLayout_compositePlayerBar'
    ].map(component).join(','))].find(node=>node.getClientRects().length);
    return Array.from(footer?.querySelectorAll('button')??[]).find(button=>{
      const label=button.getAttribute('aria-label')||button.title;
      const symbol=button.querySelector('svg use');
      const icon=symbol?.getAttribute('href')||symbol?.getAttribute('xlink:href')||'';
      return button.getClientRects().length&&(/очеред|queue/i.test(label)||/#(?:playqueue|queue)(?:_|$)/i.test(icon));
    });
  }
  function mountExtras() {
    const lyrics=element('section','sg-lyrics-card');lyrics.hidden=true;const head=element('div','sg-card-heading');head.append(element('strong','','Предпросмотр текста'));
    lyricsExpand=button('Развернуть текст',null,openLyrics,'sg-card-link');lyricsExpand.textContent='Развернуть';lyricsExpand.disabled=true;head.append(lyricsExpand);
    lyricsBody=element('div','sg-lyrics-preview','Включи трек, чтобы увидеть текст.');
    lyrics.append(head,lyricsBody);panel.append(lyrics);
    const queue=element('section','sg-next-card');const queueHead=element('div','sg-card-heading');const open=button('Открыть штатную очередь',null,()=>{const target=nativeQueueButton();if(target&&!target.disabled)target.click();else bridge.showToast('Кнопка очереди сейчас недоступна.');},'sg-card-link');open.textContent='Изменить';queueHead.append(element('strong','','Очередь воспроизведения'),open);
    lastQueueSnapshot=null;nextCard=element('div','sg-next-content','Включи музыку');queue.append(queueHead,nextCard);panel.append(queue);
  }
  function openLyrics() {
    if(!lyricsText)return;
    const expanded=lyricsExpand.getAttribute('aria-expanded')!=='true';
    lyricsExpand.setAttribute('aria-expanded',String(expanded));
    lyricsExpand.textContent=expanded?'Свернуть':'Развернуть';
    lyricsExpand.setAttribute('aria-label',expanded?'Свернуть текст':'Развернуть текст');
    lyricsBody.style.maxHeight=expanded?'var(--sg-lyrics-expanded-height)':'var(--sg-lyrics-preview-height)';
    lyricsBody.classList.toggle('sg-expanded',expanded);activeCue=-2;
  }
  function lyricsColor(track) {
    const card=lyricsBody.closest('.sg-lyrics-card');
    let color='';
    const native=document.querySelector('[class*="FullscreenPlayerMobile_root__"],[class*="FullscreenPlayerDesktop_root__"]');
    if(native&&native.getClientRects().length){const c=getComputedStyle(native).backgroundColor;if(c!=='rgba(0, 0, 0, 0)'&&c!=='transparent')color=c;}
    if(color){card.dataset.track=String(track.id);card.dataset.color=color;}
    else if(card.dataset.track===String(track.id))color=card.dataset.color;
    else {const c=track.derivedColors?.average;if(typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c))color=c;}
    card.style.backgroundColor=color||'#333';
    // Choose readable foreground even if the native palette is unusually light.
    const probe=color?.match(/\d+(?:\.\d+)?/g);
    const rgb=color?.startsWith('#')?[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)):probe?.slice(0,3).map(Number);
    card.style.color=rgb&&rgb.length===3&&(rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722)>155?'#171717':'#f5f5f5';
  }
  function cleanLyrics(raw) {
    if(typeof raw!=='string')return '';
    return raw.slice(0,100000).split(/\r?\n/).map(line=>line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d+)?\]/g,'').trim()).filter(line=>line&&!/^\[(?:ar|al|ti|by|offset|length):/i.test(line)).join('\n');
  }
  function parseCues(raw) {
    if(typeof raw!=='string')return [];
    const offset=Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;
    const result=[];
    for(const line of raw.slice(0,100000).split(/\r?\n/)){
      const matches=[...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      const text=line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g,'').trim();
      for(const m of matches)result.push({time:Number(m[1])*60+Number(m[2])+Number('0.'+(m[3]||'0'))-offset,text});
    }
    return result.sort((a,b)=>a.time-b.time);
  }
  function showLyrics(raw) {
    lyricsText=cleanLyrics(raw);lyricsExpand.disabled=!lyricsText;cues=parseCues(raw);activeCue=-2;
    lyricsBody.closest('.sg-lyrics-card').hidden=!lyricsText;lyricsBody.replaceChildren();
    if(cues.length){for(const cue of cues)lyricsBody.append(element('div','sg-lyric-line',cue.text||'♪'));}
    else lyricsBody.textContent=lyricsText;
    syncLyrics();
  }
  function followLyric(index) {
    const line=lyricsBody.children[Math.max(0,index)];if(!line)return;
    const box=lyricsBody.getBoundingClientRect(), row=line.getBoundingClientRect();
    const top=lyricsBody.scrollTop+row.top-box.top-Math.max(16,(lyricsBody.clientHeight-row.height)*.35);
    lyricsBody.scrollTo({top:Math.max(0,top),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  function syncLyrics() {
    clearTimeout(syncTimer);syncTimer=null;if(dead)return;
    if(options.enabled&&!document.hidden&&options.panel&&!panelDismissed&&innerWidth>=1280&&cues.length){
      const api=bridge;
      if(String(api?.getCurrentTrack?.()?.id??'')===lyricsTrack){
        const progress=api?.getProgress?.();const position=Number(typeof progress==='number'?progress:progress?.position);
        if(Number.isFinite(position)){
          let lo=0,hi=cues.length;while(lo<hi){const mid=(lo+hi)>>>1;if(cues[mid].time<=position)lo=mid+1;else hi=mid;}const index=lo-1;
          if(index!==activeCue){lyricsBody.children[activeCue]?.classList.remove('sg-current-line');lyricsBody.children[index]?.classList.add('sg-current-line');activeCue=index;
            followLyric(index);
          }
        }
      }
    }
    if(cues.length&&options.enabled&&options.panel&&!document.hidden&&!panelDismissed&&innerWidth>=1280&&bridge.isPlaying?.()!==false)syncTimer=setTimeout(syncLyrics,200);
  }
  function scheduleTrackUpdate(){
    if(dead||trackUpdatePending)return;trackUpdatePending=true;
    queueMicrotask(()=>{trackUpdatePending=false;if(!dead&&options.enabled&&!document.hidden)updateTrack();});
  }
  function resumeLyrics(){if(!dead&&!document.hidden){scheduleTrackUpdate();if(cues.length)syncLyrics();}}
  function bindLive(){
    const api=bridge;
    if(!trackOff&&typeof api?.onCurrentTrackChange==='function')trackOff=api.onCurrentTrackChange(scheduleTrackUpdate);
    if(!queueOff&&typeof api?.onQueueChange==='function')queueOff=api.onQueueChange(()=>{scheduleTrackUpdate();if(shortcuts?.isConnected&&!document.hidden)renderRecent();});
  }
  const lyricsCache=new Map();let lrclibAfter=0;
  function usableLyrics(raw){return /[\p{L}\p{N}]/u.test(cleanLyrics(raw).replace(/\[[^\]]*\]/g,''));}
  async function externalLyrics(track,signal){
    if(!options.lrclib||signal.aborted||Date.now()<lrclibAfter)return null;
    const params=new URLSearchParams({track_name:String(track.title||''),artist_name:(track.artists||[]).map(a=>a.name).filter(Boolean).join(', ')});
    if(!params.get('track_name')||!params.get('artist_name'))return null;
    if(track.albums?.[0]?.title)params.set('album_name',track.albums[0].title);
    const duration=Number(track.durationMs)/1000;if(duration>=1&&duration<=3600)params.set('duration',String(duration));
    const key=params.toString();const cached=lyricsCache.get(key);
    if(cached&&cached.until>Date.now())return cached.value;
    const controller=new AbortController();const abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});
    const timeout=setTimeout(abort,8000);lrclibAfter=Date.now()+300;
    try{
      const response=await bridge.fetch('https://lrclib.net/api/get?'+key,{signal:controller.signal,credentials:'omit',headers:{'Lrclib-Client':bridge.clientId}});
      if(response.status===429||response.status===503){const retry=response.headers.get('Retry-After');const seconds=Number(retry);lrclibAfter=Math.max(Date.now()+60000,Number.isFinite(seconds)?Date.now()+seconds*1000:Date.parse(retry)||0);return null;}
      if(!response.ok&&response.status!==404)throw new Error('Lyrics request failed');
      const data=response.ok?await response.json():null;
      const raw=data&&!data.instrumental?(usableLyrics(data.syncedLyrics)?data.syncedLyrics:data.plainLyrics):null;
      const value=usableLyrics(raw)?{raw,source:'LRCLIB'}:null;
      if(signal.aborted)return null;
      lyricsCache.set(key,{value,until:Date.now()+(value?3600000:300000)});
      while(lyricsCache.size>60)lyricsCache.delete(lyricsCache.keys().next().value);
      return value;
    }finally{clearTimeout(timeout);signal.removeEventListener('abort',abort);}
  }
  async function loadTrackLyrics(track,id,signal){
    const api=bridge;
    if(typeof api?.getNativeLyrics==='function'&&/^[0-9]{1,16}(?::[0-9]{1,16})?$/.test(id)){
      for(const type of ['LRC','TEXT']){
        try{const raw=await api.getNativeLyrics(id,type,signal);if(signal.aborted)return null;if(usableLyrics(raw))return {raw,source:'Яндекс Музыка'};}catch(e){if(signal.aborted)return null;}
      }
    }
    return externalLyrics(track,signal);
  }
  let palette;
  function updateExtras(track) {
    const id=String(track.id??'');
    if(id!==lyricsTrack || palette!==track.derivedColors?.average){lyricsColor(track);palette=track.derivedColors?.average;}
    if(id!==lyricsTrack){lyricsTrack=id;nativeLyricsRequested='';lyricsAbort?.abort();lyricsAbort=new AbortController();lyricsText='';cues=[];activeCue=-2;lyricsExpand.disabled=true;lyricsDialog?.close();lyricsState='loading';lyricsBody.textContent='';lyricsBody.closest('.sg-lyrics-card').hidden=true;lyricsBody.style.maxHeight='var(--sg-lyrics-preview-height)';lyricsBody.classList.remove('sg-expanded');lyricsExpand.setAttribute('aria-expanded','false');lyricsExpand.textContent='Развернуть';
      const controller=lyricsAbort;
      loadTrackLyrics(track,id,controller.signal).then(result=>{
        if(dead||controller.signal.aborted||lyricsTrack!==id)return;
        lyricsState='ready';showLyrics(result?.raw||'');
        let label=lyricsBody.parentElement.querySelector('.sg-lyrics-source');
        if(!label){label=element('div','sg-lyrics-source');lyricsBody.parentElement.append(label);}
        label.textContent=result?'Источник: '+result.source:'';
      }).catch(()=>{if(!dead&&!controller.signal.aborted&&lyricsTrack===id){lyricsState='ready';showLyrics('');}});
    }
    if(lyricsState==='fallback'&&nativeLyricsRequested===id){
      const lines=Array.from(document.querySelectorAll(component('SyncLyricsLine_root'))).map(el=>el.textContent.trim()).filter(Boolean);
      if(lines.length)showLyrics(lines.join('\n'));
    }
    renderQueue();
  }
  let queueLimit=50, lastQueueSnapshot=null, renderedQueueLimit=0, queueKey='';
  function renderQueue() {
    if(!nextCard)return;
    const snapshot=bridge.getQueueSnapshot?.();const items=snapshot?.items||[];const current=snapshot?.currentIndex;
    if(snapshot===lastQueueSnapshot&&queueLimit===renderedQueueLimit)return;
    lastQueueSnapshot=snapshot;renderedQueueLimit=queueLimit;
    const start=Number.isInteger(current)&&current>=0&&current<items.length?current:0;
    const pastOpen=!!nextCard.querySelector('details')?.open;
    const rows=items.slice(pastOpen?0:start,start+queueLimit);
    const key=JSON.stringify([items.length,current,rows.map(t=>[t.id,t.title,t.coverUri,t.durationMs,t.artists?.map(a=>a.name)])]);
    if(key===queueKey)return;
    queueKey=key;
    const scroll=nextCard.scrollTop;nextCard.replaceChildren();nextCard.classList.add('sg-full-queue');
    if(!items.length){nextCard.textContent='Очередь пуста. Включи трек или плейлист.';return;}
    const summary=element('div','sg-queue-summary',`Далее: ${Math.max(0,items.length-start-1)} треков`);nextCard.append(summary);
    if(start>0){const past=element('details','sg-queue-past');past.append(element('summary','',`Уже прозвучало: ${start}`));past.addEventListener('toggle',()=>{if(past.open&&!past.dataset.loaded){past.dataset.loaded='true';for(let i=0;i<start;i++)past.append(queueRow(items[i],i,false));}},{once:false});past.open=pastOpen;nextCard.append(past);}
    for(let i=start;i<Math.min(items.length,start+queueLimit);i++)nextCard.append(queueRow(items[i],i,i===current));
    if(items.length>start+queueLimit){const more=button('Показать ещё 50 треков',null,()=>{queueLimit+=50;renderQueue();},'sg-card-link');more.textContent='Показать ещё';nextCard.append(more);}
    nextCard.scrollTop=scroll;
  }
  function queueRow(track,index,current) {
    const row=element('div','sg-queue-row');if(current)row.setAttribute('aria-current','true');
    const cover=coverUrl(track.coverUri,100);if(cover){const img=element('img','sg-next-cover');img.src=cover;img.alt='';img.loading='lazy';row.append(img);}
    const names=element('div','sg-next-names');names.append(element('strong','',String(track.title||'Без названия')),element('span','',(track.artists||[]).map(a=>a.name).join(', ')));
    if(current)names.append(element('span','sg-queue-current','Сейчас играет'));
    row.append(names);const seconds=Math.floor(Number(track.durationMs)/1000);
    if(seconds>0)row.append(element('span','sg-queue-duration',Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')));
    return row;
  }

  // The custom chrome forwards actions to real Yandex links. No demo library data.
  let sidebar, toolbar, shortcuts, nativeNav, nativeContent, navObserver, contentObserver, refreshTimer;
  let waveLink, homeLink, searchLink, collectionLink, libraryList, librarySearch, searchShortcut, nativeToggle, railToggle, selectedFilter='all';
  let libraryKey='', shortcutsKey='', routeOff;
  const library = new Map();
  let nativeHrefs=new Set();
  const pinsKey='spotglass:pins:v1:'+bridge.storageScope;
  const railKey='spotglass:rail:v1:'+bridge.storageScope;
  let railMode='compact';
  try{if(localStorage.getItem(railKey)==='wide')railMode='wide';}catch{}
  const pins=new Map();
  try { for(const e of JSON.parse(localStorage.getItem(pinsKey)||'[]')) {
    const u=new URL(e.href,location.href);
    if(u.origin===location.origin&&/\/playlists?\//.test(u.pathname)&&typeof e.label==='string') {
      const entry={href:u.href,label:e.label.slice(0,180),kind:'playlist',cover:typeof e.cover==='string'&&/^https?:/.test(e.cover)?e.cover:''};
      pins.set(entry.href,entry); library.set(entry.href,entry);
    }
  }} catch {}
  let pinCurrent;
  function togglePin(entry) {
    const next=new Map(pins);
    if(next.has(entry.href))next.delete(entry.href);
    else next.set(entry.href,{href:entry.href,label:entry.label,kind:entry.kind,cover:entry.cover});
    try {localStorage.setItem(pinsKey,JSON.stringify([...next.values()]));}
    catch {bridge.showToast('Не удалось сохранить закрепления.');return;}
    pins.clear();for(const [key,value] of next)pins.set(key,value);
    library.set(entry.href,entry);libraryKey='';renderLibrary();syncPinButton();scheduleChrome();
  }
  function currentPlaylist() {
    if(!/\/playlists?\//.test(location.pathname))return null;
    // PageHeaderPlaylist_root is the controls block, not the whole page header.
    const header=nativeContent?.querySelector(component('PlaylistPageHeader_header'))||nativeContent;
    const titleNode=header?.querySelector(component('PageHeaderTitle_title'))||header?.querySelector('h1');
    const label=(titleNode?.textContent||'').trim();
    if(!label)return null;
    const img=header.querySelector('img');
    return {href:location.origin+location.pathname,label,kind:'playlist',cover:img?.currentSrc||img?.src||''};
  }
  function mountPinForm(section) {
    const add=button('Добавить плейлист по ссылке',null,()=>{form.hidden=!form.hidden;add.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)url.focus();},'sg-pin-current');
    add.textContent='+ Добавить плейлист';add.setAttribute('aria-expanded','false');
    const form=element('form','sg-pin-form');form.hidden=true;
    const url=element('input','');url.type='url';url.required=true;url.placeholder='Ссылка на плейлист';url.setAttribute('aria-label','Ссылка на плейлист');
    const name=element('input','');name.required=true;name.maxLength=180;name.placeholder='Название плейлиста';name.setAttribute('aria-label','Название плейлиста');
    const error=element('div','sg-pin-error');error.setAttribute('role','alert');
    const save=button('Закрепить плейлист',null,()=>{},'sg-card-link');save.textContent='Закрепить';save.type='submit';
    form.append(url,name,save,error);form.addEventListener('submit',event=>{
      event.preventDefault();error.textContent='';
      let u;try{u=new URL(url.value.trim());}catch{error.textContent='Вставь полную ссылку на плейлист.';return;}
      if(!/^https?:$/.test(u.protocol)||!/(^|\.)music\.yandex\.(ru|com|kz|by|uz)$/.test(u.hostname)||!/^\/(?:playlists?\/[^/]+|users\/[^/]+\/playlists\/[^/]+)\/?$/.test(u.pathname)){
        error.textContent='Нужна ссылка на плейлист Яндекс Музыки.';return;
      }
      const entry={href:location.origin+u.pathname.replace(/\/$/,''),label:name.value.trim(),kind:'playlist',cover:''};
      if(!entry.label){error.textContent='Укажи название плейлиста.';return;}
      if(pins.has(entry.href)){error.textContent='Этот плейлист уже закреплён.';return;}
      togglePin(entry);
      if(pins.has(entry.href)){form.reset();form.hidden=true;add.setAttribute('aria-expanded','false');}
    });section.append(add,form);
  }

  function syncPinButton() {
    if(!pinCurrent)return; const entry=currentPlaylist();pinCurrent.hidden=!entry;
    const label=entry&&pins.has(entry.href)?'Открепить этот плейлист':'Закрепить этот плейлист';
    if(pinCurrent.textContent!==label)pinCurrent.textContent=label;
  }
  const own = node => node?.nodeType===1 && (node.id?.startsWith('spotglass-') || node.closest?.('[data-sg-owned]'));
  const component = name => `[class^="${name}__"],[class*=" ${name}__"]`;
  const icons = {
    play:'m8 4 12 8-12 8Z',pause:'M8 5v14M16 5v14',previous:'M5 4v16M19 5 7 12l12 7Z',next:'M19 4v16M5 5l12 7-12 7Z',
    home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
    search:'M21 21l-5-5M18 10A8 8 0 1 1 2 10a8 8 0 0 1 16 0Z',
    library:'M4 3v18M9 3v18M14 3l6 18',
    back:'m15 5-7 7 7 7',forward:'m9 5 7 7-7 7',
    close:'m6 6 12 12M18 6 6 18',more:'M5 12h.01M12 12h.01M19 12h.01',
    pin:'M9 3h6l-1 6 4 4v2h-5v6h-2v-6H6v-2l4-4Z',
    panel:'M3 3h18v18H3ZM14 3v18',heart:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z'
  };
  function icon(name) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');
    svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',icons[name]||icons.library);svg.append(path);return svg;
  }
  function button(label, glyph, action, className='sg-icon-button') {
    const b=element('button',className);b.type='button';b.title=label;b.setAttribute('aria-label',label);
    if(glyph)b.append(icon(glyph));b.addEventListener('click',action);return b;
  }
  function safeHref(a) {
    try {const raw=a.getAttribute('href');if(!raw||raw.startsWith('#'))return '';
      const url=new URL(raw,location.href);return url.origin===location.origin&&url.protocol===location.protocol?url.href:'';
    }catch{return '';}
  }
  function matchingNativeLink(url, preferred) {
    if(preferred?.isConnected && safeHref(preferred)===url.href)return preferred;
    return [...document.querySelectorAll('a[href]')].find(link=>!own(link)&&safeHref(link)===url.href);
  }
  async function follow(entry) {
    const href=entry?.href || (entry && safeHref(entry));
    if(!href)return;
    let url;try{url=new URL(href,location.href);}catch{return;}
    if(url.origin!==location.origin||url.protocol!==location.protocol||url.href===location.href)return;
    const link=matchingNativeLink(url,entry.node||entry);
    if(link){link.click();return;}
    const publicUrl='https://music.yandex.ru'+url.pathname;
    try {
      await navigator.clipboard.writeText(publicUrl);
      bridge.showToast('Ссылка скопирована.');
    } catch {
      bridge.showToast('Ссылка на страницу: '+publicUrl);
    }
  }
  function openNativeSearch() {
    const searchHref=searchLink&&safeHref(searchLink);
    if(!searchHref)return;
    if(location.pathname!==new URL(searchHref).pathname){follow(searchLink);return;}
    const box=nativeContent?.querySelector(component('SearchPage_input'));
    const input=box?.matches('input')?box:box?.querySelector('input');
    input?.focus();
  }
  function libraryEntry(a) {
    const href=safeHref(a);if(!href)return null;
    const path=new URL(href).pathname;
    let kind=/\/artist\//.test(path)?'artist':/\/album\//.test(path)?'album':/\/playlists?\//.test(path)?'playlist':null;
    const label=(a.getAttribute('aria-label')?.trim()||a.textContent?.trim()||a.title||a.querySelector('img')?.alt||'').trim().replace(/\s+/g,' ');
    if(/Мне нравится|Liked Songs/i.test(label))kind='liked';
    if(!kind||!label||label.length>180)return null;
    const box=a.closest(['AlbumCard_root','PlaylistCard_root','ArtistCard_root','HorizontalCardContainer_root'].map(component).join(','))||a.closest('article')||a.parentElement;
    const image=box?.querySelector('img');
    let cover='';try {const u=new URL(image?.currentSrc||image?.src||'',location.href);if(['https:','http:','blob:'].includes(u.protocol)&&image)cover=coverUrl(u.href,200)||u.href;}catch{}
    return {href,label,kind,cover,node:a};
  }
  function renderLibrary() {
    if(!libraryList)return;
    const query=(librarySearch.value||'').toLocaleLowerCase();
    const entries=Array.from(library.values()).sort((a,b)=>Number(pins.has(b.href))-Number(pins.has(a.href))).filter(x=>(selectedFilter==='all'||x.kind===selectedFilter||(selectedFilter==='playlist'&&x.kind==='liked'))&&x.label.toLocaleLowerCase().includes(query));

    const key=JSON.stringify([!!collectionLink,entries.map(({href,label,kind,cover})=>[href,label,kind,cover,pins.has(href),nativeHrefs.has(href)])]);
    if(key===libraryKey)return;libraryKey=key;libraryList.replaceChildren();
    for(const entry of entries){
      const action=nativeHrefs.has(entry.href)?'Открыть: ':'Скопировать ссылку: ';
      const item=button(action+entry.label,null,()=>void follow(entry),'sg-library-item');
      const tile=element('span','sg-library-cover '+(entry.kind==='liked'?'sg-liked':''));
      if(entry.cover){const image=element('img','');image.src=entry.cover;image.alt='';image.loading='lazy';tile.append(image);}else tile.append(icon(entry.kind==='liked'?'heart':'library'));
      const text=element('span','sg-library-meta');text.append(element('span','sg-library-name',entry.label),element('span','sg-library-kind',({playlist:'Плейлист',liked:'Любимые треки',album:'Альбом',artist:'Исполнитель'})[entry.kind]));
      item.append(tile,text);
      const row=element('div','sg-library-row');row.append(item);
      if(entry.kind==='playlist') {const pinned=pins.has(entry.href);const pin=button(pinned?'Открепить '+entry.label:'Закрепить '+entry.label,'pin',()=>togglePin(entry),'sg-pin-button');pin.setAttribute('aria-pressed',String(pinned));row.append(pin);}
      libraryList.append(row);
    }
    if(!entries.length){const empty=element('div','sg-library-empty',query?'Ничего не найдено':'Здесь появятся закреплённые плейлисты и музыка из открытой коллекции.');
      if(collectionLink){const open=button('Открыть коллекцию',null,()=>follow(collectionLink),'sg-open-library');open.textContent='Открыть коллекцию';empty.append(open);}libraryList.append(empty);}
  }
  function scheduleChrome() {if(!dead&&!refreshTimer)refreshTimer=requestAnimationFrame(()=>{refreshTimer=null;if(!dead&&options.enabled)refreshChrome();});}
  let linksTimer;
  const routeNodes = ['LandingPage_root','LandingPage_header','SettingsPage_root',
    'FullscreenPlayerDesktop_root','FullscreenPlayerMobile_root','PlaylistPageHeader_header'].map(component).join(',');
  const layoutObserver = new MutationObserver(()=>{
    if(options.enabled && !document.hidden && (!nativeNav?.isConnected || !nativeContent?.isConnected))scheduleChrome();
  });
  function observeLayout(){
    layoutObserver.disconnect();
    const parents=new Set();
    for(const root of [nativeNav,nativeContent]){
      for(let node=root?.parentElement;node;node=node.parentElement)parents.add(node);
    }
    for(const parent of parents)layoutObserver.observe(parent,{childList:true});
  }
  function observeNative(target, kind) {
    if(!target)return;
    const obs=new MutationObserver(records=>{
      if(dead||!options.enabled||document.hidden)return;
      const collectLinks=kind==='nav'||!!shortcuts?.isConnected||/\/collection(?:\/|$)/.test(location.pathname);
      let linksChanged=false;
      for(const record of records){
        if(own(record.target))continue;
        for(const nodes of [record.addedNodes,record.removedNodes]){
          for(const node of nodes){
            if(node.nodeType!==1||own(node))continue;
            if(node.matches(routeNodes)||node.firstElementChild&&node.querySelector(routeNodes)){scheduleChrome();return;}
            if(collectLinks&&!linksChanged&&(node.matches('a[href]')||node.firstElementChild&&node.querySelector('a[href]')))linksChanged=true;
          }
        }
      }
      if(linksChanged&&!linksTimer)linksTimer=setTimeout(()=>{linksTimer=0;scheduleChrome();},200);
    });
    obs.observe(target,{childList:true,subtree:true});
    if(kind==='nav'){navObserver?.disconnect();navObserver=obs;}else{contentObserver?.disconnect();contentObserver=obs;}
  }
  function toggleNative() {
    const expanded=root.getAttribute('data-sg-native')!=='true';
    root.setAttribute('data-sg-native',String(expanded));
    nativeToggle?.setAttribute('aria-expanded',String(expanded));
    nativeToggle?.focus();
  }
  function syncRailToggle() {
    root.setAttribute('data-sg-rail',railMode);
    const expanded=railMode==='wide';
    const label=expanded?'Свернуть медиатеку':'Развернуть медиатеку';
    railToggle?.setAttribute('aria-expanded',String(expanded));
    railToggle?.setAttribute('aria-label',label);
    if(railToggle)railToggle.title=label;
  }
  function toggleRail() {
    railMode=railMode==='compact'?'wide':'compact';
    try{localStorage.setItem(railKey,railMode);}catch{}
    syncRailToggle();
  }
  function mountChrome() {
    const nav=document.querySelector(component('Navbar_root'));
    const content=document.querySelector(component('CommonLayout_content'));
    const rootsChanged=nav!==nativeNav||content!==nativeContent;
    if(nav!==nativeNav){navObserver?.disconnect();nativeNav=nav;observeNative(nav,'nav');}
    if(content!==nativeContent){contentObserver?.disconnect();nativeContent=content;observeNative(content,'content');}
    if(rootsChanged)observeLayout();
    const immersive=[...document.querySelectorAll([
      'FullscreenPlayerDesktop_root','FullscreenPlayerMobile_root','SettingsPage_root'
    ].map(component).join(','))].some(node=>node.checkVisibility({visibilityProperty:true,opacityProperty:true}));
    const active=Boolean(nativeNav&&nativeContent&&!immersive);
    if(root.getAttribute('data-sg-chrome')!==String(active))root.setAttribute('data-sg-chrome',String(active));
    if(!active){
      sidebar?.remove();toolbar?.remove();panel?.remove();shortcuts?.remove();
      lyricsAbort?.abort();lyricsTrack='';
      return false;
    }
    if(panel&&panel.parentElement!==nativeContent){nativeContent.append(panel);scheduleTrackUpdate();}
    if(nativeNav&&sidebar?.parentElement!==nativeNav){
      sidebar?.remove();
      sidebar=element('div','');sidebar.id='spotglass-sidebar';sidebar.setAttribute('data-sg-owned','');
      railToggle=button('Развернуть медиатеку','library',toggleRail,'sg-icon-button sg-rail-toggle');
      railToggle.setAttribute('aria-controls','spotglass-library');
      railToggle.append(element('span','','Медиатека'));
      syncRailToggle();
      const top=element('div','sg-nav-top');
      const home=button('Главная','home',()=>follow(homeLink),'sg-nav-link');home.append(element('span','','Главная'));home.dataset.sgNav='home';
      const search=button('Поиск','search',()=>follow(searchLink),'sg-nav-link');search.append(element('span','','Поиск'));search.dataset.sgNav='search';top.append(home,search);
      const section=element('section','sg-library');section.id='spotglass-library';const head=element('div','sg-library-heading');
      const open=button('Моя медиатека','library',()=>follow(collectionLink),'sg-library-title');open.append(element('span','','Моя медиатека'));
      const menu=button('Показать штатное меню Яндекс Музыки','more',toggleNative);
      head.append(railToggle,open,menu);section.append(head);
      pinCurrent=button('Закрепить этот плейлист',null,()=>{const entry=currentPlaylist();if(entry)togglePin(entry);},'sg-pin-current');pinCurrent.hidden=true;section.append(pinCurrent);mountPinForm(section);
      const filters=element('div','sg-filters');
      for(const [label,value] of [['Все','all'],['Плейлисты','playlist'],['Альбомы','album'],['Исполнители','artist']]){
        const b=button(label,null,()=>{selectedFilter=value;for(const x of filters.children)x.setAttribute('aria-pressed',String(x===b));libraryKey='';renderLibrary();},'sg-filter');b.textContent=label;b.setAttribute('aria-pressed',String(value==='all'));filters.append(b);
      }
      librarySearch=element('input','sg-library-search');librarySearch.type='search';librarySearch.placeholder='Поиск в медиатеке';librarySearch.setAttribute('aria-label','Поиск в боковой библиотеке');librarySearch.addEventListener('input',()=>renderLibrary());
      libraryList=element('div','sg-library-list');libraryKey='';section.append(filters,librarySearch,libraryList);sidebar.append(top,section);nativeNav.append(sidebar);
    }
    if(nativeContent&&toolbar?.parentElement!==nativeContent){
      toolbar?.remove();
      toolbar=element('div','');toolbar.id='spotglass-toolbar';toolbar.setAttribute('data-sg-owned','');
      const left=element('div','sg-toolbar-group');left.append(button('Назад','back',()=>history.back()),button('Вперёд','forward',()=>history.forward()));
      const right=element('div','sg-toolbar-group');
      nativeToggle=button('Штатное меню','more',toggleNative,'sg-icon-button sg-native-toggle');
      nativeToggle.dataset.sgNativeToggle='';
      nativeToggle.setAttribute('aria-expanded',String(root.getAttribute('data-sg-native')==='true'));
      nativeToggle.append(element('span','','Штатное меню'));
      right.append(button('Показать или скрыть текущий трек','panel',()=>{panelDismissed=!panelDismissed;apply();}),nativeToggle);
      searchShortcut=button('Открыть поиск Яндекс Музыки','search',openNativeSearch,'sg-global-search');
      searchShortcut.append(element('span','','Что хочешь включить?'));
      searchShortcut.disabled=!searchLink;
      toolbar.append(left,searchShortcut,right);
      nativeContent.prepend(toolbar);
    }
    return true;
  }
  function refreshChrome() {
    updateScale();
    if(!mountChrome()){toolbarTint.destroy();return;}
    toolbarTint.sync(nativeContent,toolbar);
    const nativeLinks=Array.from(nativeNav.querySelectorAll('a[href]')).filter(a=>!own(a)&&safeHref(a));
    waveLink=nativeLinks.find(a=>/^(Главная|Home|Моя волна)$/i.test((a.textContent||a.getAttribute('aria-label')||'').trim()))||nativeLinks.find(a=>{try{return new URL(safeHref(a)).pathname==='/';}catch{return false;}});
    homeLink=nativeLinks.find(a=>/Для вас|For you|Тренды/i.test(a.textContent||a.getAttribute('aria-label')||''))||waveLink;
    searchLink=nativeLinks.find(a=>/\/search(?:\/|\?|$)/.test(a.getAttribute('href')||''));
    collectionLink=nativeLinks.find(a=>/\/collection(?:\/|\?|$)/.test(a.getAttribute('href')||''));
    const contentLinks=Array.from(nativeContent.querySelectorAll('a[href]'));
    nativeHrefs=new Set([...nativeLinks,...contentLinks].filter(link=>!own(link)).map(safeHref));
    for(const a of nativeLinks){const entry=libraryEntry(a);if(entry)library.set(entry.href,entry);}
    // Only capture library items from the collection page, not recommendations.
    if(/\/collection(?:\/|$)/.test(location.pathname)&&nativeContent){for(const a of contentLinks.slice(0,300)){if(own(a))continue;const entry=libraryEntry(a);if(entry)library.set(entry.href,entry);}}
    for(const href of library.keys()){
      if(library.size<=pins.size+300)break;
      if(!pins.has(href))library.delete(href);
    }
    for(const [name,link] of [['home',homeLink],['search',searchLink]]){const b=sidebar.querySelector(`[data-sg-nav="${name}"]`);if(b){b.disabled=!link;b.setAttribute('aria-current',link&&new URL(safeHref(link)).pathname===location.pathname?'page':'false');}}
    const libraryButton=sidebar.querySelector('.sg-library-title');if(libraryButton)libraryButton.disabled=!collectionLink;
    if(searchShortcut)searchShortcut.disabled=!searchLink;
    syncPinButton();renderLibrary();renderShortcuts();
  }
  function renderShortcuts() {
    const landing=nativeContent?.querySelector(component('LandingPage_root'));
    const heading=nativeContent?.querySelector(component('LandingPage_title'));
    const isForYou=/Для вас|Тренды|For you/i.test(heading?.textContent||'');
    const homeHref=homeLink&&safeHref(homeLink);
    const onHome=isForYou||!!(homeHref&&new URL(homeHref).pathname===location.pathname);
    const landingHeader=landing?.querySelector(component('LandingPage_header'));
    const main=landingHeader?.parentElement||landing||nativeContent?.querySelector(component('MainPage_content'))||nativeContent?.querySelector(component('Content_main'))||nativeContent?.querySelector('main')||nativeContent;
    if(!main)return;
    if(!onHome){shortcuts?.remove();shortcuts=null;recent=null;shortcutsKey='';return;}
    if(shortcuts?.parentElement!==main){shortcuts?.remove();shortcuts=element('section','');shortcuts.id='spotglass-shortcuts';shortcuts.setAttribute('data-sg-owned','');
      if(landingHeader?.parentElement===main)landingHeader.after(shortcuts);
      else if(main===nativeContent&&toolbar?.parentNode===main)toolbar.after(shortcuts);
      else main.prepend(shortcuts);
      shortcutsKey='';}
    const useWave=options.waveTile&&typeof bridge.playVibe==='function';
    const features=[];
    if(landing){
      const pageEntries=[...landing.querySelectorAll('a[href]')].slice(0,120)
        .filter(link=>!own(link)).map(libraryEntry).filter(Boolean);
      const seen=new Set();
      for(const entry of [...pins.values(),...pageEntries,...library.values()]){
        if(seen.has(entry.href))continue;
        seen.add(entry.href);
        features.push(library.get(entry.href)??entry);
        if(features.length===(useWave?5:6))break;
      }
    }
    const key=JSON.stringify([useWave,features.map(({href,label,cover})=>[href,label,cover])]);
    if(key===shortcutsKey){renderRecent();return;}
    shortcutsKey=key;
    shortcuts.querySelector('#spotglass-pins-grid')?.remove();
    const grid=element('div','');grid.id='spotglass-pins-grid';
    grid.setAttribute('role','group');grid.setAttribute('aria-label','Быстрый доступ к музыке');
    if(useWave){
      const b=button('Включить Мою волну',null,async()=>{
        if(b.disabled)return;b.disabled=true;
        try {
          const api=bridge;
          await api.playVibe({screen:'landing'});
        } catch {bridge?.showToast?.('Не удалось запустить Мою волну. Проверь обновление PulseSync.');}
        finally {b.disabled=false;}
      },'sg-wave-launch');
      const tile=element('span','sg-feature-art');tile.append(icon('play'));
      b.classList.add('sg-feature-card');b.append(tile,element('span','sg-feature-label','Моя волна'));grid.append(b);
    }
    if(features.length){
      for(const entry of features){
        const card=button(entry.label,null,()=>void follow(entry),'sg-feature-card');
        const tile=element('span','sg-feature-art');
        if(entry.cover){
          const cover=element('img','');
          cover.alt='';
          cover.src=entry.cover;
          cover.loading='lazy';
          tile.append(cover);
        }else tile.append(icon(entry.kind==='liked'?'heart':'library'));
        card.append(tile,element('span','sg-feature-title sg-feature-label',entry.label));
        grid.append(card);
      }
    }
    if(grid.childElementCount)shortcuts.prepend(grid);
    if(recent?.parentElement!==shortcuts){
      recent=element('section','sg-recent');recent.hidden=true;shortcuts.append(recent);
      recentKey=null;recentSnapshot=null;
    }
    renderRecent();
  }

  let recent, recentKey, recentSnapshot;
  function renderRecent(){
    if(!recent?.isConnected||!bridge.playTrack)return;
    const snapshot=bridge.getQueueSnapshot?.();
    if(!snapshot || snapshot===recentSnapshot)return;
    recentSnapshot=snapshot;
    const tracks=[],seen=new Set();
    const current=Math.max(0,Math.min(snapshot.currentIndex??0,snapshot.items.length));
    const history=current>=4;
    const heading=history?'Недавно играло':'Из твоей очереди';
    for(let i=history?current-1:0;i>=0 && i<snapshot.items.length && tracks.length<8;i+=history?-1:1){
      const track=snapshot.items[i];
      if(!track?.id||!track.title||!track.coverUri||seen.has(track.id))continue;
      seen.add(track.id);
      const cover=coverUrl(track.coverUri,400);
      if(cover)tracks.push({id:track.id,title:track.title,artist:(track.artists||[]).map(a=>a.name).join(', '),cover});
    }
    const key=JSON.stringify([heading,tracks]);
    if(key===recentKey)return;
    recentKey=key;recent.hidden=!tracks.length;
    recent.replaceChildren();
    if(!tracks.length)return;
    const row=element('div','sg-recent-row');
    for(const track of tracks){
      const card=button('Слушать '+track.title,null,()=>bridge.playTrack(String(track.id)).catch(()=>bridge.showToast('Не удалось включить трек.')),'sg-recent-track');
      const cover=element('img','');cover.alt='';cover.loading='lazy';cover.decoding='async';cover.src=track.cover;
      card.append(cover,element('strong','',track.title),element('span','',track.artist));row.append(card);
    }
    recent.append(element('h2','',heading),row);
  }

  const desktopMedia=matchMedia('(min-width: 1280px)');
  desktopMedia.addEventListener('change',resumeLyrics);
  function onVisible(){if(!document.hidden){scheduleChrome();resumeLyrics();}}
  document.addEventListener('visibilitychange',onVisible);
  window.addEventListener('resize',updateScale);
  function teardownChrome() {
    toolbarTint.destroy();
    desktopMedia.removeEventListener('change',resumeLyrics);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('resize',updateScale);cancelAnimationFrame(refreshTimer);clearTimeout(linksTimer);routeOff?.();layoutObserver.disconnect();navObserver?.disconnect();contentObserver?.disconnect();sidebar?.remove();toolbar?.remove();shortcuts?.remove();
    window.removeEventListener('popstate',scheduleChrome);document.removeEventListener('click',onNativeClick,true);
  }
  function onNativeClick(event){if(event.target?.closest?.('a[href]')&&!own(event.target))scheduleChrome();}
  window.addEventListener('popstate',scheduleChrome);document.addEventListener('click',onNativeClick,true);


  routeOff=bridge.onRouteChange?.(scheduleChrome);
  window.addEventListener('pagehide',destroy,{once:true});
  apply();tick();
  return destroy;
}
