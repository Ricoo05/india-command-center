import { useEffect, useState } from 'react';
import { isWeatherSatellite, weatherSatellites, type WeatherSatellite, type WeatherScene, type WeatherSceneResult } from '../../shared/weather-imagery';

export function useWeatherLayer() {
  const [satellite, setSatellite] = useState<WeatherSatellite|''>('');
  const [scene, setScene] = useState<WeatherScene>();
  const [opacity, setOpacity] = useState(.65);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!satellite) return;
    let active: AbortController | undefined;
    async function load() {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      setLoading(true);
      setError('');
      try {
        const response = await fetch('/api/imagery/weather?satellite=' + satellite, {
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),
        });
        const result: WeatherSceneResult = await response.json();
        if ('error' in result) throw Error(result.error);
        if (!controller.signal.aborted) setScene(result.scene);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Weather imagery source unavailable');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const timer = setInterval(() => {if (!document.hidden) void load();}, 5 * 60_000);
    return () => {clearInterval(timer); active?.abort();};
  }, [satellite, refresh]);

  return {satellite, setSatellite, scene:scene?.satellite===satellite?scene:undefined, opacity, setOpacity, error, loading,
    refresh:()=>setRefresh(old=>old+1)};
}

export function WeatherLayerControls({layer}:{layer:ReturnType<typeof useWeatherLayer>}) {
  const {satellite,scene,loading,error}=layer;
  return <div className="weather-layer-controls">
    <label>Weather satellite
      <select value={satellite} onChange={event=>{
        const value=event.target.value;
        layer.setSatellite(isWeatherSatellite(value)?value:'');
      }}>
        <option value="">Off</option>
        {Object.entries(weatherSatellites).map(([id, source])=><option key={id} value={id}>{source.name}</option>)}
      </select>
    </label>
    {satellite&&<>
      <p>{weatherSatellites[satellite].coverage} · infrared</p>
      {scene&&<p>Scene time <time dateTime={scene.observedAt}>{scene.observedAt.replace('T',' ').replace('Z',' UTC')}</time></p>}
      {loading&&<p role="status">Checking for a newer scene…</p>}
      {error&&!loading&&<p role="status">{error}</p>}
      {scene&&<label>Weather opacity <input type="range" min={0} max={100} value={Math.round(layer.opacity*100)}
        onChange={event=>layer.setOpacity(Number(event.target.value)/100)}/></label>}
      <div className="weather-layer-actions">
        <button disabled={loading} onClick={layer.refresh}>Check for new scene</button>
        <a href="https://worldview.earthdata.nasa.gov/" target="_blank" rel="noreferrer">NASA Worldview ↗</a>
      </div>
    </>}
    <p><a href="https://mausam.imd.gov.in/responsive/satellite_rapidscan.php" target="_blank" rel="noreferrer">India satellite images · IMD ↗</a></p>
  </div>;
}
