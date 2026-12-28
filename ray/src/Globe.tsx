import { memo, useEffect, useRef, useState } from 'react';
import { Viewer, Cartesian3, Color, GeographicTilingScheme, UrlTemplateImageryProvider, ImageryLayer, ScreenSpaceEventHandler, ScreenSpaceEventType, Cartographic, Math as CesiumMath, defined, Entity, LabelStyle, Cartesian2, ArcGisMapServerImageryProvider, HeadingPitchRange, Matrix4, LabelCollection, DistanceDisplayCondition, NearFarScalar, EllipsoidGeodesic, BoundingSphere, CustomDataSource, WebMapServiceImageryProvider, type Billboard } from 'cesium';
import { createReliefProvider, fadeRelief } from './EarthRelief';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import countryLabels from './world-labels.json';
import { shortPlaceName, type Location, type Observation } from '../shared/model';
import type { PublicCamera } from '../shared/camera';
import type { TrafficRecord } from '../shared/tracking';
import {roadFlow,roadFlowStyles,type RoadStation} from '../shared/road-conditions';
import { incidentCategories, type IncidentReport } from '../shared/incidents';
import { Cesium3DTileset, ColorGeometryInstanceAttribute, ConstantPositionProperty, ConstantProperty, Credit, EllipsoidTerrainProvider, GeometryInstance, HeightReference, PerInstanceColorAppearance, PolygonGeometry, PolygonHierarchy, Primitive, PrimitiveCollection, PropertyBag, Resource, sampleTerrain } from 'cesium';
import { weatherSatellites, type WeatherScene } from '../shared/weather-imagery';
import { OpenTerrain } from './workbench/OpenTerrain';
import { ImageryDetail } from './workbench/ImageryDetail';
import type { CameraPose } from '../shared/viewpoint';
import {geometryPoints,type Annotation,type Coordinate,type Drawing} from '../shared/annotations';
import { errorText } from './error-text';
export type MapView={lat:number;lon:number;metersPerPixel:number;camera:CameraPose};
function capturedCamera(v:Viewer):CameraPose{const p=v.camera.positionCartographic,d=v.camera.directionWC,u=v.camera.upWC;return {lon:CesiumMath.toDegrees(p.longitude),lat:CesiumMath.toDegrees(p.latitude),height:p.height,direction:[d.x,d.y,d.z],up:[u.x,u.y,u.z]};}
function cameraOptions(pose:CameraPose){return {destination:Cartesian3.fromDegrees(pose.lon,pose.lat,pose.height),orientation:{direction:new Cartesian3(...pose.direction),up:new Cartesian3(...pose.up)}};}
type Props = { location: Location; observations: Observation[]; showEvents: boolean; showMap: boolean; mode?: string; command: {name: string; seq: number}; onSelect: (location: Location) => void;cameras?:PublicCamera[];showNaturalEvents?:boolean;traffic?:TrafficRecord[];incidentReports?:IncidentReport[];weatherScene?:WeatherScene;weatherOpacity?:number;selectionMarker?:boolean;terrainEnabled?:boolean;buildingsEnabled?:boolean;ultraDetail?:boolean;roadTraffic?:boolean;roadStations?:RoadStation[];onRoadStationPicked?:(id:number)=>void;initialPose?:CameraPose;annotations?:Annotation[];annotationsVisible?:boolean;drawing?:Drawing|null;onDrawPoint?:(point:Coordinate)=>void;onAnnotationPicked?:(id:string)=>void;onExploreAircraft?:(location:Location|null)=>void;onViewChanged?:(view:MapView|null)=>void };
const noCameras:PublicCamera[]=[];
const noTraffic:TrafficRecord[]=[];
const noRoadStations:RoadStation[]=[];
const noIncidents:IncidentReport[]=[];
const noAnnotations:Annotation[]=[];
// Fill a wide map with the whole Earth, and keep it inside a narrow one.
const orbitalHeight = (canvas:HTMLCanvasElement) => canvas.clientWidth>canvas.clientHeight*1.1?13_500_000:19_500_000;
function viewCenter(v:Viewer) {
  const screen=new Cartesian2(v.canvas.clientWidth/2,v.canvas.clientHeight/2);
  if(!v.scene.globe.show&&v.scene.pickPositionSupported){const point=v.scene.pickPosition(screen);if(point)return point;}
  const ray=v.camera.getPickRay(screen);
  return (ray&&v.scene.globe.pick(ray,v.scene))??v.camera.pickEllipsoid(screen);
}
function viewPixelSize(v:Viewer,center:Cartesian3,width:number,height:number){
  const distance=v.camera.distanceToBoundingSphere(new BoundingSphere(center,0));
  const size=v.camera.frustum.getPixelDimensions(width,height,distance,1,new Cartesian2());
  return Math.max(size.x,size.y);
}
function nativeImagery(provider:ArcGisMapServerImageryProvider,level:number){
  return new UrlTemplateImageryProvider({
    url:'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    tilingScheme:provider.tilingScheme,rectangle:provider.rectangle,
    tileWidth:provider.tileWidth,tileHeight:provider.tileHeight,
    maximumLevel:Math.min(level,provider.maximumLevel??level),
    tileDiscardPolicy:provider.tileDiscardPolicy,credit:provider.credit,
  });
}
const planeIcon = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M16 2c-1.3 0-2 1.7-2 3.2v7.3L3 20v2l11-3v6l-3 2v2l5-1 5 1v-2l-3-2v-6l11 3v-2l-11-7.5V5.2c0-1.5-.7-3.2-2-3.2z" fill="#8ad9ff" stroke="#173a58" stroke-width="1.5"/></svg>');
const clusterIcons = new Map<string,string>();
function clusterIcon(count:number) {
  const text=count>99?'99+':String(count);
  const cached=clusterIcons.get(text);
  if (cached) return cached;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#254452" stroke="#93b3c2"/><text x="16" y="20" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="11" fill="#fff">${text}</text></svg>`;
  const url='data:image/svg+xml,'+encodeURIComponent(svg);
  clusterIcons.set(text,url);
  return url;
}
function GlobeView({ location, observations, showEvents, showMap, mode = 'Satellite', command, onSelect,cameras=noCameras,showNaturalEvents=true,traffic=noTraffic,incidentReports=noIncidents,weatherScene,weatherOpacity=.65,selectionMarker=true,terrainEnabled=false,buildingsEnabled=false,ultraDetail=false,roadTraffic=false,roadStations=noRoadStations,onRoadStationPicked,initialPose,annotations=noAnnotations,annotationsVisible=true,drawing=null,onDrawPoint,onAnnotationPicked,onExploreAircraft,onViewChanged }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const weatherImagery = useRef<ImageryLayer | null>(null);
  const basemap = useRef<ImageryLayer | null>(null);
  const relief = useRef<ImageryLayer | null>(null);
  const satelliteProvider=useRef<ArcGisMapServerImageryProvider|null>(null);
  const satelliteLevel=useRef(19);
  const streetMap = useRef<ImageryLayer | null>(null);
  const roadLayer=useRef<ImageryLayer|null>(null);
  const [roadFrame,setRoadFrame]=useState(0);
  const [roadNotice,setRoadNotice]=useState('');
  const [roadReceivedAt,setRoadReceivedAt]=useState<string|null>(null);
  const explore = useRef(onExploreAircraft);
  explore.current=onExploreAircraft;
  const changed = useRef(onViewChanged);
  changed.current=onViewChanged;
  const highQuality=useRef(ultraDetail);
  highQuality.current=ultraDetail;
  const refreshView=useRef<()=>void>(()=>{});
  const deferDetail=useRef<()=>void>(()=>{});
  const [weatherTilesFailed, setWeatherTilesFailed] = useState(false);
  const weatherSatellite = weatherScene?.satellite;
  const weatherTime = weatherScene?.observedAt;
  const markers = useRef<CustomDataSource | null>(null);
  const trafficMarkers = useRef<CustomDataSource | null>(null);
  const roadMarkers=useRef<CustomDataSource|null>(null);
  const pickRoadStation=useRef(onRoadStationPicked);
  pickRoadStation.current=onRoadStationPicked;
  const plottedTraffic=useRef(new Map<string,TrafficRecord>());
  const annotationLayer=useRef<CustomDataSource|null>(null),drawingLayer=useRef<CustomDataSource|null>(null);
  const annotationPick=useRef(onAnnotationPicked);annotationPick.current=onAnnotationPicked;
  const drawPoint=useRef(onDrawPoint);drawPoint.current=onDrawPoint;
  const draft=useRef(drawing);draft.current=drawing;
  const latestAnnotations=useRef(annotations);latestAnnotations.current=annotations;
  const buildingShapes=useRef<PrimitiveCollection|null>(null);
  const googleTiles=useRef<Cesium3DTileset|null>(null);
  const googleRequest=useRef<Promise<Cesium3DTileset>|null>(null);
  const googleCredit=useRef(new Credit('Google Maps',true));
  const [googleVisible,setGoogleVisible]=useState(false);
  const [googleLoading,setGoogleLoading]=useState(false);
  const [googleNotice,setGoogleNotice]=useState('');
  const [nativeResolution,setNativeResolution]=useState<number|null>(null);
  const nativeDetail=useRef<number|null>(null);nativeDetail.current=nativeResolution;
  const moving=useRef(false);
  const [isMoving,setIsMoving]=useState(false);
  const lastLocation = useRef(location);
  const select = useRef(onSelect);
  const initial = useRef(location);
  const initialCamera=useRef(initialPose);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const measuring=useRef(false);
  const firstPoint=useRef<Cartographic|null>(null);
  const [measurement,setMeasurement]=useState('');
  const [tilesLoading,setTilesLoading]=useState(true);
  const [surfaceLoading,setSurfaceLoading]=useState(true);
  const [imageryState,setImageryState]=useState<'loading'|'ready'|'partial'|'fallback'>('loading');
  const [streetState,setStreetState]=useState<'loading'|'ready'|'partial'|'offline'>('loading');
  const [terrainNotice,setTerrainNotice]=useState('');
  const [buildingNotice,setBuildingNotice]=useState('');
  const [buildingCount,setBuildingCount]=useState(0);
  const currentStyle=useRef({showMap,mode});
  const [viewInfo,setViewInfo]=useState({height:0,heading:0,scale:0,displayScale:0,range:Infinity,lat:0,lon:0,width:0,bufferHeight:0});
  const buildingLat=Math.round(viewInfo.lat*500)/500;
  const buildingLon=Math.round(viewInfo.lon*500)/500;
  const buildingsInRange=viewInfo.range<=6500;
  const trafficInRange=viewInfo.range<=120000;
  currentStyle.current={showMap,mode};
  select.current = onSelect;
  useEffect(() => {
    if (!element.current) return;
    let instance: Viewer | undefined;
    let handler: ScreenSpaceEventHandler | undefined;
    let loadingDeadline: ReturnType<typeof setTimeout> | undefined;
    let detailTimer: ReturnType<typeof setTimeout> | undefined;
    let removeResize: (()=>void)|undefined;
    let removeInput: (()=>void)|undefined;
    try {
      const provider = new UrlTemplateImageryProvider({ url: '/cesium/Assets/Textures/NaturalEarthII/{z}/{x}/{reverseY}.jpg', tilingScheme: new GeographicTilingScheme(), maximumLevel: 2, credit: 'Natural Earth II · historical cartographic texture, not current imagery' });
      instance = new Viewer(element.current, { baseLayer: new ImageryLayer(provider), useBrowserRecommendedResolution: false, skyBox: false, contextOptions:{webgl:{alpha:true,antialias:false}}, baseLayerPicker: false, geocoder: false, animation: false, timeline: false, sceneModePicker: false, homeButton: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false, selectionIndicator: false, requestRenderMode: true, maximumRenderTimeChange: Infinity });
      viewer.current = instance;
      const v = instance;
      // Satellite imagery is added below this layer. Streets and weather go above it.
      relief.current=v.imageryLayers.addImageryProvider(createReliefProvider(),1);
      const data = new CustomDataSource('Public observations');
      markers.current=data;
      void v.dataSources.add(data);
      const tracks = new CustomDataSource('Recent aircraft and vessels');
      trafficMarkers.current = tracks;
      plottedTraffic.current.clear();
      void v.dataSources.add(tracks);
      roadMarkers.current=new CustomDataSource('Fintraffic road measurements');
      void v.dataSources.add(roadMarkers.current);
      annotationLayer.current=new CustomDataSource('User research annotations');void v.dataSources.add(annotationLayer.current);
      drawingLayer.current=new CustomDataSource('Unsaved research drawing');void v.dataSources.add(drawingLayer.current);
      buildingShapes.current=v.scene.primitives.add(new PrimitiveCollection());
      data.clustering.enabled=true;
      data.clustering.pixelRange=38;
      data.clustering.minimumClusterSize=4;
      data.clustering.clusterEvent.addEventListener((entities:Entity[],cluster:{label:{show:boolean};point:{show:boolean};billboard:Billboard})=>{
        cluster.label.show=false;
        cluster.point.show=false;
        cluster.billboard.show=true;
        cluster.billboard.id=entities;
        cluster.billboard.image=clusterIcon(entities.length);
        cluster.billboard.width=27;
        cluster.billboard.height=27;
      });
      v.scene.backgroundColor = Color.TRANSPARENT;
      v.scene.postProcessStages.fxaa.enabled = true;
      v.scene.msaaSamples = 1;
      v.scene.globe.maximumScreenSpaceError = 1.4;
      v.scene.globe.tileCacheSize = 256;
      v.scene.globe.baseColor = Color.fromCssColorString('#0c2632');
      v.scene.globe.enableLighting = false;
      v.scene.screenSpaceCameraController.minimumZoomDistance=20;
      v.resolutionScale = Math.min(1, 2 / window.devicePixelRatio);
      v.scene.fog.enabled = false;
      void ArcGisMapServerImageryProvider.fromUrl('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer', {enablePickFeatures:false}).then(p => { if (!v.isDestroyed()) { satelliteProvider.current=p;const layer=v.imageryLayers.addImageryProvider(nativeImagery(p,19),1); basemap.current=layer; layer.saturation=.98; layer.contrast=1.12; layer.brightness=.84;layer.show=currentStyle.current.showMap&&currentStyle.current.mode!=='Map'; setImageryState('partial');p.errorEvent.addEventListener(()=>{if(!v.isDestroyed())setImageryState('partial');});v.scene.requestRender(); } }).catch(() => {if(!v.isDestroyed()){setImageryState('fallback');setTilesLoading(false);}});
      const labels = v.scene.primitives.add(new LabelCollection());
      for(const item of countryLabels.filter(item=>item.rank<=4)) labels.add({position:Cartesian3.fromDegrees(item.lon,item.lat,2000),text:item.name.toUpperCase(),font:'600 11px Arial',fillColor:Color.WHITE,outlineColor:Color.BLACK,outlineWidth:3,style:LabelStyle.FILL_AND_OUTLINE,scaleByDistance:new NearFarScalar(1000000,1,7000000,.65),distanceDisplayCondition:new DistanceDisplayCondition(150000,item.rank>=4?2400000:10000000)});
      v.scene.globe.tileLoadProgressEvent.addEventListener((count:number)=>{
        setSurfaceLoading(count>0);
        if(!count&&basemap.current){setTilesLoading(false);setImageryState('ready');}
        // New ground height changes the distance and scale shown for this view.
        if(!count&&!moving.current)refreshView.current();
        v.scene.requestRender();
      });
      v.scene.renderError.addEventListener((_scene:unknown,cause:unknown)=>{
        setError('The 3D renderer stopped. Reload the page to reconnect. '+(cause instanceof Error?cause.message:''));
      });
      const finishedLoading=()=>{if(basemap.current&&v.scene.globe.tilesLoaded){setTilesLoading(false);setImageryState('ready');clearTimeout(loadingDeadline);v.scene.postRender.removeEventListener(finishedLoading);}};
      v.scene.postRender.addEventListener(finishedLoading);
      loadingDeadline=setTimeout(()=>{if(!v.isDestroyed())setTilesLoading(false);},12000);
      const pose=initialCamera.current??initial.current.viewpoint?.camera;
      v.camera.setView(pose?cameraOptions(pose):{ destination: Cartesian3.fromDegrees(initial.current.lon, initial.current.lat, orbitalHeight(v.canvas)) });
      const showRelief=()=>{
        const {showMap:shown,mode:view}=currentStyle.current;
        if(relief.current)fadeRelief(relief.current,v.camera.positionCartographic.height,shown&&(view==='Satellite'||view==='Map'));
      };
      const updateView=()=>{
        showRelief();
        const height=v.camera.positionCartographic.height;
        const center=viewCenter(v);
        const point=center&&Cartographic.fromCartesian(center);
        const range=center?Cartesian3.distance(v.camera.positionWC,center):Infinity;
        const detail=range<120_000;
        const {clientWidth,clientHeight}=v.canvas;
        const interactive=moving.current;
        if(clientWidth&&clientHeight){
          const ratio=window.devicePixelRatio||1;
          const target=!interactive&&highQuality.current&&range<=12_000?Math.min(
            Math.max(3840/clientWidth,2160/clientHeight),
            4096/clientWidth,3072/clientHeight,Math.sqrt(12_000_000/(clientWidth*clientHeight)),
          )/ratio:Math.min(1,1920/(clientWidth*ratio),1080/(clientHeight*ratio));
          if(Math.abs(v.resolutionScale-target)>.001){v.resolutionScale=target;v.forceResize();}
        }
        v.scene.postProcessStages.fxaa.enabled=!interactive&&!(highQuality.current&&range<=12_000);
        v.scene.globe.maximumScreenSpaceError=interactive?2.6:detail?1.6:1.8;
        if(googleTiles.current)googleTiles.current.maximumScreenSpaceError=interactive?20:6;
        v.scene.globe.tileCacheSize=detail?320:256;
        if(basemap.current){
          basemap.current.brightness=detail?1:.84;
          basemap.current.contrast=detail?1.04:1.12;
        }
        const width=v.scene.drawingBufferWidth,bufferHeight=v.scene.drawingBufferHeight;
        const lat=point?CesiumMath.toDegrees(point.latitude):0;
        const lon=point?CesiumMath.toDegrees(point.longitude):0;
        // Use pixel ratio 1: supplied dimensions already specify physical or CSS pixels.
        const scale=center&&width&&bufferHeight?viewPixelSize(v,center,width,bufferHeight):0;
        const metersPerPixel=center&&clientWidth&&clientHeight?viewPixelSize(v,center,clientWidth,clientHeight):0;
        if(!interactive){
          changed.current?.(point?{lat,lon,metersPerPixel,camera:capturedCamera(v)}:null);
          setViewInfo({height,heading:CesiumMath.toDegrees(v.camera.heading),scale,displayScale:metersPerPixel,range,lat,lon,width,bufferHeight});
        }
        v.scene.requestRender();
      };
      const beginMove=()=>{
        clearTimeout(detailTimer);
        if(!moving.current){moving.current=true;setIsMoving(true);updateView();}
      };
      const finishMove=()=>{
        clearTimeout(detailTimer);
        const settle=()=>{
          if(v.isDestroyed())return;
          moving.current=false;setIsMoving(false);updateView();
        };
        detailTimer=setTimeout(settle,850);
      };
      // Track world-space motion instead of moveEnd: changing the render buffer
      // also invalidates Cesium's camera view and can retrigger those events.
      const previousPosition=Cartesian3.clone(v.camera.positionWC);
      const previousDirection=Cartesian3.clone(v.camera.directionWC);
      const previousUp=Cartesian3.clone(v.camera.upWC);
      v.scene.preUpdate.addEventListener(()=>{
        if(Cartesian3.equalsEpsilon(previousPosition,v.camera.positionWC,0,.001)&&
           Cartesian3.equalsEpsilon(previousDirection,v.camera.directionWC,0,1e-7)&&
           Cartesian3.equalsEpsilon(previousUp,v.camera.upWC,0,1e-7))return;
        Cartesian3.clone(v.camera.positionWC,previousPosition);
        Cartesian3.clone(v.camera.directionWC,previousDirection);
        Cartesian3.clone(v.camera.upWC,previousUp);
        showRelief();
        beginMove();finishMove();
      });
      refreshView.current=updateView;
      deferDetail.current=()=>{beginMove();finishMove();};
      const prepareInteraction=()=>deferDetail.current();
      v.canvas.addEventListener('pointerdown',prepareInteraction,{passive:true});
      v.canvas.addEventListener('wheel',prepareInteraction,{passive:true});
      removeInput=()=>{
        v.canvas.removeEventListener('pointerdown',prepareInteraction);
        v.canvas.removeEventListener('wheel',prepareInteraction);
      };
      window.addEventListener('resize',updateView);
      removeResize=()=>window.removeEventListener('resize',updateView);
      updateView();
      handler = new ScreenSpaceEventHandler(v.scene.canvas);
      handler.setInputAction((event: {position: Cartesian2}) => {
        if(draft.current){
          const ray=v.camera.getPickRay(event.position),hit=!v.scene.globe.show&&v.scene.pickPositionSupported?v.scene.pickPosition(event.position):(ray&&v.scene.globe.pick(ray,v.scene));
          if(hit){const point=Cartographic.fromCartesian(hit);drawPoint.current?.([CesiumMath.toDegrees(point.longitude),CesiumMath.toDegrees(point.latitude)]);}return;
        }
        const picked = v.scene.pick(event.position);
        if(!measuring.current&&defined(picked)&&Array.isArray(picked.id)){
          const points=picked.id.map((entity:Entity)=>entity.position?.getValue(v.clock.currentTime)).filter(Boolean) as Cartesian3[];
          if(points.length)v.camera.flyToBoundingSphere(BoundingSphere.fromPoints(points),{duration:.8,offset:new HeadingPitchRange(0,-Math.PI/2,Math.max(10000,BoundingSphere.fromPoints(points).radius*4))});
          return;
        }
        if (!measuring.current && defined(picked) && picked.id instanceof Entity && picked.id.properties) {
          const annotation=picked.id.properties.annotationId?.getValue(v.clock.currentTime);
          if(typeof annotation==='string'){annotationPick.current?.(annotation);return;}
          const station=picked.id.properties.roadStationId?.getValue(v.clock.currentTime);
          if(typeof station==='number'){pickRoadStation.current?.(station);return;}
          const props = picked.id.properties.getValue(v.clock.currentTime) as Location;
          select.current(props); return;
        }
        const ray = v.camera.getPickRay(event.position);
        const hit = !v.scene.globe.show&&v.scene.pickPositionSupported?v.scene.pickPosition(event.position):(ray && v.scene.globe.pick(ray, v.scene));
        if (!hit) return;
        const point = Cartographic.fromCartesian(hit);
        if(measuring.current){
          if(!firstPoint.current){firstPoint.current=point;setMeasurement('Select the second point to measure distance.');}
          else{const distance=new EllipsoidGeodesic(firstPoint.current,point).surfaceDistance/1000;setMeasurement(`Ellipsoid distance: ${distance.toFixed(2)} km. Elevation is not included.`);firstPoint.current=null;measuring.current=false;}
          return;
        }
        const lat = CesiumMath.toDegrees(point.latitude), lon = CesiumMath.toDegrees(point.longitude);
        select.current({ name: `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`, lat, lon, source: 'Globe selection · WGS84 ellipsoid' });
      }, ScreenSpaceEventType.LEFT_CLICK);
      setReady(true);
    } catch (err) { setError(`The 3D globe could not start. Enable WebGL in your browser. ${errorText(err)}`); }
    return () => { clearTimeout(loadingDeadline);clearTimeout(detailTimer);removeResize?.();removeInput?.();refreshView.current=()=>{};deferDetail.current=()=>{};handler?.destroy(); instance?.destroy(); viewer.current = null;markers.current=null;trafficMarkers.current=null;buildingShapes.current=null;googleTiles.current=null;googleRequest.current=null; };
  }, []);
  useEffect(()=>refreshView.current(),[ultraDetail]);
  useEffect(()=>{
    const v=viewer.current,data=annotationLayer.current;if(!v||!data||!ready)return;
    data.show=annotationsVisible;data.entities.suspendEvents();data.entities.removeAll();
    for(const record of annotations){
      const color=Color.fromCssColorString(record.color),points=geometryPoints(record.geometry),first=points[0];
      const entity:Entity.ConstructorOptions={id:'annotation:'+record.id,name:'Research annotation · '+record.title,properties:{annotationId:record.id},position:Cartesian3.fromDegrees(first[0],first[1],25),label:{text:record.title,font:'12px sans-serif',style:LabelStyle.FILL_AND_OUTLINE,outlineWidth:3,pixelOffset:new Cartesian2(0,-19),distanceDisplayCondition:new DistanceDisplayCondition(0,50000),disableDepthTestDistance:50000}};
      if(record.geometry.type==='Point')entity.point={pixelSize:9,color:Color.fromCssColorString('#0a1922'),outlineColor:color,outlineWidth:3,disableDepthTestDistance:50000};
      else if(record.geometry.type==='LineString')entity.polyline={positions:Cartesian3.fromDegreesArray(record.geometry.coordinates.flat()),width:3,material:color,clampToGround:true};
      else {const [outer,...holes]=record.geometry.coordinates;entity.polygon={hierarchy:new PolygonHierarchy(Cartesian3.fromDegreesArray(outer.flat()),holes.map(ring=>new PolygonHierarchy(Cartesian3.fromDegreesArray(ring.flat())))),material:color.withAlpha(.25)};entity.polyline={positions:Cartesian3.fromDegreesArray(outer.flat()),width:2,material:color,clampToGround:true};}
      data.entities.add(entity);
    }
    data.entities.resumeEvents();v.scene.requestRender();
  },[ready,annotations,annotationsVisible]);
  useEffect(()=>{
    const v=viewer.current,data=drawingLayer.current;if(!v||!data||!ready)return;
    data.entities.suspendEvents();data.entities.removeAll();
    const points=drawing?.points??[],color=Color.fromCssColorString('#f0d18b');
    points.forEach(([lon,lat],index)=>data.entities.add({id:'draw:'+index,position:Cartesian3.fromDegrees(lon,lat,10),point:{pixelSize:7,color,outlineColor:Color.BLACK,outlineWidth:1,disableDepthTestDistance:Infinity}}));
    if(points.length>=2)data.entities.add({polyline:{positions:Cartesian3.fromDegreesArray((drawing?.kind==='Polygon'&&points.length>=3?[...points,points[0]]:points).flat()),width:3,material:color,clampToGround:true}});
    if(drawing?.kind==='Polygon'&&points.length>=3)data.entities.add({polygon:{hierarchy:Cartesian3.fromDegreesArray(points.flat()),material:color.withAlpha(.22)}});
    data.entities.resumeEvents();v.scene.requestRender();
  },[ready,drawing]);
  useEffect(()=>{if(ready)deferDetail.current();},[ready,terrainEnabled,buildingsEnabled]);
  useEffect(()=>{
    const v=viewer.current,p=satelliteProvider.current;
    if(!v||!ready||!p)return;
    const level=nativeResolution?Math.max(12,Math.min(22,Math.ceil(Math.log2(156543.033928*Math.max(.02,Math.cos(buildingLat*Math.PI/180))/nativeResolution)))):19;
    if(level===satelliteLevel.current)return;satelliteLevel.current=level;
    if(basemap.current)v.imageryLayers.remove(basemap.current);
    const layer=v.imageryLayers.addImageryProvider(nativeImagery(p,level),1);basemap.current=layer;
    layer.saturation=.98;layer.show=currentStyle.current.showMap&&currentStyle.current.mode!=='Map';refreshView.current();
  },[ready,nativeResolution,buildingLat]);
  useEffect(()=>{
    const v=viewer.current;if(!v||!ready)return;
    let active=true;
    const enabled=showMap&&mode==='Google 3D';
    if(!enabled){
      if(googleTiles.current)googleTiles.current.show=false;
      v.creditDisplay.removeStaticCredit(googleCredit.current);
      v.scene.globe.show=true;setGoogleVisible(false);setGoogleLoading(false);setGoogleNotice('');
      v.scene.requestRender();return;
    }
    function display(tileset:Cesium3DTileset){
      if(!active||v!.isDestroyed())return;
      tileset.show=true;v!.scene.globe.show=false;v!.creditDisplay.addStaticCredit(googleCredit.current);setGoogleVisible(true);setGoogleNotice('');v!.scene.requestRender();
    }
    if(googleTiles.current){display(googleTiles.current);return;}
    setGoogleNotice('Connecting to Google 3D imagery…');setGoogleLoading(true);
    googleRequest.current??=Cesium3DTileset.fromUrl(new Resource({url:'/api/google/3d/root'}),{
      maximumScreenSpaceError:6,cacheBytes:256*1024*1024,maximumCacheOverflowBytes:128*1024*1024,
      skipLevelOfDetail:true,cullRequestsWhileMoving:true,dynamicScreenSpaceError:true,
      preloadWhenHidden:false,preloadFlightDestinations:false,showCreditsOnScreen:true,enableCollision:true,
    }).then(tileset=>{
      if(v.isDestroyed()){tileset.destroy();throw Error('View closed');}
      v.scene.primitives.add(tileset);googleTiles.current=tileset;tileset.show=false;
      tileset.loadProgress.addEventListener((pending:number,processing:number)=>{if(!v.isDestroyed()&&tileset.show)setGoogleLoading(pending+processing>0);});
      tileset.tileFailed.addEventListener(()=>{if(!v.isDestroyed())setGoogleNotice('Some Google 3D tiles are unavailable. Switch to Satellite if detail does not load.');});
      return tileset;
    }).catch(error=>{googleRequest.current=null;throw error;});
    void googleRequest.current.then(display).catch(()=>{if(active&&!v.isDestroyed()){setGoogleNotice('Google 3D could not connect. Check Map connections, API access, billing and quota. Satellite remains visible.');setGoogleLoading(false);}});
    return()=>{active=false;};
  },[ready,showMap,mode]);
  useEffect(() => {
    const v = viewer.current; if (!v || !ready) return;
    v.entities.removeAll();
    if(selectionMarker)v.entities.add({ id: 'selection', position: Cartesian3.fromDegrees(location.lon, location.lat), point: { pixelSize: 11, color: Color.fromCssColorString('#66e5d4'), outlineColor: Color.WHITE, outlineWidth: 2, disableDepthTestDistance: Infinity }, label: { text: shortPlaceName(location.name), font: '13px sans-serif', style: LabelStyle.FILL_AND_OUTLINE, outlineWidth: 4, pixelOffset: new Cartesian2(0, -25), disableDepthTestDistance: Infinity } });
    v.scene.requestRender();
  },[location,ready,selectionMarker]);
  useEffect(()=>{
    const v=viewer.current,data=markers.current;if(!v||!data||!ready)return;
    data.entities.suspendEvents();data.entities.removeAll();
    observations.filter(event=>event.kind==='environment'?showNaturalEvents:showEvents).forEach(event => data.entities.add({ id: event.id, position: Cartesian3.fromDegrees(event.lon, event.lat, 1000), point: { pixelSize: Math.max(6, (event.magnitude ?? 2) * 2), color: Color.fromCssColorString(event.kind==='environment'?'#83bf89':'#f2b66d'), outlineColor: Color.fromCssColorString('#233c36'), outlineWidth: 2 }, properties: { id:event.id,name: event.title, lat: event.lat, lon: event.lon, source: event.provider||'USGS earthquake location' } }));
    cameras.forEach(camera=>data.entities.add({id:'camera:'+camera.id,position:Cartesian3.fromDegrees(camera.lon,camera.lat,100),point:{pixelSize:8,color:Color.fromCssColorString('#4ed3e3'),outlineColor:Color.fromCssColorString('#082633'),outlineWidth:2},properties:{id:'camera:'+camera.id,name:camera.name,lat:camera.lat,lon:camera.lon,source:camera.provider||'Public camera'}}));
    incidentReports.forEach(report=>data.entities.add({
      id:report.id, position:Cartesian3.fromDegrees(report.lon,report.lat,1000),
      point:{pixelSize:report.precision==='area'?7:9,color:Color.fromCssColorString('#20212b'),
        outlineColor:Color.fromCssColorString(incidentCategories[report.category].color),outlineWidth:2},
      properties:{id:report.id,name:report.place,lat:report.lat,lon:report.lon,source:report.publisher},
    }));
    data.entities.resumeEvents();
    v.scene.requestRender();
  }, [observations, showEvents, ready,cameras,showNaturalEvents,incidentReports]);
  useEffect(()=>{
    const v=viewer.current,data=trafficMarkers.current;
    if(!v||!data||!ready)return;
    const next=new Map(traffic.map(record=>['traffic:'+record.id,record]));
    const previous=plottedTraffic.current;
    const scale=new NearFarScalar(600_000,1.05,14_000_000,.28);
    data.entities.suspendEvents();
    for(const entity of [...data.entities.values])if(!next.has(entity.id))data.entities.remove(entity);
    for(const record of traffic){
      const id='traffic:'+record.id;
      const old=previous.get(id);
      if(old===record||old&&old.lat===record.lat&&old.lon===record.lon&&old.altitudeFeet===record.altitudeFeet&&old.heading===record.heading&&old.name===record.name&&old.provider===record.provider)continue;
      const aircraft=record.kind==='aircraft';
      const position=Cartesian3.fromDegrees(record.lon,record.lat,aircraft?Math.max(30,(record.altitudeFeet??0)*.3048):20);
      const heading=-CesiumMath.toRadians(record.heading??0);
      const properties={id,name:record.name,lat:record.lat,lon:record.lon,source:record.provider};
      const entity=data.entities.getById(id);
      if(entity){
        if(entity.position instanceof ConstantPositionProperty)entity.position.setValue(position);
        entity.properties=new PropertyBag(properties);
        if(entity.billboard?.rotation instanceof ConstantProperty)entity.billboard.rotation.setValue(heading);
      }else{
        data.entities.add({id,position,properties,
          billboard:aircraft?{image:planeIcon,width:19,height:19,rotation:heading,alignedAxis:Cartesian3.UNIT_Z,scaleByDistance:scale}:undefined,
          point:aircraft?undefined:{pixelSize:8,color:Color.fromCssColorString('#46c9bd'),outlineColor:Color.BLACK,outlineWidth:1},
        });
      }
    }
    plottedTraffic.current=next;
    data.entities.resumeEvents();
    v.scene.requestRender();
  },[ready,traffic]);
  useEffect(()=>{
    const v=viewer.current,layer=roadMarkers.current;
    if(!v||!layer||!ready)return;
    const ids=new Set(roadStations.map(station=>String(station.id)));
    layer.entities.suspendEvents();
    for(const entity of [...layer.entities.values])if(!ids.has(entity.id))layer.entities.remove(entity);
    for(const station of roadStations){
      const style=roadFlowStyles[roadFlow(station.readings)];
      const marker=layer.entities.getById(String(station.id));
      const color=Color.fromCssColorString(style.color);
      if(marker?.point?.color instanceof ConstantProperty){marker.point.color.setValue(color);continue;}
      layer.entities.add({
        id:String(station.id),name:station.name,position:Cartesian3.fromDegrees(station.lon,station.lat),
        properties:{roadStationId:station.id},
        point:{pixelSize:10,color,outlineColor:Color.fromCssColorString('#142730'),outlineWidth:2,
          heightReference:HeightReference.CLAMP_TO_GROUND,
          scaleByDistance:new NearFarScalar(35000,1.1,2500000,.6),
          distanceDisplayCondition:new DistanceDisplayCondition(0,4_000_000),disableDepthTestDistance:3000},
      });
    }
    layer.entities.resumeEvents();
    v.scene.requestRender();
  },[ready,roadStations]);
  useEffect(() => { const v = viewer.current; if (v && ready && location!==lastLocation.current) { lastLocation.current=location;v.camera.lookAtTransform(Matrix4.IDENTITY);if(location.viewpoint){v.camera.flyTo({...cameraOptions(location.viewpoint.camera),duration:window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:.8});return;}v.camera.flyToBoundingSphere(new BoundingSphere(Cartesian3.fromDegrees(location.lon,location.lat),1),{offset:new HeadingPitchRange(0,-Math.PI/2,location.id?300_000:800_000),duration:window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:1.4}); } }, [location, ready]);
  useEffect(() => {
    const v=viewer.current;
    if(!v||!ready)return;
    v.imageryLayers.get(0).show=showMap;
    if(basemap.current)basemap.current.show=showMap&&mode!=='Map';
    if(streetMap.current)streetMap.current.show=showMap&&mode==='Roads';
    v.scene.globe.enableLighting=mode==='Night';
    refreshView.current();
    v.scene.requestRender();
    if(!showMap||mode!=='Roads'||streetMap.current)return;
    let active=true;
    setStreetState('loading');
    void ArcGisMapServerImageryProvider.fromUrl(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer',{enablePickFeatures:false},
    ).then(provider=>{
      if(!active||v.isDestroyed())return;
      const index=weatherImagery.current?v.imageryLayers.indexOf(weatherImagery.current):v.imageryLayers.length;
      streetMap.current=v.imageryLayers.addImageryProvider(provider,index);
      setStreetState('ready');
      provider.errorEvent.addEventListener(()=>{if(!v.isDestroyed())setStreetState('partial');});
      v.scene.requestRender();
    }).catch(()=>{if(active&&!v.isDestroyed())setStreetState('offline');});
    return()=>{active=false;};
  },[showMap,mode,ready]);
  useEffect(()=>{
    if(!roadTraffic)return;
    const refresh=setInterval(()=>{if(!document.hidden)setRoadFrame(old=>old+1);},120000);
    return()=>clearInterval(refresh);
  },[roadTraffic]);
  useEffect(()=>{
    const v=viewer.current;if(!v||!ready)return;
    setRoadNotice('');setRoadReceivedAt(null);
    if(!roadTraffic||!trafficInRange||mode==='Google 3D')return;
    const controller=new AbortController();
    const provider=new UrlTemplateImageryProvider({
      url:'/api/road-traffic/tiles/{z}/{x}/{y}?frame='+roadFrame,
      tileWidth:512,tileHeight:512,maximumLevel:22,
      credit:new Credit('<a href="https://www.tomtom.com/" target="_blank" rel="noopener noreferrer">Traffic flow © TomTom</a>',true),
    });
    const layer=v.imageryLayers.addImageryProvider(provider);roadLayer.current=layer;layer.alpha=.9;
    provider.errorEvent.addEventListener(()=>{if(!v.isDestroyed())setRoadNotice('Some traffic tiles could not be refreshed. Check Map connections and provider quota.');});
    async function check(){
      try{
        const response=await fetch('/api/road-traffic/status',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        if(!response.ok)return;
        const status=await response.json();
        if(!controller.signal.aborted){
          setRoadReceivedAt(status.receivedAt);
          if(!status.configured)setRoadNotice('Connect a TomTom key in Map connections.');
          else if(status.requestsToday>=status.dailyLimit)setRoadNotice('The local traffic request limit has been reached for today.');
          else if(status.error)setRoadNotice(status.error);
        }
      }catch{/* Tile errors are displayed without stopping the base map. */}
    }
    void check();const statusTimer=setInterval(()=>void check(),10000);
    v.scene.requestRender();
    return()=>{controller.abort();clearInterval(statusTimer);if(!v.isDestroyed()){v.imageryLayers.remove(layer);roadLayer.current=null;v.scene.requestRender();}};
  },[ready,roadTraffic,trafficInRange,roadFrame,mode]);
  useEffect(()=>{
    const v=viewer.current;
    if(!v||!ready||!terrainEnabled)return;
    let loaded=false;
    let stop: (()=>void)|undefined;
    setTerrainNotice('Loading 3D terrain…');
    try {
      const provider=new OpenTerrain(()=>{if(!loaded){loaded=true;setTerrainNotice('');}});
      stop=provider.errorEvent.addEventListener(()=>{
        if(v.isDestroyed())return;
        if(!loaded){v.terrainProvider=new EllipsoidTerrainProvider();setTerrainNotice('Terrain unavailable. Showing smooth Earth.');}
        else setTerrainNotice('Some 3D terrain tiles are unavailable.');
        v.scene.requestRender();
      });
      v.terrainProvider=provider;
      v.scene.requestRender();
    } catch {
      setTerrainNotice('Terrain unavailable. Showing smooth Earth.');
    }
    return()=>{
      loaded=true;
      stop?.();
      if(!v.isDestroyed()){v.terrainProvider=new EllipsoidTerrainProvider();v.scene.requestRender();}
    };
  },[ready,terrainEnabled]);
  useEffect(()=>{
    const v=viewer.current,layer=buildingShapes.current;
    if(!v||!layer||!ready)return;
    layer.show=mode!=='Google 3D';
    if(mode==='Google 3D')return;
    if(!buildingsEnabled||!buildingsInRange){layer.removeAll();setBuildingCount(0);}
    setBuildingNotice(!buildingsEnabled?'':!buildingsInRange?'Zoom closer to see 3D buildings.':'Loading nearby buildings…');
    v.scene.requestRender();
    if(!buildingsEnabled||!buildingsInRange)return;
    const abort=new AbortController();
    void import('./workbench/OpenBuildings').then(module=>module.buildingsNear(buildingLat,buildingLon,abort.signal)).then(async({buildings,partial})=>{
      if(abort.signal.aborted||v.isDestroyed())return;
      const positions=buildings.map(building=>Cartographic.fromDegrees(building.lon,building.lat));
      if(!(v.terrainProvider instanceof EllipsoidTerrainProvider)){
        try{await sampleTerrain(v.terrainProvider,12,positions);}
        catch{
          if(abort.signal.aborted||v.isDestroyed())return;
          for(const point of positions)point.height=v.scene.globe.getHeight(point)??NaN;
        }
      }
      if(abort.signal.aborted||v.isDestroyed())return;
      const instances:GeometryInstance[]=[];
      for(let index=0;index<buildings.length;index++){
        const building=buildings[index],ground=positions[index].height;
        if(!Number.isFinite(ground))continue;
        const [outer,...holes]=building.rings;
        instances.push(new GeometryInstance({
          geometry:new PolygonGeometry({
            polygonHierarchy:new PolygonHierarchy(Cartesian3.fromDegreesArray(outer),holes.map(hole=>new PolygonHierarchy(Cartesian3.fromDegreesArray(hole)))),
            height:ground+building.base,extrudedHeight:ground+building.height,
            closeBottom:false,vertexFormat:PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes:{color:ColorGeometryInstanceAttribute.fromColor(Color.fromCssColorString(building.height>30?'#c7c3b9':'#aeb8bd'))},
        }));
      }
      layer.removeAll();
      if(instances.length)layer.add(new Primitive({
        geometryInstances:instances,appearance:new PerInstanceColorAppearance({translucent:false,closed:false}),
        asynchronous:true,allowPicking:false,
      }));
      setBuildingCount(instances.length);
      setBuildingNotice(partial?'Some building tiles are unavailable.':instances.length?'':buildings.length?'Building elevations are unavailable here.':'No mapped building heights here.');
      v.scene.requestRender();
    }).catch(()=>{
      if(!abort.signal.aborted)setBuildingNotice('The building source is unavailable.');
    });
    return()=>abort.abort();
  },[ready,buildingsEnabled,buildingsInRange,buildingLat,buildingLon,terrainEnabled,mode]);
  useEffect(() => {
    const v = viewer.current;
    setWeatherTilesFailed(false);
    if (!v || !ready || !weatherSatellite || !weatherTime) return;
    const source = weatherSatellites[weatherSatellite];
    const provider = new WebMapServiceImageryProvider({
      url:'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi',
      layers:source.layer,
      tilingScheme:new GeographicTilingScheme(),
      parameters:{version:'1.1.1',format:'image/png',transparent:true,time:weatherTime},
      maximumLevel:4,
      credit:'Infrared imagery · NASA GIBS / NASA SPoRT',
    });
    const stopListening = provider.errorEvent.addEventListener(() => setWeatherTilesFailed(true));
    const layer = v.imageryLayers.addImageryProvider(provider);
    weatherImagery.current = layer;
    v.scene.requestRender();
    return () => {
      stopListening();
      weatherImagery.current = null;
      if (!v.isDestroyed()) {
        v.imageryLayers.remove(layer);
        v.scene.requestRender();
      }
    };
  }, [ready, weatherSatellite, weatherTime]);
  useEffect(() => {
    const v = viewer.current, layer = weatherImagery.current;
    if (!v || !layer) return;
    layer.alpha = weatherOpacity;
    v.scene.requestRender();
  }, [ready, weatherSatellite, weatherTime, weatherOpacity]);
  useEffect(() => {
    const v = viewer.current; if (!v || !ready) return;
    if(command.name.startsWith('annotation:')){
      const record=latestAnnotations.current.find(item=>item.id===command.name.slice(11));
      if(record){
        const bounds=BoundingSphere.fromPoints(geometryPoints(record.geometry).map(([lon,lat])=>Cartesian3.fromDegrees(lon,lat)));
        v.camera.flyToBoundingSphere(bounds,{offset:new HeadingPitchRange(0,-Math.PI/2,Math.max(500,bounds.radius*3)),duration:window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:.8});
      }
      return;
    }
    if(command.name==='cancel-measure'){
      measuring.current=false;
      firstPoint.current=null;
      setMeasurement('');
      v.scene.requestRender();
      return;
    }
    if (command.name === 'home') v.camera.flyTo({ destination: Cartesian3.fromDegrees(location.lon, location.lat, orbitalHeight(v.canvas)), duration: 1 });
    if(command.name==='in'||command.name==='out'){
      const center=viewCenter(v);
      const range=center?Cartesian3.distance(v.camera.positionWC,center):v.camera.positionCartographic.height;
      if(command.name==='in')v.camera.zoomIn(Math.max(0,Math.min(range*.35,range-20)));
      else v.camera.zoomOut(range*.5);
    }
    if(command.name==='close-up'){
      const center=viewCenter(v),ground=center&&Cartographic.fromCartesian(center);
      const approach=()=>{
        if(ground&&!v.isDestroyed())v.camera.flyToBoundingSphere(new BoundingSphere(Cartographic.toCartesian(ground),1),{
          offset:new HeadingPitchRange(v.camera.heading,-Math.PI/2,650),
          duration:window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:1,
        });
      };
      // From far away the loaded ground is too coarse to give the real height of a hill town.
      if(ground&&terrainEnabled)void Promise.race([
        sampleTerrain(v.terrainProvider,12,[ground]).catch(()=>undefined),
        new Promise(resolve=>setTimeout(resolve,2000)),
      ]).then(()=>{if(!Number.isFinite(ground.height))ground.height=0;approach();});
      else approach();
    }
    if(command.name==='source-detail'&&nativeDetail.current){
      const center=viewCenter(v);
      if(center){
        const range=Cartesian3.distance(v.camera.positionWC,center);
        const scale=viewPixelSize(v,center,v.canvas.clientWidth,v.canvas.clientHeight);
        if(scale>0)v.camera.flyToBoundingSphere(new BoundingSphere(center,1),{offset:new HeadingPitchRange(v.camera.heading,v.camera.pitch,range*Math.max(1,nativeDetail.current/scale)),duration:.6});
      }
    }
    if(command.name==='north'||command.name==='tilt'){
      const center=viewCenter(v);
      if(center){
        const range=Cartesian3.distance(v.camera.positionWC,center);
        const heading=command.name==='north'?0:v.camera.heading;
        const pitch=command.name==='tilt'&&v.camera.pitch<CesiumMath.toRadians(-65)?CesiumMath.toRadians(-45):-Math.PI/2;
        v.camera.flyToBoundingSphere(new BoundingSphere(center,1),{offset:new HeadingPitchRange(heading,pitch,range),duration:0});
      }
    }
    if(command.name==='aircraft-here'){
      const hit=viewCenter(v);
      const point=hit&&Cartographic.fromCartesian(hit);
      const center=point?{
        name:'Current globe view',source:'Center of the 3D view · WGS84',
        lat:CesiumMath.toDegrees(point.latitude),lon:CesiumMath.toDegrees(point.longitude),
      }:null;
      explore.current?.(center);
    }
    if (command.name === 'measure') {measuring.current=true;firstPoint.current=null;setMeasurement('Select two points on Earth. The result measures WGS84 ellipsoid distance.');}
    v.scene.requestRender();
    // A command intentionally acts once per sequence, not on location changes.
  }, [command, ready]);
  const roads=mode==='Roads'&&(streetState==='ready'||streetState==='partial');
  const historical=!googleVisible&&!roads&&(mode==='Map'||imageryState==='fallback'||imageryState==='loading');
  const magnification=nativeResolution&&viewInfo.displayScale>0?nativeResolution/viewInfo.displayScale:0;
  return <><div className="globe-canvas" ref={element} data-ready={ready} data-render-mode={isMoving?'interactive':'detail'} data-surface-ready={googleVisible?!googleLoading:!surfaceLoading} aria-label="Interactive 3D Earth. Drag to rotate, scroll to zoom, control-drag to tilt." /><div className="map-telemetry"><span><small>CAMERA HEIGHT</small>{viewInfo.height<1000?Math.round(viewInfo.height)+' m':(viewInfo.height/1000).toLocaleString('en-GB',{maximumFractionDigits:1})+' km'}</span>{isMoving&&<span><small>RENDERING</small>Interactive</span>}{viewInfo.range<=12000&&!isMoving&&<span title="Actual canvas render size. Imagery resolution can be lower." data-render-buffer={`${viewInfo.width}x${viewInfo.bufferHeight}`}><small>RENDER SIZE</small>{viewInfo.width} × {viewInfo.bufferHeight}</span>}{viewInfo.range<=120000&&viewInfo.scale>0&&<span title="Ground scale. Source imagery detail varies."><small>VIEW SCALE</small>{viewInfo.scale.toLocaleString('en-GB',{maximumFractionDigits:2})} m/px</span>}<span><small>HEADING</small>{viewInfo.heading.toFixed(0)}°</span></div>{(googleVisible?googleLoading:tilesLoading||surfaceLoading)&&!error&&<div className="map-loading" role="status">{googleVisible?'Loading Google 3D detail…':tilesLoading?'Loading Earth imagery…':'Refining map detail…'}</div>}{!tilesLoading&&imageryState!=='ready'&&!roads&&!googleVisible&&<div className="imagery-notice" role="status">{imageryState==='fallback'?'Satellite source unavailable · historical basemap shown':'Earth ready · remote imagery is still loading'}</div>}
 {((terrainEnabled&&terrainNotice)||(buildingsEnabled&&buildingNotice)||mode==='Roads'&&streetState==='offline')&&<div className="terrain-notice" role="status">{terrainEnabled&&terrainNotice&&<div>{terrainNotice}</div>}{buildingsEnabled&&buildingNotice&&<div>{buildingNotice}</div>}{mode==='Roads'&&streetState==='offline'&&<div>Street map unavailable. Showing available imagery.</div>}</div>}
 {googleNotice&&<div className="google-imagery-notice" role="status">{googleNotice}</div>}
 {roadTraffic&&!trafficInRange&&<div className="road-traffic-notice" role="status">Zoom closer to see road traffic.</div>}
 {roadTraffic&&roadNotice&&<div className="road-traffic-notice" role="status">{roadNotice}</div>}
 {roadTraffic&&trafficInRange&&mode!=='Google 3D'&&<div className="road-traffic-legend">TomTom traffic flow<span><i style={{color:'#2ae57b'}}>● Free flow</i><i style={{color:'#ffc105'}}>● Slow</i><i style={{color:'#fb2d09'}}>● Congested</i></span><small>{roadReceivedAt?'Last received '+new Date(roadReceivedAt).toLocaleTimeString('en-GB',{timeZone:'UTC'})+' UTC':'Connecting to traffic tiles…'} · refreshes every 2 min</small></div>}
 {mode==='Satellite'&&magnification>1.5&&!isMoving&&<div className="source-quality-notice" role="status" data-source-magnification={magnification.toFixed(1)}>
   <strong>Imagery detail limit</strong><span>{Math.round(nativeResolution!*100)} cm per source pixel · {magnification.toFixed(1)}× enlargement</span>
   <p>Further zoom enlarges this captured image. It cannot reveal more detail or live changes.</p>
   <button onClick={()=>{
     const v=viewer.current,center=v&&viewCenter(v);if(!v||!center)return;
     const range=Cartesian3.distance(v.camera.positionWC,center);
     v.camera.flyToBoundingSphere(new BoundingSphere(center,1),{offset:new HeadingPitchRange(v.camera.heading,v.camera.pitch,range*magnification),duration:.6});
   }}>Fit source detail</button>
   <a href={'https://www.google.com/maps/@?'+new URLSearchParams({api:'1',map_action:'map',center:viewInfo.lat+','+viewInfo.lon,zoom:'20',basemap:'satellite'})} target="_blank" rel="noreferrer">Compare Google imagery ↗</a>
 </div>}
 <div className="map-source-credit">{googleVisible?'GOOGLE MAPS 3D':roads?'ESRI WORLD STREET MAP':historical?'NATURAL EARTH II':'ESRI WORLD IMAGERY'}<span>{googleVisible?'Captured 3D imagery · coverage varies · not live video':roads?'Roads and labels':historical?'Historical cartographic texture':viewInfo.height>700_000?'Captured imagery · not live · relief exaggerated':'Captured imagery · not live · source detail varies'}</span>
 {showMap&&!historical&&mode==='Satellite'&&viewInfo.range<6500&&<ImageryDetail lat={buildingLat} lon={buildingLon} onResolution={setNativeResolution}/>}
 {buildingsEnabled&&buildingCount>0&&mode!=='Google 3D'&&<a className="building-credit" data-building-count={buildingCount} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" title="3D building shapes use mapped footprints and approximate heights.">{buildingCount.toLocaleString('en-GB')} building shapes · approximate heights · © OpenStreetMap contributors · OpenFreeMap / OpenMapTiles</a>}
 {weatherSatellite&&weatherTime&&<span className="weather-scene-credit" data-weather-scene={weatherTime}>
  {weatherSatellites[weatherSatellite].name} · {weatherTime.replace('T',' ').replace('Z',' UTC')}{weatherTilesFailed?' · Some tiles unavailable':''}
 </span>}
 </div>{measurement&&<div className="measurement-readout" role="status">{measurement}<button aria-label="Close measurement" onClick={()=>{measuring.current=false;firstPoint.current=null;setMeasurement('');}}>×</button></div>}{error && <div className="globe-error" role="alert">{error}</div>}</>;
}
export const Globe = memo(GlobeView);
