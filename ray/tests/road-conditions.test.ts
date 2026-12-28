import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicRoadConditions } from '../server/public-road-conditions.ts';
import { roadFlow, roadStationEndpoint } from '../shared/road-conditions.ts';

const catalog=(id:number,collectionStatus='GATHERING')=>({
  geometry:{type:'Point',coordinates:[25.6,62.5,0]},
  properties:{id,collectionStatus,name:'Main_road_'+id},
});
const sample=(id:number,value:number,stationId:number,time:number)=>({id,value,stationId,measuredTime:new Date(time).toISOString()});

test('station data joins current directional measurements to collecting locations',async()=>{
  const now=Date.now(),calls:string[]=[];
  const conditions=createPublicRoadConditions(async input=>{
    const url=String(input);
    calls.push(url);
    return Response.json(url===roadStationEndpoint
      ?{type:'FeatureCollection',features:[catalog(10),catalog(11,'REMOVED_TEMPORARILY'),catalog(12)]}
      :{dataUpdatedTime:new Date(now).toISOString(),stations:[
        {id:10,sensorValues:[sample(5122,41,10,now-10000),sample(5158,54,10,now-10000),sample(5116,600,10,now-10000),
          sample(5125,81,10,now-10000),sample(5161,101,10,now-180000),sample(5119,402,12,now-10000)]},
        {id:11,sensorValues:[sample(5122,80,11,now)]},
        {id:12,sensorValues:[sample(5122,72,12,now-700000),sample(5125,84,12,now+120000)]},
      ]});
  });
  const [first,second]=await Promise.all([conditions(),conditions()]);
  assert.equal(first,second);
  assert.equal(first.status,'OK');
  assert.deepEqual(first.stations.map(station=>station.id),[10]);
  assert.deepEqual(first.stations[0].readings.map(reading=>[reading.direction,reading.speedKmh,reading.freeFlowPercent,reading.vehiclesPerHour]),[[1,41,54,600],[2,81,null,null]]);
  assert.equal(roadFlow(first.stations[0].readings),'slow');
  await conditions();
  assert.deepEqual(calls,[roadStationEndpoint,roadStationEndpoint+'/data']);
});

test('road feed marks a failed refresh stale and expires its last measurements',async context=>{
  let now=Date.now();
  const observedAt=now;
  context.mock.method(Date,'now',()=>now);
  let failed=false;
  const conditions=createPublicRoadConditions(async input=>{
    if(String(input)===roadStationEndpoint)return Response.json({type:'FeatureCollection',features:[catalog(10)]});
    if(failed)return new Response(null,{status:503});
    return Response.json({dataUpdatedTime:new Date(now).toISOString(),stations:[{id:10,sensorValues:[sample(5122,49,10,observedAt)]}]});
  });
  assert.equal((await conditions()).stations.length,1);
  failed=true;
  now+=61000;
  const stale=await conditions();
  assert.equal(stale.status,'STALE');
  assert.equal(stale.stations[0].readings[0].observedAt,new Date(observedAt).toISOString());
  now+=600000;
  assert.equal((await conditions()).stations.length,0);
});
