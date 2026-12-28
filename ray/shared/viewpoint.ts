import {z} from 'zod';
const vector=z.tuple([z.number().finite().min(-1.001).max(1.001),z.number().finite().min(-1.001).max(1.001),z.number().finite().min(-1.001).max(1.001)]);
export const cameraPoseSchema=z.object({
  lon:z.number().finite().min(-180).max(180),lat:z.number().finite().min(-90).max(90),height:z.number().finite().min(-1000).max(100000000),
  direction:vector,up:vector,
}).refine(value=>Math.abs(Math.hypot(...value.direction)-1)<.001&&Math.abs(Math.hypot(...value.up)-1)<.001&&Math.abs(value.direction.reduce((sum,x,i)=>sum+x*value.up[i],0))<.001,'Camera directions must be orthonormal.');
export const freeMapModeSchema=z.enum(['Satellite','Roads','Map','Night']);
export const viewpointSchema=z.object({camera:cameraPoseSchema,mode:freeMapModeSchema,terrain:z.boolean(),buildings:z.boolean()});
export type CameraPose=z.infer<typeof cameraPoseSchema>;
export type Viewpoint=z.infer<typeof viewpointSchema>;
