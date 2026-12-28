import { useEffect, useRef, useState } from 'react';
import type { PublicCamera } from '../../shared/camera';

export function MjpegCamera({camera}:{camera:PublicCamera}) {
  const image = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<'connecting'|'connected'|'unavailable'>('connecting');
  const [dimensions, setDimensions] = useState('');

  useEffect(() => {
    const node = image.current;
    const timeout = setTimeout(() => setState(current => current === 'connecting' ? 'unavailable' : current), 12000);
    return () => {
      clearTimeout(timeout);
      node?.removeAttribute('src');
    };
  }, []);

  return <>
    <div className="live-video-surface mjpeg-surface">
      {state !== 'unavailable' && <img
        ref={image}
        src={camera.videoUrl}
        alt={camera.name + ' camera stream'}
        onLoad={event => {
          const {naturalWidth, naturalHeight} = event.currentTarget;
          if (naturalWidth) {
            setDimensions(`${naturalWidth} × ${naturalHeight}`);
            setState('connected');
          }
        }}
        onError={() => setState('unavailable')}
      />}
      {state !== 'connected' && <div className="live-video-message" role="status">
        {state === 'connecting' ? 'Connecting to the camera…' : 'The camera did not respond. Reconnect to try again.'}
      </div>}
    </div>
    <figcaption>
      <div><strong>{camera.name}</strong><small>{camera.provider} · {dimensions || 'Resolution unknown'}<br/>Continuous JPEG frames · capture time unknown</small></div>
      <span>{state === 'connected' ? 'STREAM CONNECTED' : state.toUpperCase()}<br/>
        <a href={camera.videoUrl} target="_blank" rel="noreferrer">Original stream ↗</a>
      </span>
    </figcaption>
  </>;
}
