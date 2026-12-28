export type ProviderId='google'|'tomtom'|'aisstream';
export type ProviderConnection={id:ProviderId;name:string;configured:boolean;description:string;setupUrl:string;billing:string};
export type Connections={providers:ProviderConnection[]};
