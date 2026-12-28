export const weatherSatellites = {
  east: { name: 'GOES East', coverage: 'Americas and Atlantic', layer: 'GOES-East_ABI_Band13_Clean_Infrared' },
  west: { name: 'GOES West', coverage: 'Eastern Pacific and western North America', layer: 'GOES-West_ABI_Band13_Clean_Infrared' },
  himawari: { name: 'Himawari', coverage: 'East Asia, Australia and western Pacific', layer: 'Himawari_AHI_Band13_Clean_Infrared' },
} as const;

export type WeatherSatellite = keyof typeof weatherSatellites;
export type WeatherScene = {satellite: WeatherSatellite; observedAt: string; retrievedAt: string};
export type WeatherSceneResult = {scene: WeatherScene} | {error: string};

export function isWeatherSatellite(value: unknown): value is WeatherSatellite {
  return typeof value === 'string' && Object.hasOwn(weatherSatellites, value);
}
