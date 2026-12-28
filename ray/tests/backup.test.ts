import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.ts';
import { backupSchema } from '../shared/backup.ts';
test('validated backup imports are transactional new records and preserve existing research',()=>{const db=openDatabase(':memory:');try{db.save({name:'Existing',lat:1,lon:2,source:'User'});db.restore(backupSchema.parse({format:'omnis-research-backup',version:1,createdAt:new Date().toISOString(),bookmarks:[{id:'original',name:'Imported',lat:3,lon:4,source:'Backup'}],investigations:[]}));assert.equal(db.list().length,2);assert.ok(db.list().some(row=>row.name==='Existing'));assert.ok(db.list().every(row=>row.id!=='original'));assert.equal(backupSchema.safeParse({format:'other',version:1}).success,false);}finally{db.close();}});
