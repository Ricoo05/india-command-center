import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export function CommandPalette({items,onSelect,onSearch,onReset}:{items:{name:string;key:string;icon:LucideIcon}[];onSelect:(key:string)=>void;onSearch:()=>void;onReset:()=>void}) {
  const [query,setQuery]=useState('');
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{input.current?.focus();},[]);
  const matches=items.filter(item=>item.name.toLowerCase().includes(query.toLowerCase()));
  return <div className="command-palette"><label className="palette-search"><Search size={18}/><input ref={input} value={query} onChange={e=>setQuery(e.target.value)} aria-label="Search commands" placeholder="Find a tool or workspace…"/></label>{matches.map(({name,key,icon:Icon})=><button key={key} onClick={()=>onSelect(key)}><Icon size={18}/>{name}</button>)}{!matches.length&&<p className="palette-empty">No matching tools. Try cameras, imagery or events.</p>}<div className="palette-utilities"><button onClick={onSearch}><Search size={18}/>Search location<kbd>/</kbd></button><button onClick={onReset}>Reset workspace layout</button></div></div>;
}
