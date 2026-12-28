import { GeographicTilingScheme, UrlTemplateImageryProvider, type ImageryLayer, type ImageryTypes, type Request } from 'cesium';

// Shaded relief rendered in Blender from public elevation data. The shading is
// exaggerated so mountains show from space. The globe's own shape is unchanged.
// Source and credits: public/earth-relief/README.md
const coarseLevel = 2, tileSize = 512;
// The finest level covers India and its neighbours. Elsewhere it reuses level 2.
const detailed = (x:number, y:number) => x>=10&&x<=12&&y>=1&&y<=4;

export function createReliefProvider() {
  const provider = new UrlTemplateImageryProvider({
    url:'/earth-relief/{z}/{x}/{y}.webp',tilingScheme:new GeographicTilingScheme(),tileWidth:tileSize,tileHeight:tileSize,maximumLevel:coarseLevel+1,enablePickFeatures:false,
    credit:'Relief shading from Terrain Tiles elevation (Mapzen, USGS, NOAA and others), exaggerated',
  });
  const read = provider.requestImage.bind(provider);
  provider.requestImage = (x:number, y:number, level:number, request?:Request) => {
    if (level<=coarseLevel||detailed(x,y)) return read(x,y,level,request);
    return read(x>>1,y>>1,coarseLevel,request)?.then((image:ImageryTypes)=>{
      const canvas=document.createElement('canvas'), half=tileSize/2;
      canvas.width=canvas.height=half;
      canvas.getContext('2d')!.drawImage(image as CanvasImageSource,(x&1)*half,(y&1)*half,half,half,0,0,half,half);
      return canvas;
    });
  };
  return provider;
}

// Full strength from orbit, gone before real terrain detail takes over.
const fadeFrom = Math.log(3_500_000), fadeTo = Math.log(700_000);
export function fadeRelief(layer:ImageryLayer, height:number, visible:boolean) {
  // Staying just below 1 keeps one map shader in use, so the fade causes no pause.
  const alpha=visible?Math.min(.98,Math.max(0,(Math.log(Math.max(1,height))-fadeTo)/(fadeFrom-fadeTo))):0;
  layer.show=alpha>0;
  layer.alpha=alpha;
}
