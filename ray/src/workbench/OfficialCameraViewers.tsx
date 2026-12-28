import { ExternalLink } from 'lucide-react';
import type { Location } from '../../shared/model';
const viewers = [
  {
    name:'Mount Abu, India', source:'SkylineWebcams', lat:24.592, lon:72.715, region:'India',
    url:'https://www.skylinewebcams.com/en/webcam/india/rajasthan/mount-abu/tower-of-peace.html',
    note:'Outdoor view of the Tower of Peace. The provider plays video on its own site.',
  },
  {
    name:'Shirdi, India', source:'Shree Saibaba Sansthan Trust', lat:19.766, lon:74.477, region:'India',
    url:'https://sai.org.in/node/504?height=540&iframe=true&width=960',
    note:'Official temple camera during broadcast hours.',
  },
  {
    name:'India government webcasts', source:'National Informatics Centre', lat:28.614, lon:77.209, region:'India',
    url:'https://webcast.gov.in/',
    note:'Scheduled public events and recordings. Check the event label for live status.',
  },

];

export function OfficialCameraViewers({onExplore}:{onExplore:(location:Location)=>void}) {
  return <div className="worldwide-cameras">
    <p>These cameras open on the operator’s site. Check playback and time there. Map locations are approximate.</p>
    {viewers.map(({url,note,name,source,lat,lon})=><article className="directory-camera" key={url}>
      <strong>{name}</strong>
      <small>{source} · {note}</small>
      <div className="official-camera-actions">
        <button onClick={()=>onExplore({name,source,lat,lon})}>Find on globe</button>
        <a href={url} target="_blank" rel="noreferrer">Open official viewer <ExternalLink size={12}/></a>
      </div>
    </article>)}
  </div>;
}
