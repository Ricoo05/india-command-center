import { z } from 'zod';
import { locationSchema } from './model.ts';
import { investigationSchema } from './investigation.ts';
import { briefSchema } from './brief.ts';
import { annotationSchema } from './annotations.ts';
export const backupSchema=z.object({format:z.literal('omnis-research-backup'),version:z.literal(1),createdAt:z.string().datetime(),bookmarks:z.array(locationSchema).max(500),investigations:z.array(investigationSchema).max(100),briefs:z.array(briefSchema).max(100).default([]),annotations:z.array(annotationSchema).max(100).default([])});
export type ResearchBackup=z.infer<typeof backupSchema>;
