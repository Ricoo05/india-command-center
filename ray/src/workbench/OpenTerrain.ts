import {
  Credit, CustomHeightmapTerrainProvider, Request, RequestType, Resource, WebMercatorTilingScheme,
} from 'cesium';

const size = 33;
const maxLevel = 15;
const tileRoot = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

export class OpenTerrain extends CustomHeightmapTerrainProvider {
  constructor(onTile:()=>void) {
    const canvas = document.createElement('canvas');
    const pixels = canvas.getContext('2d', {willReadFrequently:true});
    if (!pixels) throw Error('Terrain decoding is unavailable');
    super({
      width:size, height:size,
      tilingScheme:new WebMercatorTilingScheme(),
      credit:new Credit('<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener noreferrer">Mapzen Terrain Tiles and data credits</a>', true),
      callback(x,y,level) {
        if(level>maxLevel)return undefined;
        const resource=new Resource({
          url:`${tileRoot}/${level}/${x}/${y}.png`,
          request:new Request({throttle:true,throttleByServer:true,type:RequestType.TERRAIN}),
        });
        return resource.fetchImage({preferImageBitmap:true,skipColorSpaceConversion:true})?.then(image=>{
          try {
            const {width,height}=image;
            if(width!==256||height!==256)throw Error('Unexpected elevation tile dimensions');
            if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
            pixels.drawImage(image,0,0);
            const rgba=pixels.getImageData(0,0,width,height).data;
            const heights=new Float32Array(size*size);
            for(let row=0;row<size;row++){
              const y=Math.round(row*(height-1)/(size-1));
              for(let col=0;col<size;col++){
                const x=Math.round(col*(width-1)/(size-1));
                const i=(y*width+x)*4;
                heights[row*size+col]=rgba[i]*256+rgba[i+1]+rgba[i+2]/256-32768;
              }
            }
            onTile();
            return heights;
          } finally {
            if(image instanceof ImageBitmap)image.close();
          }
        });
      },
    });
  }

  override getTileDataAvailable(_x: number,_y: number,level: number) {
    return level>maxLevel?false:undefined;
  }
}
