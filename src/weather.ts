import {cross,len,mul,unit,type V} from "./vector";

export const skies = ["calm","breeze","rain","storm"] as const;
export type Sky = typeof skies[number];
const still:V=[0,0,0];
/** Repeatable, local east/north winds. The integrator uses km/s in inertial coordinates. */
export function weatherAt(sky:Sky, p:V, seconds:number, altitude:number, agl:number) {
  if(sky==="calm" || altitude>=24000) return {wind:still,speed:0,rain:0,coverage:0,buffet:0};
  const up=unit(p);
  let east=cross([0,1,0],up);
  east=len(east)<1e-5?[0,0,-1]:unit(east);
  const north=cross(up,east);
  const fade=Math.min(1,(24000-altitude)/12000);
  const strength=sky==="storm"?15:sky==="rain"?9:5;
  const t=seconds, gust=Math.sin(t*.83)*.44+Math.sin(t*2.31+.1)*.19+Math.sin(t*.24)*.37;
  const front=.68+.22*Math.sin(t*.12)+.10*Math.sin(t*.51);
  const rain=(sky==="breeze"?0:sky==="rain"?.64:1)*front*Math.min(1,Math.max(0,(3800-agl)/1500))*fade;
  const speed=strength*(1+.38*gust)*fade*(.68+.32*Math.min(1,Math.max(0,agl)/120));
  const direction=.64+.26*Math.sin(t*.09);
  const lift=Math.min(1,Math.max(0,agl)/80)*gust*.13;
  const wind=mul(up.map((v,i)=>east[i]*Math.cos(direction)+north[i]*Math.sin(direction)+v*lift) as V,speed*.001);
  return {wind,speed,rain,coverage:sky==="breeze"?.24:sky==="rain"?.65+.18*front:.9+.1*front,buffet:Math.abs(gust)*strength/15*fade};
}
