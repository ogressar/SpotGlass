import { defineAddon, type PlayerSnapshot, type QueueSnapshot } from '@pulsesync/addon-sdk'
import config from '../addon.config.mjs'
import { settings } from './settings'
import { startInterface } from './interface.js'
import './style.css'
import './home-style.css'
import './rail-style.css'
import './player-style.css'

export default defineAddon({
    id: config.id,
    name: config.name,
    settings,
    async start(host) {
        let snapshot: PlayerSnapshot | null = null
        let queue: QueueSnapshot = {items: [], currentIndex: null}
        const trackListeners = new Set<() => void>()
        const queueListeners = new Set<() => void>()
        const emitTrack = () => { for (const fn of trackListeners) fn() }
        const emitQueue = () => { for (const fn of queueListeners) fn() }
        let playerRevision = 0, queueRevision = 0
        host.onCleanup(host.player.onChange(value => {
            const previous = snapshot?.track
            playerRevision++
            snapshot = value
            const track = value.track
            if (previous?.id !== track?.id || previous?.title !== track?.title ||
                previous?.coverUri !== track?.coverUri || previous?.albums?.[0]?.title !== track?.albums?.[0]?.title ||
                previous?.derivedColors?.average !== track?.derivedColors?.average ||
                previous?.artists?.length !== track?.artists?.length ||
                track?.artists?.some((artist, index) => artist.name !== previous?.artists?.[index]?.name)) emitTrack()
        }))
        host.onCleanup(host.player.onQueueChange(value => {queueRevision++;queue=value;emitQueue()}))
        const revisions = [playerRevision, queueRevision]
        const [initial, initialQueue, login] = await Promise.all([host.player.getSnapshot().catch(error=>{host.logger.warn('Initial player snapshot unavailable',error);return null}), host.client.getQueueSnapshot().catch(error=>{host.logger.warn('Initial queue snapshot unavailable',error);return {items:[],currentIndex:null} as QueueSnapshot}), host.client.getUserLogin().catch(()=>null)])
        if(host.signal.aborted) return
        if(playerRevision===revisions[0]) snapshot=initial
        if(queueRevision===revisions[1]) queue=initialQueue
        const subscribe=(listeners:Set<()=>void>, fn:()=>void)=>{listeners.add(fn);return ()=>listeners.delete(fn)}
        const report=(operation:Promise<unknown>)=>{void operation.catch(error=>{if(!host.signal.aborted)host.logger.warn('SpotGlass action failed',error)})}
        const bridge={
            getSettings:()=>host.settings,
            clientId:`SpotGlass/${config.version} (ogressar)`,
            storageScope:login || "local",
            getCurrentTrack:()=>snapshot?.track,
            getProgress:()=>snapshot?.progress,
            getQueueSnapshot:()=>queue,
            isPlaying:()=>snapshot?.isPlaying,
            onCurrentTrackChange:(fn:()=>void)=>subscribe(trackListeners,fn),
            onQueueChange:(fn:()=>void)=>subscribe(queueListeners,fn),
            onRouteChange:(fn:()=>void)=>host.router?.onChange(fn),
            getNativeLyrics:(id:string,type:'LRC'|'TEXT',signal:AbortSignal)=>(signal.aborted ? Promise.resolve(null) : host.resources.getLyrics(id,type)),
            fetch:(url:string,options:RequestInit)=>host.net.fetch(url,options),
            playTrack:(id:string)=>host.client.playTrackById(id),
            playVibe:(params:Parameters<typeof host.client.playVibe>[0])=>host.client.playVibe(params),
            showToast:(message:string)=>report(host.notifications.info(message)),
        }
        host.onCleanup(startInterface(bridge))
        host.onCleanup(()=>{trackListeners.clear();queueListeners.clear()})
    },
})
