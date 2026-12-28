import {useCallback,useEffect,useState} from 'react';
import {annotationInputSchema,annotationGeoJSON,parseAnnotationGeoJSON,type Annotation,type AnnotationInput,type Coordinate,type Drawing} from '../../shared/annotations';
export function useAnnotations(){
  const [records,setRecords]=useState<Annotation[]>([]),[drawing,setDrawing]=useState<Drawing|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [visible,setVisible]=useState(()=>localStorage.getItem('omnis.annotations.visible')!=='false');
  const [selectedId,setSelectedId]=useState<string|null>(null),[deleted,setDeleted]=useState<Annotation|null>(null);
  const load=useCallback(async()=>{try{const response=await fetch('/api/annotations');if(!response.ok)throw Error();setRecords(await response.json());setError('');}catch{setError('Saved annotations could not be loaded.');}},[]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{localStorage.setItem('omnis.annotations.visible',String(visible));},[visible]);
  async function save(input:AnnotationInput,id?:string){
    setBusy(true);setError('');
    try{const value=annotationInputSchema.parse(input);const response=await fetch('/api/annotations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...value,...(id?{id}:{})})});const result=await response.json();if(!response.ok)throw Error(result.error||'Save failed.');setRecords(old=>[result,...old.filter(row=>row.id!==result.id)]);setSelectedId(result.id);setDrawing(null);return true;}
    catch(error){setError(error instanceof Error?error.message:'Annotation could not be saved.');return false;}
    finally{setBusy(false);}
  }
  const addPoint=useCallback((point:Coordinate)=>setDrawing(old=>old&&old.points.length<500?{...old,points:old.kind==='Point'?[point]:[...old.points,point]}:old),[]);
  async function remove(id:string){setError('');const row=records.find(item=>item.id===id);try{const response=await fetch('/api/annotations/'+id,{method:'DELETE'});if(!response.ok)throw Error();setRecords(old=>old.filter(item=>item.id!==id));setSelectedId(null);setDeleted(row??null);}catch{setError('The annotation could not be removed.');}}
  async function undoRemove(){if(deleted&&await save(deleted))setDeleted(null);}
  async function importFile(raw:unknown){setBusy(true);setError('');try{parseAnnotationGeoJSON(raw);const response=await fetch('/api/annotations/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(raw)});if(!response.ok){const body=await response.json();throw Error(body.error||'Import failed.');}await load();return true;}catch(error){setError(error instanceof Error?error.message:'Import failed.');return false;}finally{setBusy(false);}}
  function exportFile(){const url=URL.createObjectURL(new Blob([JSON.stringify(annotationGeoJSON(records),null,2)],{type:'application/geo+json'}));const link=document.createElement('a');link.href=url;link.download='omnis-research-annotations.geojson';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  return {records,drawing,setDrawing,addPoint,error,busy,visible,setVisible,selectedId,setSelectedId,save,remove,deleted,undoRemove,importFile,exportFile};
}
