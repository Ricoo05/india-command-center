import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { Location } from '../../shared/model';
import { imageryTiles } from '../../shared/imagery';

export function TiledImagery({location,date,style,onComplete}:{location:Location;date:string;style:CSSProperties;onComplete:(date:string,blank:boolean,failed:number)=>void}) {
  const ref=useRef<HTMLCanvasElement>(null),complete=useRef(onComplete);
  complete.current=onComplete;
  useEffect(()=>{
    const abort=new AbortController(),canvas=ref.current;
    if(!canvas)return;
    const context=canvas.getContext('2d');if(!context)return;
    const size=canvas.width;
    context.fillStyle='#000';context.fillRect(0,0,canvas.width,canvas.height);canvas.dataset.state='loading';
    const tiles=imageryTiles(location,date,canvas.width);let index=0,failed=0;
    const minX=Math.min(...tiles.map(t=>t.x)),minY=Math.min(...tiles.map(t=>t.y));
    const tileWidth=tiles[0].width,tileHeight=tiles[0].height;
    const buffer=document.createElement('canvas');
    buffer.width=Math.round((Math.max(...tiles.map(t=>t.x))-minX)/tileWidth+1)*512;
    buffer.height=Math.round((Math.max(...tiles.map(t=>t.y))-minY)/tileHeight+1)*512;
    const bufferContext=buffer.getContext('2d')!;
    async function worker() {
      while(index<tiles.length&&!abort.signal.aborted) {
        const tile=tiles[index++];
        try {
          const response=await fetch(tile.url,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(12000)])});
          if(!response.ok)throw Error('Source tile unavailable');
          const bitmap=await createImageBitmap(await response.blob());
          if(!abort.signal.aborted){
            bufferContext.drawImage(bitmap,Math.round((tile.x-minX)/tileWidth)*512,Math.round((tile.y-minY)/tileHeight)*512);
            context!.drawImage(buffer,-minX/tileWidth*512,-minY/tileHeight*512,size/tileWidth*512,size/tileHeight*512,0,0,size,size);
          }
          bitmap.close();
        } catch { if(!abort.signal.aborted)failed++; }
      }
    }
    void Promise.all(Array.from({length:4},worker)).then(()=>{
      if(abort.signal.aborted)return;
      const sample=document.createElement('canvas');sample.width=16;sample.height=16;
      const sampleContext=sample.getContext('2d');let brightest=0;
      if(sampleContext){sampleContext.drawImage(canvas,0,0,16,16);const pixels=sampleContext.getImageData(0,0,16,16).data;for(let i=0;i<pixels.length;i+=4)brightest=Math.max(brightest,pixels[i],pixels[i+1],pixels[i+2]);}
      canvas.dataset.state=failed?'partial':brightest<8?'empty':'ready';
      complete.current(date,brightest<8,failed);
    });
    return()=>abort.abort();
  },[location.lat,location.lon,date]);
  return <canvas ref={ref} className="imagery-tile-canvas" width={1600} height={1600} style={style} role="img" aria-label={`NASA MODIS daily composite ${date}`}/>;
}
