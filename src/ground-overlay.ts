import {paintLevel,type PaintRequest} from "./paint";
import * as T from "three";
import type { MvtLayer } from "./mvt";

/**
 * Roads, railways, runways, taxiways, aprons and water painted into textures that the terrain shader samples with
 * the same Web Mercator mapping as the satellite imagery. Because the paint lives on the terrain itself, it can never
 * float, slide or separate from the ground. Two clip levels follow the aircraft: a sharp one (about 1 m per pixel
 * over 2.3 km) with markings, and a wide one (about 6 m per pixel over 9 km).
 */
export interface OverlayTile { paintData?:ArrayBuffer; x: number; y: number; layers: Record<string, MvtLayer> }
/**
 * The square of zoom-14 tiles around a point that are all loaded, as [west tile, north tile, tiles across]; zero across
 * when even the middle one is missing. Inside it the mapped shoreline is complete, so the coarse world mask is not needed.
 */
export function coveredSquare(x: number, y: number, tiles: { x: number; y: number }[]): [number, number, number] {
  const have = new Set(tiles.map((t) => t.x + "/" + t.y)), all = (k: number) => { for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) if (!have.has(x + i + "/" + (y + j))) return false; return true; };
  let k = -1; while (k < 4 && all(k + 1)) k++;
  return k < 0 ? [0, 0, 0] : [x - k, y - k, 2 * k + 1];
}
/** Side of the CPU water mask: 2,304 painted pixels over 3 zoom-15 tiles become 576, about 6 m each at London. */
const MASK = 576;
/** One clip level, drawn into its own rectangle of the shared canvas (the shader has few texture units to spare). */
class Level {
  origin = new T.Vector3(-1e6, -1e6, 0); drawnRevision = -1; drawnAt = -10;
  /** Set for a level with its own texture; otherwise it draws into the shared canvas at `left`. */
  own: { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D; texture: T.CanvasTexture<OffscreenCanvas> } | null = null;
  constructor(public zoom: number, public tilePx: number, public detailed: boolean, public left: number) {}
}

