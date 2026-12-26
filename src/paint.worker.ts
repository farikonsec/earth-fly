import {paintLevel,type PaintRequest} from "./paint";
import type {OverlayTile} from "./ground-overlay";
import {readTile} from "./mvt";

// Only compressed vector data crosses into the worker on a cache miss.
const cache=new Map<string,OverlayTile>();
const shared=new OffscreenCanvas(3840,2304);
const fine=new OffscreenCanvas(2304,2304);
const mask=new OffscreenCanvas(576,576).getContext("2d",{willReadFrequently:true})!;
const snapshot=(c:OffscreenCanvas)=>createImageBitmap(c,{imageOrientation:"flipY"});

self.onmessage=async({data}:MessageEvent<PaintRequest>)=>{
  try{
    const keep=new Set(data.tiles.map(t=>t.key));
    for(const key of cache.keys())if(!keep.has(key))cache.delete(key);
    const tiles=data.tiles.map(({key,x,y,bytes})=>{
      if(bytes)cache.set(key,{x,y,layers:readTile(bytes,["transportation","water","waterway","aeroway"])});
      return cache.get(key)!;
    });
    let wide=false,close=false,water=false;
    for(const l of data.levels){
      const high=l.zoom===17;
      const c=(high?fine:shared).getContext("2d")!,size=l.tilePx*3;
      c.save();c.translate(l.left,0);c.beginPath();c.rect(0,0,size,size);c.clip();
      paintLevel(data.skipWater,l,tiles,data.lat,size,c);
      c.restore();
      if(high)close=true;else wide=true;
      if(l.zoom===15)water=true;
    }
    const result:{shared?:ImageBitmap;fine?:ImageBitmap;mask?:Uint8ClampedArray}={};
    const transfer:Transferable[]=[];
    if(water){
      mask.clearRect(0,0,576,576);
      mask.drawImage(shared,0,0,2304,2304,0,0,576,576);
      result.mask=mask.getImageData(0,0,576,576).data;
      transfer.push(result.mask.buffer);
    }
    if(wide)transfer.push(result.shared=await snapshot(shared));
    if(close)transfer.push(result.fine=await snapshot(fine));
    self.postMessage(result,{transfer});
  }catch{self.postMessage({failed:true});}
};
