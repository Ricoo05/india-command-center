# Third-party notices

No application source or media was copied from the reference applications. Retain installed package licenses when distributing builds.

- twitter-text 3.1.0 — Apache-2.0. Used for weighted X post character counts, URL handling and Unicode normalization. Source: https://github.com/twitter/twitter-text . Its installed dependency licenses must also be retained; the core-js postinstall script is disabled.

- CesiumJS — Apache-2.0. Its bundled assets retain their upstream notices; Natural Earth II is historical cartographic reference data.
- React, React DOM, Vite, Express, TypeScript and associated tooling — see their installed licenses.
- Lucide icons — ISC; retain package license.
- Nominatim results — © OpenStreetMap contributors, ODbL. Service policy and database license both apply.
- USGS observations — original attribution and provider record URLs retained.
- The active workbench uses system fonts; it makes no Google Fonts request.
- Esri World Imagery — retain the imagery service's source credits. Mosaic dates vary; no offline tile export is provided. Terms: https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9
- Natural Earth English country labels — public domain: https://www.naturalearthdata.com/about/terms-of-use/
- NASA GIBS / Terra MODIS — attribution shown with the daily visualization date and source metadata. Service documentation: https://nasa-gibs.github.io/gibs-api-docs/
- Caltrans CWWP2, districts 1–12 — attribution, directory retrieval time and original image links retained. Dataset: https://publish.data.ca.gov/dataset/closed-circuit-television ; conditions: https://dot.ca.gov/conditions-of-use
- Singapore Traffic Images, LTA / data.gov.sg — source attribution, access date and provider image timestamp retained; Singapore Open Data Licence v1.0: https://data.gov.sg/open-data-licence
- Taiwan Highway Bureau — public directory and direct camera media, attributed in the inspector. Open data terms require source attribution and at least 60 seconds between directory retrievals: https://thbapp.thb.gov.tw/opendata/
- GeoNet Aotearoa New Zealand Volcano Webcam Image Data — Earth Sciences New Zealand / GeoNet, https://doi.org/10.21420/vq6s-w222 . See https://www.geonet.org.nz/policy for the data policy and citation terms.
- NASA GIBS weather imagery — infrared visualizations from GOES East, GOES West and Himawari, provided by NASA SPoRT and credited on the map. Service documentation: https://nasa-gibs.github.io/gibs-api-docs/access-basics/
- Saxes 6.0.0 and xmlchars 2.2.0 — MIT. Used on the server for the Taiwan camera catalog.
- fflate 0.8.3 — MIT. Used on the server to read bounded GDELT event archives.
- GDELT 2.0 Event Database — news-derived event codes, index times and approximate geographic matches. Original publisher links are retained. https://gdeltproject.org/data.html
- ReCAAP ISC incident records via IntelMap's public developer API — original ReCAAP portal and incident reference retained. https://intelmap.watch/developers/ and https://portal.recaap.org/OpenMap
- NASA EONET — catalog and original-source links retained; locations/times are approximate. API: https://eonet.gsfc.nasa.gov/docs/v3 ; disclaimer: https://eonet.gsfc.nasa.gov/what-is-eonet

The user supplied a React prototype. Its visual direction was adapted; its sample feeds and polygon globe were not incorporated. Public reference applications were studied visually, without copying their source or branding.

World Monitor is AGPL and was reviewed only as an architectural reference. The source license of OMNIS has not been selected for public distribution; keep the repository private until the owner chooses a license and approves publication.

