import { useEffect, useState } from 'react';
import type { TrafficFeed } from '../../shared/tracking';
export function useWorldMaritime(enabled:boolean,streamConfigured:boolean){
  const [feed,setFeed]=useState<TrafficFeed|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    if(!enabled)return;
    const abort=new AbortController();
    let busy=false;
    let timer:number|undefined;
    let interval=streamConfigured?15000:60000;
    async function refresh(){
      if(busy||document.hidden||abort.signal.aborted)return;
      window.clearTimeout(timer);
      busy=true;
      setLoading(true);
      try{
        const response=await fetch('/api/maritime/world',{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(16000)])});
        if(!response.ok)throw Error();
        const value:TrafficFeed=await response.json();
        if(abort.signal.aborted)return;
        interval=value.refreshSeconds===15?15000:60000;
        setFeed(value);
        setError('');
      }catch{if(!abort.signal.aborted)setError('Vessel reports could not be refreshed.');}
      finally{
        busy=false;
        if(!abort.signal.aborted){
          setLoading(false);
          if(!document.hidden)timer=window.setTimeout(refresh,interval);
        }
      }
    }
    function visibility(){if(document.hidden)window.clearTimeout(timer);else void refresh();}
    document.addEventListener('visibilitychange',visibility);
    void refresh();
    return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);abort.abort();};
  },[enabled,streamConfigured]);
  return {feed,loading:enabled&&loading,error};
}
