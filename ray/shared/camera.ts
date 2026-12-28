export type PublicCamera={id:string;name:string;lat:number;lon:number;imageUrl:string;metadataUpdatedAt:string|null;provider?:string;providerUrl?:string;licenseUrl?:string;imageUpdatedAt?:string|null;videoUrl?:string;videoKind?:'hls'|'mjpeg'};
export type CameraSourceStatus={id:string;name:string;status:'OK'|'OFFLINE';count:number;retrievedAt:string|null;error?:string};
export type CameraResult={status:'OK'|'OFFLINE'|'NO_COVERAGE';cameras:PublicCamera[];retrievedAt?:string;error?:string;sources?:CameraSourceStatus[];total?:number};
