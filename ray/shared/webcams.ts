export type DirectoryCamera={id:string;title:string;lat:number;lon:number;imageUrl:string;detailUrl:string;livePlayerUrl:string|null;updatedAt:string|null};
export type WebcamDirectory={status:'OK'|'OFFLINE'|'NOT_CONFIGURED';records:DirectoryCamera[];retrievedAt:string|null;error?:string};
