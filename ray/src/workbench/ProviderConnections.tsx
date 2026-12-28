import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import type { Connections, ProviderConnection, ProviderId } from '../../shared/connections';

export function useConnections(){
  const [data,setData]=useState<Connections|null>(null);
  const [error,setError]=useState('');
  const refresh=useCallback(async()=>{
    try{const response=await fetch('/api/connections',{signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error();setData(await response.json());setError('');}
    catch{setError('Provider connections could not be checked.');}
  },[]);
  useEffect(()=>{void refresh();},[refresh]);
  return {data,error,refresh,configured:(id:ProviderId)=>data?.providers.some(provider=>provider.id===id&&provider.configured)??false};
}
function ConnectionCard({provider,onSaved}:{provider:ProviderConnection;onSaved:()=>Promise<void>}){
  const [key,setKey]=useState(''),[message,setMessage]=useState(''),[saving,setSaving]=useState(false);
  async function save(e:React.FormEvent){
    e.preventDefault();setSaving(true);setMessage('');
    try{const response=await fetch('/api/connections/'+provider.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})});
      if(!response.ok){const value=await response.json();throw Error(value.error||'The key could not be saved.');}
      setKey('');await onSaved();setMessage('Key saved on this computer. Select the layer to connect.');
    }catch(error){setMessage(error instanceof Error?error.message:'The key could not be saved.');}
    finally{setSaving(false);}
  }
  return <article className="connection-card">
    <header><KeyRound size={16}/><h3>{provider.name}</h3><span>{provider.configured?'Key configured':'Key required'}</span></header>
    <p>{provider.description}</p><p>{provider.billing}</p>
    {provider.id==='google'&&<p>OMNIS permits three new 3D sessions per UTC day. Google prices and account balance are not available here. This local guard does not replace Google quotas or billing controls.</p>}
    <a href={provider.setupUrl} target="_blank" rel="noreferrer">Open official provider setup <ExternalLink size={12}/></a>
    <form onSubmit={e=>void save(e)}>
      <label>{provider.configured?'Replace provider key':'Provider key'}<input type="password" aria-label={provider.name+' API key'} value={key} onChange={e=>setKey(e.target.value)} autoComplete="off" spellCheck={false} maxLength={256}/></label>
      <button className="secondary-action" disabled={saving||key.trim().length<16}>{saving?'Saving…':'Save key locally'}</button>
    </form>
    {message&&<p role="status">{message}</p>}
  </article>;
}
export function ProviderConnections({connections}:{connections:ReturnType<typeof useConnections>}){
  return <div className="provider-connections"><p>Connect your own provider accounts. Keys stay on this computer and are used by the local server. Saving a key does not activate a map layer.</p>
    <p>Satellite and aerial maps are captured imagery. Live road traffic and reported ship positions are separate layers, with their own coverage and delays.</p>
    {connections.error&&<p role="status">{connections.error}</p>}
    {!connections.data?<p>Checking connections…</p>:connections.data.providers.map(provider=><ConnectionCard key={provider.id} provider={provider} onSaved={connections.refresh}/>)}
  </div>;
}
