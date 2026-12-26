import {expect,test} from "bun:test";
import {Quaternion,Vector3} from "three";
import {FlightRecord} from "../src/flight-record";
import {weatherAt} from "../src/weather";
import {Terrain} from "../src/terrain";
import {EARTH} from "../src/earth";
import {bodyToInertial} from "../src/geo";

test("weather repeats, calms above the atmosphere and stays finite at the poles",()=>{
  const sample=()=>weatherAt("storm",[6371,0,0],17,30,30);
  expect(sample()).toEqual(sample());
  expect(sample().rain).toBeGreaterThan(0);
  expect(weatherAt("rain",[6371,0,0],17,4000,4000).rain).toBe(0);
  expect(weatherAt("calm",[6371,0,0],17,30,30).wind).toEqual([0,0,0]);
  expect(weatherAt("storm",[6401,0,0],17,30000,30000).speed).toBe(0);
  for(const y of [-6371,6371]){
    const w=weatherAt("breeze",[0,y,0],50,0,0);
    expect(w.wind.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...w.wind)*1000).toBeCloseTo(w.speed);
  }
});
test("a saved pass interpolates in the local Earth frame even a quarter turn later",()=>{
  const rec=new FlightRecord(), day=EARTH.rotation;
  const turn=(t:number)=>new Quaternion().setFromAxisAngle(new Vector3(0,1,0),t*2*Math.PI/day);
  for(const t of [0,1])rec.add(t,bodyToInertial([6371,t,0],t,day),turn(t));
  const p=rec.pose(.5,day/4,bodyToInertial([6371,0,0],day/4,day))!;
  expect(p.position.distanceTo(new Vector3(0,.5,0))).toBeLessThan(.000001);
  expect(p.rotation.angleTo(turn(day/4))).toBeCloseTo(0);
  expect(rec.pose(1.1,0,[0,0,0])).toBeNull();
});
test("low flight protects local relief while distant detail can join",()=>{
  const t=new Terrain();
  for(const x of [256,257,264])t.staged.set('9/'+x+'/255',{z:9,x,y:255,data:new Float32Array(65536).fill(1000),loaded:0});
  const before=t.height(.3,.3);
  t.advance(.1,.3,.3,200);
  expect(t.staged.size).toBe(2);
  expect(t.tiles.has('9/264/255')).toBe(true);
  t.advance(3,.3,.3,200);
  expect(t.height(.3,.3)).toBe(before);
  t.advance(.5,.3,.3,4000);
  expect(t.staged.size).toBe(0);
});
