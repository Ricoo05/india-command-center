import { Component, useEffect, useRef, useState } from 'react';
import { X, GripVertical, Maximize, Maximize2, Minimize } from 'lucide-react';
import type { ReactNode } from 'react';

// Without this, one screen that fails to load or draw would leave the whole window blank.
export class Recover extends Component<{what:string;children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <div className="load-failed" role="alert"><h3>{this.props.what} could not open</h3><p>Ray may have been updated or stopped. Saved work stays on this computer. If reloading does not help, close Ray and open it again.</p><button className="primary-action" onClick={()=>window.location.reload()}>Reload Ray</button></div>;
  }
}
export function EmptyState({title,children,action}:{title:string;children:ReactNode;action?:ReactNode}) {
  return <div className="empty-state"><h3>{title}</h3><div className="empty-description">{children}</div>{action&&<div className="empty-actions">{action}</div>}</div>;
}
export function Dialog({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const root=ref.current;root?.querySelector<HTMLElement>('button,input,select,textarea')?.focus();function key(e:KeyboardEvent){if(e.key==='Escape'){e.stopPropagation();onClose();}if(e.key==='Tab'&&root){const controls=[...root.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,textarea,a[href],[tabindex="0"]')];const first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}}root?.addEventListener('keydown',key);return()=>{root?.removeEventListener('keydown',key);previous?.focus();};},[onClose]);
  return <div className="modal-shade" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div ref={ref} className="work-dialog" role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button aria-label="Close dialog" onClick={onClose}><X size={19}/></button></header>{children}</div></div>;
}
export function ResizeHandle({side,value,onChange}:{side:'left'|'right';value:number;onChange:(value:number)=>void}) {
  const start=useRef({x:0,width:value});
  return <div className="resize-handle" role="separator" aria-label={`Resize ${side==='left'?'source browser':'inspector'}`} aria-orientation="vertical" aria-valuemin={280} aria-valuemax={520} aria-valuenow={value} tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();onChange(Math.max(280,Math.min(520,value+(e.key==='ArrowRight'?16:-16)*(side==='left'?1:-1))));}}} onPointerDown={e=>{start.current={x:e.clientX,width:value};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))onChange(Math.max(280,Math.min(520,start.current.width+(e.clientX-start.current.x)*(side==='left'?1:-1))));}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}><GripVertical size={12}/></div>;
}
// The whole app, with its top bar. FullscreenButton below shows one workspace only.
export function AppFullscreenButton(){
  const [on,setOn]=useState(false);
  useEffect(()=>{const sync=()=>setOn(!!document.fullscreenElement);document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync);},[]);
  return <button type="button" className="hud-fullscreen-btn" title={on?'Leave full screen (Esc)':'Full screen'} aria-label="Full screen" aria-pressed={on} onClick={()=>{void (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>{});}}>{on?<Minimize size={15}/>:<Maximize size={15}/>}</button>;
}
export function FullscreenButton({target,label='Fullscreen workspace'}:{target:React.RefObject<HTMLElement|null>;label?:string}){return <button title={label} aria-label={label} onClick={()=>{void (document.fullscreenElement?document.exitFullscreen():target.current?.requestFullscreen())?.catch(()=>{});}}><Maximize2 size={16}/></button>;}
