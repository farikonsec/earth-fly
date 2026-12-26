import * as T from "three";
import {bodyToInertial, inertialToBody} from "./geo";
import {EARTH} from "./earth";
import type {V} from "./vector";

// Saved in a rotating Earth frame, so a retry works at any time of day.
type Point = [number,number,number,number,number,number,number,number];
const north=new T.Vector3(0,1,0);
const spin=(t:number)=>t*2*Math.PI/EARTH.rotation;
export class FlightRecord {
  points:Point[]=[];
  add(t:number,p:V,q:T.Quaternion,force=false) {
    const last=this.points.at(-1);
    if(last && (t<=last[0] || !force && t-last[0]<.095))return;
    if(this.points.length>=3600)this.points.splice(0,1);
    const body=inertialToBody(p,t,EARTH.rotation);
    const r=q.clone().premultiply(new T.Quaternion().setFromAxisAngle(north,-spin(t)));
    this.points.push([t,...body,r.x,r.y,r.z,r.w]);
  }
  pose(t:number,worldTime:number,origin:V) {
    const pts=this.points;
    if(!pts.length||t<pts[0][0]||t>pts[pts.length-1][0])return null;
    let lo=0,hi=pts.length-1;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(pts[mid][0]<t)lo=mid;else hi=mid;}
    const a=pts[lo],b=pts[hi],u=(t-a[0])/Math.max(1e-8,b[0]-a[0]);
    const body=[1,2,3].map(i=>a[i]+(b[i]-a[i])*u) as V;
    const position=new T.Vector3(...bodyToInertial(body,worldTime,EARTH.rotation)).sub(new T.Vector3(...origin));
    const rotation=new T.Quaternion().fromArray(a,4).slerp(new T.Quaternion().fromArray(b,4),u)
      .premultiply(new T.Quaternion().setFromAxisAngle(north,spin(worldTime)));
    return {position,rotation};
  }
  load(key:string){
    this.points=[];
    try{
      const data=JSON.parse(localStorage.getItem("earth-fly-ghost-"+key)??"[]");
      if(Array.isArray(data)&&data.length<=3600&&data.every(a=>Array.isArray(a)&&a.length===8&&a.every(Number.isFinite)))this.points=data;
    }catch{/* optional browser storage */}
  }
  save(key:string){
    try{localStorage.setItem("earth-fly-ghost-"+key,JSON.stringify(this.points));}catch{/* best times still work */}
  }
}

/** A translucent, low-cost silhouette. All coordinates are metres. */
export function ghostJet(){
  const g=new T.BufferGeometry();
  const v:number[]=[];
  for(const s of [-1,1]) {
    v.push(0,0,-19, s*3,0,-5, 0,0,17, s*3,0,-5, s*15,0,15, 0,0,17,
      s*15,0,15,s*15,4,15,s*15,0,10,0,0,17,s*3,0,15,0,3,12);
  }
  g.setAttribute("position",new T.Float32BufferAttribute(v,3));
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({color:0x5fffd0,transparent:true,opacity:.33,depthWrite:false,side:T.DoubleSide}));
  mesh.scale.setScalar(.001);mesh.visible=false;
  return mesh;
}