- hls.js and the OpenAI JavaScript SDK — Apache-2.0; retain installed licenses. HLS media remains supplied by the original Caltrans source and is not archived by OMNIS.
- adsb.lol — ODbL 1.0; attribution and source API response links retained: https://www.adsb.lol/docs/privacy-license
- Virtual Radar Server standing routes — CC0 1.0. Callsign matches are served via the adsb.lol standing-data mirror. https://github.com/vradarserver/standing-data
- Milky Way photograph — ESO/S. Brunier, CC BY 4.0. Cropped, rotated and dimmed in the map view. https://www.eso.org/public/images/eso0932a/
- Fintraffic Digitraffic — CC BY 4.0; attribution and original response links retained: https://www.digitraffic.fi/en/terms-of-service/
- Fintraffic road measurements — CC BY 4.0. Station locations and public five-minute averages are displayed with source attribution, original measurement times and links to station data. https://www.digitraffic.fi/en/road-traffic/lam/
- Norwegian Coastal Administration (Kystverket) — regional public AIS under NLOD 2.0. The overview uses the latest point of each provider line, retains the position timestamp and links to the source. https://www.kystverket.no/en/sea-transport-and-ports/ais/access-to-ais-data/
- Mapzen Terrain Tiles — source attribution and links appear when enabled. Tiles were accessed on 2026-11-09 from https://registry.opendata.aws/terrain-tiles/ . The source-specific credit list is https://github.com/tilezen/joerd/blob/master/docs/attribution.md .
- OpenFreeMap / OpenMapTiles / OpenStreetMap contributors — ODbL data and CC BY schema attribution appear with the building layer. Building heights may be derived from levels or other approximate tags. https://openfreemap.org/quick_start/ and https://openmaptiles.org/docs/schema/
- @mapbox/vector-tile 3.0.0 and pbf 5.1.2 — BSD-3-Clause. Used for on-demand building tile decoding.
- Airline codes and names — CC0 Virtual Radar Server standing data snapshot dated 2026-09-28. The asset records its exact upstream revision. https://github.com/vradarserver/standing-data
- Google Maps traffic — the app constructs an official Maps URL for the current view. This opens the Google-hosted traffic map. https://developers.google.com/maps/documentation/urls/get-started
- Publisher feeds — Federal Reserve, European Central Bank, Bank of England, UK OFSI, WHO Disease Outbreak News, UN News and BBC World/Business. The feed retains the original publisher, timestamps and article URLs. Publisher reports remain pending independent review. Source access and summaries are used for this private research reader. Public redistribution requires the owner's review of each publisher's terms.
- Windy Webcams — optional, credential-dependent. Required linked images and Windy courtesy are included. No key-backed retrieval was validated. Terms: https://api.windy.com/webcams/terms
- Google Maps Tile API — optional photographic 3D visualization, credential/billing dependent. Google Maps and upstream copyright credits are displayed; no imagery export, offline archive or analysis pipeline is provided. Proxy preserves provider cache directives and redacts keys from returned tile URLs. Policies: https://developers.google.com/maps/documentation/tile/policies
- TomTom Orbis Traffic Flow Raster Tiles v2 — optional live traffic colours, credential dependent. Attribution appears on the globe; provider cache directives and local request limits apply. https://docs.tomtom.com/traffic-api/documentation/tomtom-orbis-maps/v2/traffic-flow/raster-flow-tiles
- AISStream — optional server-side commercial vessel stream. Provider message timestamps, uncertain destinations and receiver gaps are retained. No universal coverage or SLA is claimed. https://aisstream.io/documentation
- ws 8.22.2 and @types/ws 8.18.2 — MIT. Used for server-only AIS WebSocket transport and compression negotiation.
- Reserve Bank of India, SEBI and BBC Glasgow & West — official feed links, publisher names and available publication dates are retained. BBC's feeds count as one publisher for evidence review.
- Global Disaster Alert and Coordination System, GDACS — EU/UN cooperation framework. The app uses the official seven-day RSS feed for orange and red alerts with the original report links and publisher timestamps. https://www.gdacs.org/feed_reference.aspx
- GeographicLib Geodesic 2.2.0 — MIT. Used for WGS84 distance, perimeter and area measurements. https://geographiclib.sourceforge.io/html/js/
- Earth relief tiles and app icon — rendered in Blender from Mapzen Terrain Tiles elevation. The shading is exaggerated and the globe's shape is not. Source credits: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- GDELT 1.0 daily event exports — used on request to count India news links by state for rising-report warnings. https://www.gdeltproject.org/data.html
