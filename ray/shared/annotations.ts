import {z} from 'zod';
export const coordinateSchema=z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)]);
const ring=z.array(coordinateSchema).min(4).max(501).refine(points=>points.length>0&&points[0][0]===points.at(-1)![0]&&points[0][1]===points.at(-1)![1],'Polygon rings must be closed.');
export const geometrySchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('Point'),coordinates:coordinateSchema}),
  z.object({type:z.literal('LineString'),coordinates:z.array(coordinateSchema).min(2).max(500)}),
  z.object({type:z.literal('Polygon'),coordinates:z.array(ring).min(1).max(8)}),
]);
export const annotationColors=['#69d9d1','#e8bf77','#da939a','#a7baf2'] as const;
export const annotationInputSchema=z.object({title:z.string().trim().min(1).max(160),note:z.string().max(4000).default(''),color:z.enum(annotationColors).default('#69d9d1'),geometry:geometrySchema,sourceUrl:z.url().refine(value=>value.startsWith('https://'),'Use an HTTPS source link.').optional()});
export const annotationSchema=annotationInputSchema.extend({id:z.string().uuid().optional(),createdAt:z.string().datetime().optional(),updatedAt:z.string().datetime().optional()});
export type AnnotationInput=z.infer<typeof annotationInputSchema>;
export type Annotation=z.infer<typeof annotationSchema>&{id:string;createdAt:string;updatedAt:string};
export type Coordinate=z.infer<typeof coordinateSchema>;
export type Geometry=z.infer<typeof geometrySchema>;
export type Drawing={kind:Geometry['type'];points:Coordinate[]};
export function geometryPoints(geometry:Geometry):Coordinate[]{return geometry.type==='Point'?[geometry.coordinates]:geometry.type==='LineString'?geometry.coordinates:geometry.coordinates.flat();}
export function parseAnnotationGeoJSON(raw:unknown):AnnotationInput[]{
  const feature=z.object({type:z.literal('Feature'),geometry:geometrySchema,properties:z.record(z.string(),z.unknown()).nullable().default({})});
  const parsed=z.union([feature,z.object({type:z.literal('FeatureCollection'),features:z.array(feature).min(1).max(100)})]).parse(raw);
  const features=parsed.type==='FeatureCollection'?parsed.features:[parsed];
  const records=features.map((item,index)=>{
    const props=item.properties??{};
    const title=typeof props.title==='string'?props.title:typeof props.name==='string'?props.name:'Imported feature '+(index+1);
    const note=typeof props.note==='string'?props.note:typeof props.description==='string'?props.description:'';
    return annotationInputSchema.parse({title,note,color:annotationColors.includes(props.color as typeof annotationColors[number])?props.color:annotationColors[0],geometry:item.geometry,...(typeof props.sourceUrl==='string'?{sourceUrl:props.sourceUrl}:{})});
  });
  if(records.reduce((total,item)=>total+geometryPoints(item.geometry).length,0)>5000)throw Error('GeoJSON import is limited to 5,000 coordinates.');
  return records;
}
export function annotationGeoJSON(records:AnnotationInput[]){return {type:'FeatureCollection',features:records.map(record=>({type:'Feature',geometry:record.geometry,properties:{title:record.title,note:record.note,color:record.color,...(record.sourceUrl?{sourceUrl:record.sourceUrl}:{}),provenance:'User research annotation; not an independently verified observation'}}))};}
