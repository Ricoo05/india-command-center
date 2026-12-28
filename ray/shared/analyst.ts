import { z } from 'zod';
export const aiSettingsSchema=z.object({enabled:z.boolean(),model:z.enum(['gpt-4.1-mini','gpt-5-mini']),dailyLimitUsd:z.number().min(.02).max(10),requestLimitUsd:z.number().min(.01).max(.25)});
export type AiSettings=z.infer<typeof aiSettingsSchema>;
export type AiStatus=AiSettings&{keyConfigured:boolean;reservedTodayUsd:number;busy:boolean;pricingChecked:string};
export const analystInput=z.object({question:z.string().trim().min(5).max(1500),sourceIds:z.array(z.string().max(200)).min(1).max(20),notes:z.string().max(4000).default('')});
export const analysisSchema=z.object({summary:z.string(),claims:z.array(z.object({text:z.string(),classification:z.enum(['Reported fact','Analysis','Hypothesis','Unknown']),sourceIds:z.array(z.string())})),limitations:z.array(z.string()),nextSteps:z.array(z.string())});
export type Analysis=z.infer<typeof analysisSchema>;
export type EvidenceSource={id:string;title:string;url:string;observedAt:string;retrievedAt:string|null;verification:string;lat?:number;lon?:number;category?:string;magnitude?:number|null;summary?:string;publisher?:string;publisherTime?:string};
export type AnalystReport=Analysis&{sources:EvidenceSource[];model:string;createdAt:string;inputTokens:number;outputTokens:number;estimatedCostUsd:number;reservedCostUsd:number};
