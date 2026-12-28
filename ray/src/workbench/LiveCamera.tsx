import { useEffect, useRef, useState } from 'react';
import type { PublicCamera } from '../../shared/camera';
import type Hls from 'hls.js';
type Phase='Connecting'|'Playing'|'Buffering'|'Paused'|'Offline'|'Ended';
export function LiveCamera({camera}:{camera:PublicCamera}) {
 const ref=useRef<HTMLVideoElement>(null),hls=useRef<Hls|null>(null),progress=useRef({at:Date.now(),time:0,updates:0});
 const [phase,setPhase]=useState<Phase>('Connecting'),[live,setLive]=useState(false),[detail,setDetail]=useState('Reading provider stream'),[dimensions,setDimensions]=useState('');
 useEffect(()=>{
  const video=ref.current;if(!video||!camera.videoUrl)return;let disposed=false;
  setPhase('Connecting');setLive(false);progress.current={at:Date.now(),time:0,updates:0};
  void import('hls.js').then(({default:Player})=>{
   if(disposed)return;
   if(Player.isSupported()){
    const player=new Player({enableWorker:true,lowLatencyMode:true,backBufferLength:10,maxBufferLength:20,liveSyncDurationCount:2,liveMaxLatencyDurationCount:5});hls.current=player;
    player.on(Player.Events.LEVEL_LOADED,(_event,data)=>{if(!disposed){setLive(data.details.live);setDetail(data.details.live?'Provider HLS live playlist':'Provider video recording');}});
    player.on(Player.Events.MANIFEST_PARSED,()=>{void video.play().catch(()=>{setPhase('Paused');setDetail('Select Play to start video');});});
    player.on(Player.Events.ERROR,(_event,data)=>{if(disposed)return;if(data.fatal){setPhase('Offline');setDetail('The provider stream could not be played. Try another source.');player.destroy();hls.current=null;}else if(data.details.includes('Stall'))setPhase('Buffering');});
    player.loadSource(camera.videoUrl!);player.attachMedia(video);
   }else if(video.canPlayType('application/vnd.apple.mpegurl')){
    video.src=camera.videoUrl!;void fetch(camera.videoUrl!).then(r=>r.text()).then(manifest=>{if(!disposed)setLive(manifest.includes('#EXTM3U')&&!manifest.includes('#EXT-X-ENDLIST'));}).catch(()=>{});
    void video.play().catch(()=>setPhase('Paused'));
   }else{setPhase('Offline');setDetail('This browser cannot play HLS. Use the original provider player.');}
  }).catch(()=>{setPhase('Offline');setDetail('The video player could not load.');});
  const timer=setInterval(()=>{if(!video.paused&&Date.now()-progress.current.at>8000)setPhase(old=>old==='Playing'?'Buffering':old);},1500);
  return()=>{disposed=true;clearInterval(timer);hls.current?.destroy();hls.current=null;video.pause();video.removeAttribute('src');video.load();};
 },[camera.videoUrl]);
 function jumpToLive(){const video=ref.current;if(!video)return;const edge=hls.current?.liveSyncPosition??(video.seekable.length?video.seekable.end(video.seekable.length-1)-3:null);if(edge!==null)video.currentTime=edge;void video.play().catch(()=>{});}
 return <><div className="live-video-surface"><video ref={ref} controls muted autoPlay playsInline aria-label={camera.name+' video stream'} onLoadedMetadata={e=>setDimensions(e.currentTarget.videoWidth+' × '+e.currentTarget.videoHeight)} onTimeUpdate={e=>{const time=e.currentTarget.currentTime;if(time>progress.current.time+.1){progress.current={time,at:Date.now(),updates:progress.current.updates+1};if(progress.current.updates>=2&&!e.currentTarget.paused)setPhase('Playing');}}} onWaiting={()=>setPhase('Buffering')} onPause={()=>setPhase(old=>old==='Offline'?old:'Paused')} onEnded={()=>setPhase('Ended')} onError={()=>{setPhase('Offline');setDetail('The source video is unavailable.');}}/>{phase==='Connecting'||phase==='Offline'?<div className="live-video-message" role="status">{phase==='Connecting'?'Connecting to video…':detail}</div>:null}</div><figcaption><div><strong>{camera.name}</strong><small>{camera.provider} · {dimensions||'Resolution pending'}<br/>{detail}</small></div><span className={phase==='Playing'&&live?'verified-live':''}>{phase==='Playing'&&live?'LIVE · PLAYING':phase==='Playing'?'VIDEO · PLAYING':phase.toUpperCase()}<br/>{live&&<button onClick={jumpToLive}>Jump to live</button>}<br/><a href={camera.videoUrl} target="_blank" rel="noreferrer">Original stream ↗</a></span></figcaption></>;
}
