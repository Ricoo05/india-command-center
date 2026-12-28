import {useEffect,useRef,useState} from 'react';
import {annotationColors,parseAnnotationGeoJSON,type Geometry} from '../../shared/annotations';
import {measureText} from '../../shared/geo-measure';
import type {useAnnotations} from './useAnnotations';
type Props={tools:ReturnType<typeof useAnnotations>;onView:(id:string)=>void};
export function MapTools({tools,onView}:Props){
  const [title,setTitle]=useState(''),[note,setNote]=useState(''),[color,setColor]=useState<typeof annotationColors[number]>(annotationColors[0]);
  const [preview,setPreview]=useState<{raw:unknown;count:number}|null>(null),[fileError,setFileError]=useState('');
  const selected=tools.records.find(item=>item.id===tools.selectedId);
  useEffect(()=>{setTitle(selected?.title??'');setNote(selected?.note??'');setColor(selected?.color??annotationColors[0]);},[selected]);
  const draft=tools.drawing,minimum=draft?.kind==='Point'?1:draft?.kind==='LineString'?2:3;
  const geometry:Geometry|undefined=draft&&draft.points.length>=minimum?draft.kind==='Point'?{type:'Point',coordinates:draft.points[0]}:draft.kind==='LineString'?{type:'LineString',coordinates:draft.points}:{type:'Polygon',coordinates:[[...draft.points,draft.points[0]]]}:undefined;
  const saving=useRef(false);
  async function save(){const shape=geometry??selected?.geometry;if(!shape||saving.current)return;saving.current=true;try{await tools.save({title:title.trim()||'Research '+shape.type,note,color,geometry:shape,...(selected?.sourceUrl?{sourceUrl:selected.sourceUrl}:{})},draft?undefined:selected?.id);}finally{saving.current=false;}}
  async function read(file?:File){setPreview(null);setFileError('');if(!file)return;if(file.size>500000){setFileError('Choose a GeoJSON file smaller than 500 KB.');return;}try{const raw=JSON.parse(await file.text()),records=parseAnnotationGeoJSON(raw);setPreview({raw,count:records.length});}catch{setFileError('Use a FeatureCollection of 2D WGS84 points, lines or closed polygons. Up to 100 features and 5,000 coordinates are supported.');}}
  return <div className="map-tools-panel">
    <p>Research annotations are your own marks. They are separate from source-reported events.</p>
    <label className="map-tools-visible"><input type="checkbox" checked={tools.visible} onChange={e=>tools.setVisible(e.target.checked)}/>Show saved annotations</label>
    <div className="drawing-actions">{(['Point','LineString','Polygon'] as const).map(kind=><button key={kind} className={draft?.kind===kind?'active':''} onClick={()=>{tools.setSelectedId(null);tools.setDrawing({kind,points:[]});setTitle('');setNote('');}}>{kind==='Point'?'Add point':kind==='LineString'?'Draw line':'Draw area'}</button>)}</div>
    {draft&&<section className="drawing-progress"><strong>Click the globe to add {draft.kind==='Point'?'a point':'vertices'}.</strong><p>{draft.points.length} / {draft.kind==='Point'?1:500} points · {draft.points.length>=minimum?'Ready to save':`${minimum-draft.points.length} more needed to save`}</p><button disabled={!draft.points.length} onClick={()=>tools.setDrawing({...draft,points:draft.points.slice(0,-1)})}>Undo point</button><button onClick={()=>tools.setDrawing(null)}>Cancel drawing</button></section>}
    {(draft||selected)&&<section className="annotation-editor"><label>Annotation title<input aria-label="Annotation title" value={title} onChange={e=>setTitle(e.target.value)} maxLength={160}/></label><label>Research notes<textarea aria-label="Annotation notes" value={note} onChange={e=>setNote(e.target.value)} maxLength={4000} rows={3}/></label><label>Colour<select aria-label="Annotation colour" value={color} onChange={e=>setColor(e.target.value as typeof color)}>{annotationColors.map((value,i)=><option key={value} value={value}>{['Teal','Gold','Rose','Blue'][i]}</option>)}</select></label>
      {(geometry||selected)&&<p className="annotation-measure">{measureText(geometry??selected!.geometry)}</p>}<small>WGS84 ellipsoid measurement. Terrain slope is excluded. Self-crossing polygons use signed area; check the traced boundary.</small>
      <button className="primary-action" disabled={tools.busy||!geometry&&!selected} onClick={()=>void save()}>{draft?'Save annotation':'Save changes'}</button>
    </section>}
    {tools.error&&<p role="status">{tools.error}</p>}
    <h2>Saved annotations · {tools.records.length}</h2>
    {tools.records.map(item=><article className="annotation-row" key={item.id}><button onClick={()=>{tools.setDrawing(null);tools.setSelectedId(item.id);}}><i style={{background:item.color}}/><span><strong>{item.title}</strong><small>{item.geometry.type} · {measureText(item.geometry)}</small></span></button><div><button onClick={()=>onView(item.id)}>View on globe</button><button aria-label={'Remove annotation '+item.title} onClick={()=>void tools.remove(item.id)}>Remove</button></div></article>)}
    {tools.deleted&&<button className="secondary-action" onClick={()=>void tools.undoRemove()}>Undo removal of {tools.deleted.title}</button>}
    <h2>GeoJSON</h2><p>Import/export 2D WGS84 Point, LineString and Polygon features. Imported marks remain unverified research. Titles, notes, colour and sourceUrl are retained; other properties are omitted.</p>
    <label>Choose GeoJSON to preview<input type="file" aria-label="Import GeoJSON annotations" accept=".geojson,.json,application/geo+json,application/json" onChange={e=>void read(e.target.files?.[0])}/></label>
    {fileError&&<p role="status">{fileError}</p>}{preview&&<div className="annotation-import-preview"><p>{preview.count} features ready to import as new annotations.</p><button className="primary-action" disabled={tools.busy} onClick={()=>void tools.importFile(preview.raw).then(ok=>{if(ok)setPreview(null);})}>Import {preview.count} features</button></div>}
    <button className="secondary-action" disabled={!tools.records.length} onClick={tools.exportFile}>Export annotations as GeoJSON</button><small>Workspace limit: 100 annotations and 5,000 coordinates. Saved annotations are included in research backups.</small>
  </div>;
}
