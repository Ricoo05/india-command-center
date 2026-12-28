import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Location } from '../shared/model.ts';
import type { ResearchBackup } from '../shared/backup.ts';
import {geometryPoints,type Annotation,type AnnotationInput} from '../shared/annotations.ts';
export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ai_usage (id TEXT PRIMARY KEY, day TEXT NOT NULL, reserved REAL NOT NULL, inputTokens INTEGER, outputTokens INTEGER, estimated REAL)');
  db.exec('CREATE TABLE IF NOT EXISTS investigations (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updatedAt TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS briefs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updatedAt TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS annotations (id TEXT PRIMARY KEY, payload TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)');
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, source TEXT NOT NULL, createdAt TEXT NOT NULL); CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL);');
  if(!db.prepare('PRAGMA table_info(bookmarks)').all().some(column=>column.name==='viewpoint'))db.exec('ALTER TABLE bookmarks ADD COLUMN viewpoint TEXT');
  function annotations():Annotation[]{return db.prepare('SELECT * FROM annotations ORDER BY updatedAt DESC').all().map(row=>({...JSON.parse(String(row.payload)),id:String(row.id),createdAt:String(row.createdAt),updatedAt:String(row.updatedAt)}));}
  function annotationBudget(values:AnnotationInput[],replacing?:string){const combined=[...annotations().filter(row=>row.id!==replacing),...values];if(combined.length>100||combined.reduce((total,row)=>total+geometryPoints(row.geometry).length,0)>5000)throw Error('Keep at most 100 annotations and 5,000 coordinates in this workspace.');}
  function writeAnnotation(value:AnnotationInput,id:string=crypto.randomUUID()){
    const previous=db.prepare('SELECT createdAt FROM annotations WHERE id=?').get(id),updatedAt=new Date().toISOString(),createdAt=previous?String(previous.createdAt):updatedAt;
    db.prepare('INSERT OR REPLACE INTO annotations VALUES (?,?,?,?)').run(id,JSON.stringify(value),createdAt,updatedAt);return {...value,id,createdAt,updatedAt};
  }
  return {
    restore:(value:ResearchBackup)=>{db.exec('BEGIN IMMEDIATE');try{const time=new Date().toISOString();annotationBudget(value.annotations);for(const item of value.bookmarks)db.prepare('INSERT INTO bookmarks (id,name,lat,lon,source,createdAt,viewpoint) VALUES (?,?,?,?,?,?,?)').run(crypto.randomUUID(),item.name,item.lat,item.lon,item.source,time,item.viewpoint?JSON.stringify(item.viewpoint):null);for(const item of value.annotations)writeAnnotation({title:item.title,note:item.note,color:item.color,geometry:item.geometry,...(item.sourceUrl?{sourceUrl:item.sourceUrl}:{})});for(const item of value.investigations)db.prepare('INSERT INTO investigations VALUES (?,?,?)').run(crypto.randomUUID(),JSON.stringify(item),time);for(const item of value.briefs)db.prepare('INSERT INTO briefs VALUES (?,?,?)').run(crypto.randomUUID(),JSON.stringify(item),time);db.exec('COMMIT');return {bookmarks:value.bookmarks.length,investigations:value.investigations.length,briefs:value.briefs.length,annotations:value.annotations.length};}catch(error){db.exec('ROLLBACK');throw error;}},
    setting:(key:string):unknown=>{const row=db.prepare('SELECT value FROM settings WHERE key=?').get(key);return row?JSON.parse(String(row.value)):null;},
    setSetting:(key:string,value:unknown)=>db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,JSON.stringify(value)),
    aiSpent:(day:string)=>Number(db.prepare('SELECT COALESCE(SUM(reserved),0) AS total FROM ai_usage WHERE day=?').get(day)?.total||0),
    reserveAi:(day:string,reserved:number)=>{const id=crypto.randomUUID();db.prepare('INSERT INTO ai_usage (id,day,reserved) VALUES (?,?,?)').run(id,day,reserved);return id;},
    finishAi:(id:string,input:number,output:number,estimated:number)=>db.prepare('UPDATE ai_usage SET inputTokens=?,outputTokens=?,estimated=? WHERE id=?').run(input,output,estimated,id),
    list: () => db.prepare('SELECT * FROM bookmarks ORDER BY createdAt DESC').all().map(row=>({...row,id:String(row.id),name:String(row.name),lat:Number(row.lat),lon:Number(row.lon),source:String(row.source),createdAt:String(row.createdAt),viewpoint:row.viewpoint?JSON.parse(String(row.viewpoint)):undefined})),
    save: (value: Location) => { const id = crypto.randomUUID(); db.prepare('INSERT INTO bookmarks (id,name,lat,lon,source,createdAt,viewpoint) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, value.name, value.lat, value.lon, value.source, new Date().toISOString(),value.viewpoint?JSON.stringify(value.viewpoint):null); return { ...value, id }; },
    remove: (id: string) => db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id),
    cached: (key: string): unknown => { const row = db.prepare('SELECT value FROM cache WHERE key = ? AND expires > ?').get(key, Date.now()); return row ? JSON.parse(String(row.value)) : null; },
    cache: (key: string, value: unknown, seconds: number) => db.prepare('INSERT OR REPLACE INTO cache VALUES (?, ?, ?)').run(key, JSON.stringify(value), Date.now() + seconds * 1000),
    close: () => db.close(),
    annotations,
    saveAnnotation:(value:AnnotationInput,id?:string)=>{annotationBudget([value],id);return writeAnnotation(value,id);},
    importAnnotations:(values:AnnotationInput[])=>{annotationBudget(values);db.exec('BEGIN IMMEDIATE');try{const result=values.map(value=>writeAnnotation(value));db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}},
    removeAnnotation:(id:string)=>db.prepare('DELETE FROM annotations WHERE id=?').run(id),
    briefs:()=>db.prepare('SELECT * FROM briefs ORDER BY updatedAt DESC').all().map(row=>({...JSON.parse(String(row.payload)),id:row.id,updatedAt:row.updatedAt})),
    saveBrief:(payload:unknown,id=crypto.randomUUID())=>{const updatedAt=new Date().toISOString();db.prepare('INSERT OR REPLACE INTO briefs VALUES (?,?,?)').run(id,JSON.stringify(payload),updatedAt);return {id,updatedAt};},
    investigations: () => db.prepare('SELECT * FROM investigations ORDER BY updatedAt DESC').all().map(row=>({...JSON.parse(String(row.payload)),id:row.id,updatedAt:row.updatedAt})),
    saveInvestigation: (payload:unknown,id=crypto.randomUUID()) => {const updatedAt=new Date().toISOString();db.prepare('INSERT OR REPLACE INTO investigations VALUES (?,?,?)').run(id,JSON.stringify(payload),updatedAt);return {id,updatedAt};},
  };
}