export class GroundOverlay {
  // Fine (0.25 m per pixel over 570 m, own texture so frequent repaints upload little), near (1 m over 2.3 km) and far (6 m over 9 km).
  private fine = new Level(17, 768, true, 0);
  private levels = [this.fine, new Level(15, 768, true, 0), new Level(13, 512, false, 2304)];
  private canvas = new OffscreenCanvas(2304 + 1536, 2304); private ctx = this.canvas.getContext("2d")!; private texture = new T.CanvasTexture(this.canvas);
  uniforms = {
    // Origins are copies: they change only when a repainted texture is published, so roads never sit on stale tiles.
    overlayMap: { value: this.texture as T.Texture }, overlayNearOrigin: { value: new T.Vector3(-1e6, -1e6, 15) }, overlayFarOrigin: { value: new T.Vector3(-1e6, -1e6, 13) },
    overlayFine: { value: null as T.Texture | null }, overlayFineOrigin: { value: new T.Vector3(-1e6, -1e6, 17) },
    overlayCover: { value: new T.Vector3() }, overlayReady: { value: 0 }, overlayNight: { value: 0 },
  };
  constructor() {
    const setup = (t: T.CanvasTexture<OffscreenCanvas>) => { t.colorSpace = T.SRGBColorSpace; t.anisotropy = 16; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; };
    setup(this.texture);
    if(typeof Worker!=="undefined"){
      try{
        this.worker=new Worker(new URL("./paint.worker.ts",import.meta.url),{type:"module"});
        this.worker.onmessage=({data})=>{
          this.painting=false;
          if(data.failed){this.fallback();return;}
          // Keep texture, map origin and water sampling aligned on the same frame.
          if(data.shared){
            this.swap(this.texture,data.shared);
            this.uniforms.overlayNearOrigin.value.copy(this.levels[1].origin);
            this.uniforms.overlayFarOrigin.value.copy(this.levels[2].origin);
            this.uniforms.overlayCover.value.copy(this.cover);
          }
          if(data.fine){
            this.swap(this.fine.own!.texture,data.fine);
            this.uniforms.overlayFineOrigin.value.copy(this.fine.origin);
          }
          if(data.mask){this.waterMask=data.mask;this.waterOrigin.copy(this.levels[1].origin);}
        };
        this.worker.onerror=()=>this.fallback();
      }catch{this.fallback();}
    }
    const canvas = new OffscreenCanvas(2304, 2304), texture = new T.CanvasTexture(canvas); setup(texture);
    this.fine.own = { canvas, ctx: canvas.getContext("2d")!, texture }; this.uniforms.overlayFine.value = texture;
  }
  private worker:Worker|null=null;
  private painting=false;
  /** Fully mapped square of the wide level as last painted; published together with its texture. */
  private cover=new T.Vector3();
  private sent=new Map<string,ArrayBuffer>();
  private fallback(){
    this.worker?.terminate();this.worker=null;this.painting=false;this.sent.clear();
    for(const l of this.levels)l.origin.x=-1e6;
  }
  private swap(texture:T.Texture,bitmap:ImageBitmap){
    const old=texture.image;
    texture.image=bitmap;texture.flipY=false;texture.needsUpdate=true;
    if(old instanceof ImageBitmap)requestAnimationFrame(()=>old.close());
  }
  private maskCanvas = new OffscreenCanvas(MASK, MASK); private maskCtx = this.maskCanvas.getContext("2d", { willReadFrequently: true })!;
  private waterMask: Uint8ClampedArray | null = null; private waterOrigin = new T.Vector3(); private maskPending = false;
  /** True where the 1 m level has painted water (blue) under this point; false outside its 2.3 km or before it loads. */
  isWater(lat: number, lon: number) {
    const level = this.levels[1]; if (!this.uniforms.overlayReady.value || level.origin.x < 0) return false;
    const n = 2 ** level.zoom, r = (lat * Math.PI) / 180, x = (((lon + 180) / 360) * n - level.origin.x) * level.tilePx, y = (((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n - level.origin.y) * level.tilePx;
    if (x < 0 || y < 0 || x >= level.tilePx * 3 || y >= level.tilePx * 3) return false;
    // Lookups read a small CPU-side copy refreshed asynchronously after each repaint (refreshWaterMask); reading the
    // GPU-backed paint canvas directly stalled the pipeline for about 26 ms a call.
    const d = this.waterMask; if (!d || !this.waterOrigin.equals(level.origin)) return false;
    const scale = MASK / (level.tilePx * 3), i = (Math.floor(y * scale) * MASK + Math.floor(x * scale)) * 4;
    return d[i + 3] > 60 && d[i + 2] > 1.4 * Math.max(d[i], d[i + 1]);
  }
  private published: Record<string, number> = {};
  /**
   * Hands a repainted canvas to the GPU without blocking. Canvas 2D defers rasterising thousands of road paths until
   * the canvas is read, and a direct texture upload made the main thread wait for it (400 ms on a recentre). An
   * ImageBitmap resolves once that work is done elsewhere; the texture and the origins it was painted for swap in
   * together, and a newer repaint supersedes one still in flight.
   */
  private publish(key: string, canvas: OffscreenCanvas, texture: T.CanvasTexture<OffscreenCanvas>, origins: [Level, T.Vector3][]) {
    const generation = (this.published[key] = (this.published[key] ?? 0) + 1), snapshot = origins.map(([level, target]) => [level.origin.clone(), target] as const);
    createImageBitmap(canvas, { imageOrientation: "flipY" }).then((bitmap) => {
      if (generation !== this.published[key]) { bitmap.close(); return; }
      const previous = texture.image as unknown;
      (texture as unknown as T.Texture<ImageBitmap>).image = bitmap; texture.flipY = false; texture.needsUpdate = true;
      for (const [origin, target] of snapshot) target.copy(origin);
      // three uploads the new image on the next render; the old bitmap is no longer read.
      if (previous instanceof ImageBitmap) requestAnimationFrame(() => previous.close());
    }).catch(() => { texture.needsUpdate = true; for (const [origin, target] of snapshot) target.copy(origin); });
  }
  /** Copies the near level into the water mask without blocking: the GPU downsamples and reads back off-thread. */
  private refreshWaterMask(level: Level) {
    if (this.maskPending) return; this.maskPending = true;
    const span = level.tilePx * 3, origin = level.origin.clone();
    createImageBitmap(this.canvas, level.left, 0, span, span, { resizeWidth: MASK, resizeHeight: MASK, resizeQuality: "low" })
      .then((bitmap) => {
        this.maskCtx.clearRect(0, 0, MASK, MASK); this.maskCtx.drawImage(bitmap, 0, 0); bitmap.close();
        this.waterMask = this.maskCtx.getImageData(0, 0, MASK, MASK).data; this.waterOrigin.copy(origin);
      })
      .catch(() => {})
      .finally(() => { this.maskPending = false; });
  }
  /** Areas painted by other means (the London Thames mask), as [west, south, east, north]. */
  skipWater: [number, number, number, number][] = [];
  update(lat: number, lon: number, tiles: OverlayTile[], revision: number, time: number, active: boolean) {
    this.uniforms.overlayReady.value = active && tiles.length ? 1 : 0;
    if (!this.uniforms.overlayReady.value || this.painting) return;
    const changed:Level[]=[];
    let sharedDirty = false, fineDirty = false;
    for (const level of this.levels) {
      const n = 2 ** level.zoom, x = ((lon + 180) / 360) * n, r = (lat * Math.PI) / 180, y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
      const off = Math.abs(x - (level.origin.x + 1.5)) > 0.6 || Math.abs(y - (level.origin.y + 1.5)) > 0.6;
      // Recentre at once; repaint for newly streamed data at most every 1.5 s.
      if (off || (revision !== level.drawnRevision && time - level.drawnAt > 1.5)) {
        if (off) level.origin.set(Math.floor(x) - 1, Math.floor(y) - 1, level.zoom);
        if(this.worker)changed.push(level);
        else this.paint(level, tiles, lat);
        if (level === this.levels[2]) this.cover.set(...coveredSquare(Math.floor(x * 2), Math.floor(y * 2), tiles));
        level.drawnRevision = revision; level.drawnAt = time;
        if (level === this.fine) fineDirty = true; else sharedDirty = true;
        if (!this.worker && level === this.levels[1]) this.refreshWaterMask(level);
      }
    }
    if(this.worker){
      if(!changed.length)return;
      if(tiles.some(t=>!t.paintData)){this.fallback();return;}
      const next=new Map<string,ArrayBuffer>();
      const request:PaintRequest={
        lat,skipWater:this.skipWater,
        levels:changed.map(({zoom,tilePx,detailed,left,origin})=>({zoom,tilePx,detailed,left,origin})),
        tiles:tiles.map(({x,y,paintData})=>{
          const key=x+"/"+y;
          next.set(key,paintData!);
          return {x,y,key,bytes:this.sent.get(key)===paintData?undefined:paintData};
        })
      };
      this.sent=next;this.painting=true;
      try{this.worker.postMessage(request);}catch{this.fallback();}
      return;
    }
    if (sharedDirty) this.publish("shared", this.canvas, this.texture, [[this.levels[1], this.uniforms.overlayNearOrigin.value], [this.levels[2], this.uniforms.overlayFarOrigin.value]]);
    if (sharedDirty) this.uniforms.overlayCover.value.copy(this.cover);
    if (fineDirty && this.fine.own) this.publish("fine", this.fine.own.canvas, this.fine.own.texture, [[this.fine, this.uniforms.overlayFineOrigin.value]]);
  }
  private paint(level: Level, tiles: OverlayTile[], lat: number) {
    const c = level.own ? level.own.ctx : this.ctx, size = level.tilePx * 3;
    c.save(); c.translate(level.left, 0); c.beginPath(); c.rect(0, 0, size, size); c.clip();
    try { paintLevel(this.skipWater,level,tiles,lat,size,c); } finally { c.restore(); }
  }

}

/** Shader side: same tile mapping as the satellite atlases. Declares overlayWater/overlayPaint for later stages. */
export const overlayGLSL = /* glsl */ `
uniform sampler2D overlayMap;uniform vec3 overlayNearOrigin;uniform vec3 overlayFarOrigin;uniform sampler2D overlayFine;uniform vec3 overlayFineOrigin;uniform float overlayReady;uniform float overlayNight;uniform vec3 overlayCover;
float overlayWater=0.,overlayPaint=0.,overlayMapped=0.;
vec2 overlayUV(vec3 origin,vec2 geo,out float inside){
  vec2 rel=webTile(origin,geo);vec2 uv=vec2(rel.x/3.,1.-rel.y/3.);
  float edge=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));inside=smoothstep(0.,.04,edge);
  return clamp(uv,0.,1.);
}
// rect: u offset, u scale, v scale (both shared levels hang from the top edge of the shared canvas).
vec4 readOverlay(vec3 origin,vec2 geo,vec4 rect,out float inside){vec2 uv=overlayUV(origin,geo,inside);return texture2D(overlayMap,vec2(rect.x+uv.x*rect.y,1.-(1.-uv.y)*rect.z));}
vec3 applyOverlay(vec3 base,vec2 geo){
  if(overlayReady<.5)return base;
  float inNear,inFar;vec4 near=readOverlay(overlayNearOrigin,geo,vec4(0.,2304./3840.,1.,0.),inNear),far=readOverlay(overlayFarOrigin,geo,vec4(2304./3840.,1536./3840.,1536./2304.,0.),inFar);
  float inFine;vec4 fine=texture2D(overlayFine,overlayUV(overlayFineOrigin,geo,inFine));
  vec4 o=mix(mix(far*inFar,near,inNear),fine,inFine);
  // 1 where every map tile is loaded, so "no water painted" really means dry land.
  if(overlayCover.z>.5){vec2 t=webTile(vec3(overlayCover.xy,14.),geo);float edge=min(min(t.x,t.y),min(overlayCover.z-t.x,overlayCover.z-t.y));overlayMapped=smoothstep(0.,.12,edge)*smoothstep(.93,1.,max(inFar,max(inNear,inFine)));}
  // Pure blue marks water: hand it to the water shading instead of painting it.
  float blue=clamp((o.b-max(o.r,o.g))*1.6,0.,1.);overlayWater=o.a*blue;overlayPaint=o.a*(1.-blue);
  return mix(base,o.rgb,overlayPaint);
}`;
