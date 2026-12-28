import { z } from 'zod';
import { locationSchema } from './model';
export const investigationSchema = z.object({title:z.string().trim().min(1).max(200),notes:z.string().max(100000),topic:z.string().max(200).optional(),uncertainty:z.string().max(4000).optional(),location:locationSchema,evidence:z.array(z.object({title:z.string().max(500),url:z.url().refine(value=>new URL(value).protocol==='https:'),observedAt:z.string().nullable(),retrievedAt:z.iso.datetime(),verification:z.enum(['unverified','reviewed','confirmed','corroborated','disputed','outdated']),contradiction:z.boolean().optional(),publisher:z.string().max(150).optional(),publisherTime:z.string().max(240).optional()})).max(200)});
export type Investigation = z.infer<typeof investigationSchema> & {id?:string;updatedAt?:string};
export type EvidenceReference = Investigation['evidence'][number];
