import { useMemo, useRef, useState } from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';

type Vertex = [number, number, number];
type Face = { vertices: Vertex[]; color: string };

function tube(faces: Face[], rings: [number, number][], x = 0, y = 0, body = true) {
  const sides = 12;
  const colors = body ? ['#e6edf6','#a0b9cf','#617c96','#bcd0df'] : ['#a9c8d9','#7293ab','#364b62','#8eafc4'];
  const vertices = rings.map(([z, radius]) => Array.from({length:sides}, (_, i):Vertex => {
    const angle = 2 * Math.PI * i / sides;
    return [x + radius * Math.sin(angle), y + radius * Math.cos(angle), z];
  }));
  for (let row=0; row<vertices.length-1; row++) {
    for (let i=0; i<sides; i++) {
      const next=(i+1)%sides;
      faces.push({vertices:[vertices[row][i],vertices[row][next],vertices[row+1][next],vertices[row+1][i]],color:colors[Math.floor(i/3)]});
    }
  }
}

function jet(type: string) {
  const faces: Face[] = [];
  const fourEngines = /^(A34|A38|B74)/.test(type);
  const width = fourEngines ? 1.32 : 1;
  tube(faces, [[-2.75,.025],[-2.55,.22],[-2.18,.34],[-1.66,.37],[1.6,.35],[2.2,.22],[2.65,.045]]);
  for (const side of [-1,1]) {
    const x = side * width;
    faces.push(
      {vertices:[[x*.23,-.08,-.55],[x*2.52,.11,.78],[x*2.45,.13,1.04],[x*.3,-.1,.64]],color:'#9db7ce'},
      {vertices:[[x*2.52,.11,.78],[x*2.5,.33,.72],[x*2.45,.31,1],[x*2.45,.13,1.04]],color:'#6bcfd8'},
      {vertices:[[x*.14,.08,1.75],[x*1.08,.2,2.27],[x*.93,.19,2.43],[x*.15,.07,2.33]],color:'#b6cadc'},
      {vertices:[[0,.16,1.35],[side*.043,1.16,2.17],[side*.037,1.05,2.45],[0,.16,2.46]],color:side===1?'#66bdcb':'#388296'},
      {vertices:[[side*.15,.25,-2.46],[side*.22,.265,-2.28],[side*.28,.2,-2.26],[side*.2,.15,-2.47]],color:'#28435b'},
    );
    for (const span of (fourEngines?[.94,1.56]:[.9])) {
      tube(faces,[[-.57,.03],[-.57,.19],[-.44,.21],[.24,.16],[.29,.045]],x*span,-.22,false);
    }
  }
  return faces;
}

export function AircraftPreview({type}:{type:string}) {
  const model=useMemo(()=>jet(type),[type]);
  const [angle,setAngle]=useState({yaw:-.76,pitch:.64});
  const pointer=useRef<{x:number;y:number}|null>(null);
  function project([x,y,z]:Vertex):Vertex {
    const {yaw,pitch}=angle;
    const horizontal=x*Math.cos(yaw)+z*Math.sin(yaw);
    const depth=z*Math.cos(yaw)-x*Math.sin(yaw);
    const vertical=y*Math.cos(pitch)-depth*Math.sin(pitch);
    const distance=y*Math.sin(pitch)+depth*Math.cos(pitch);
    const scale=35*11/(11-distance);
    return [156+horizontal*scale,85-vertical*scale,distance];
  }
  const faces=model.map((face,index)=>{
    const points=face.vertices.map(project);
    return {key:index,points:points.map(([x,y])=>`${x.toFixed(2)},${y.toFixed(2)}`).join(' '),color:face.color,depth:points.reduce((sum,point)=>sum+point[2],0)/points.length};
  }).sort((a,b)=>a.depth-b.depth);
  return <figure className="aircraft-preview">
    <figcaption><strong>3D aircraft preview</strong><small>Example jet shape · reported type {type}</small></figcaption>
    <svg viewBox="0 0 312 170" role="img" aria-label="Rotatable generic airliner schematic"
      onPointerDown={e=>{if(e.button!==0)return;pointer.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{if(!pointer.current)return;const dx=e.clientX-pointer.current.x,dy=e.clientY-pointer.current.y;pointer.current={x:e.clientX,y:e.clientY};setAngle(old=>({yaw:old.yaw+dx*.013,pitch:Math.min(1.35,Math.max(-1.35,old.pitch+dy*.013))}));}}
      onLostPointerCapture={()=>{pointer.current=null;}}>
      <ellipse cx="156" cy="111" rx="99" ry="36" fill="none" stroke="#253b47" strokeDasharray="3 4"/>
      <ellipse cx="156" cy="111" rx="68" ry="24" fill="none" stroke="#20323c"/>
      {faces.map(face=><polygon key={face.key} points={face.points} fill={face.color} stroke={face.color} strokeWidth=".7"/>)}
    </svg>
    <div className="aircraft-preview-controls">
      <button aria-label="Rotate aircraft left" onClick={()=>setAngle(old=>({...old,yaw:old.yaw-.28}))}><RotateCcw size={15}/></button>
      <span>Drag to rotate</span>
      <button aria-label="Rotate aircraft right" onClick={()=>setAngle(old=>({...old,yaw:old.yaw+.28}))}><RotateCw size={15}/></button>
    </div>
  </figure>;
}
