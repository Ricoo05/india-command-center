import {test} from 'node:test';
import assert from 'node:assert/strict';
import {investigationSchema} from '../shared/investigation.ts';
import {openDatabase} from '../server/database.ts';
test('investigations preserve legacy review states and new uncertainty, contradiction and verification fields',()=>{
 const base={title:'Explicit test research',notes:'Notes',location:{name:'Test',lat:0,lon:0,source:'Fixture'},evidence:[{title:'Original',url:'https://example.com/',observedAt:null,retrievedAt:new Date().toISOString(),verification:'reviewed'}]};
 assert.ok(investigationSchema.safeParse(base).success);
 const record=investigationSchema.parse({...base,topic:'Environment',uncertainty:'Location approximate',evidence:[{...base.evidence[0],verification:'corroborated',contradiction:true}]});const db=openDatabase(':memory:');try{db.saveInvestigation(record);const restored=db.investigations()[0];assert.equal(restored.uncertainty,'Location approximate');assert.equal(restored.evidence[0].contradiction,true);assert.equal(restored.evidence[0].verification,'corroborated');}finally{db.close();}
});
