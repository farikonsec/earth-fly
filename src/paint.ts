import type {OverlayTile} from "./ground-overlay";

export interface PaintLevel {
  zoom:number; tilePx:number; detailed:boolean; left:number; origin:{x:number;y:number;z:number}
}
export interface PaintRequest {
  levels:PaintLevel[]; tiles:{key:string;x:number;y:number;bytes?:ArrayBuffer}[];
  lat:number; skipWater:number[][];
}
type P = [number, number];
const C = 40075016.686;
const ROAD: Record<string, { w: number; c: string; scheme: "motorway" | "a" | "minor" | "rail" | "path" }> = {
  motorway: { w: 27, c: "#2b2d30", scheme: "motorway" }, trunk: { w: 16, c: "#303236", scheme: "a" }, primary: { w: 13, c: "#33353a", scheme: "a" },
  secondary: { w: 10.5, c: "#393b40", scheme: "a" }, tertiary: { w: 8.5, c: "#3d3f43", scheme: "minor" }, minor: { w: 6.5, c: "#45474b", scheme: "minor" },
  service: { w: 4.2, c: "#4b4c4f", scheme: "minor" }, busway: { w: 7, c: "#3a3335", scheme: "minor" }, rail: { w: 5.5, c: "#4a4038", scheme: "rail" },
  transit: { w: 5.5, c: "#4a4038", scheme: "rail" },
  path: { w: 2.2, c: "#8a8170", scheme: "path" }, track: { w: 3, c: "#7d735f", scheme: "path" },
};
const ORDER = ["service", "track", "path", "minor", "tertiary", "busway", "secondary", "primary", "trunk", "rail", "transit", "motorway"];
/** Offsets a polyline sideways by d (same units as the points), keeping joints mitred. */
function offset(points: P[], d: number): P[] {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [p[0] - (dy / l) * d, p[1] + (dx / l) * d];
  });
}

export function paintLevel(skipWater:number[][],level: PaintLevel, tiles: OverlayTile[], lat: number, size: number, c: OffscreenCanvasRenderingContext2D) {
    const scale = 2 ** (level.zoom - 14), metre = level.tilePx / ((C * Math.cos((lat * Math.PI) / 180)) / 2 ** level.zoom);
    c.clearRect(0, 0, size, size); c.lineCap = "round"; c.lineJoin = "round";
    const px = (w: number) => Math.max(1, w * metre);
    const inView = (t: OverlayTile) => { const x0 = (t.x * scale - level.origin.x) * level.tilePx, y0 = (t.y * scale - level.origin.y) * level.tilePx, s = scale * level.tilePx; return x0 < size && y0 < size && x0 + s > 0 && y0 + s > 0; };
    const lines = (t: OverlayTile, ring: Float32Array, extent: number): P[] => { const out: P[] = []; for (let i = 0; i < ring.length; i += 2) out.push([((t.x + ring[i] / extent) * scale - level.origin.x) * level.tilePx, ((t.y + ring[i + 1] / extent) * scale - level.origin.y) * level.tilePx]); return out; };
    const path = (pts: P[], close = false) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); if (close) c.closePath(); };
    const lonOf = (X: number) => (X / 2 ** level.zoom) * 360 - 180, latOf = (Y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / 2 ** level.zoom))) * 180) / Math.PI;
    const skipped = (p: P) => { const lo = lonOf(level.origin.x + p[0] / level.tilePx), la = latOf(level.origin.y + p[1] / level.tilePx); return skipWater.some(([w, s, e, n]) => lo > w && lo < e && la > s && la < n); };
    const visible = tiles.filter(inView);
    // 1. Water: pure blue is the shader's water signal, so it gets proper reflections instead of flat paint. Sea
    // polygons count too: the global ocean mask is too coarse for firths and estuaries (the Forth drew as grass).
    c.fillStyle = c.strokeStyle = "#0000ff";
    for (const t of visible) {
      const water = t.layers.water;
      if (water) for (const f of water.features) { if (f.type !== 3) continue; c.beginPath(); for (const ring of f.rings) { const pts = lines(t, ring, water.extent); if (skipped(pts[0])) continue; pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.closePath(); } c.fill("evenodd"); }
      const ways = t.layers.waterway;
      if (ways) for (const f of ways.features) { const w = ({ river: 16, canal: 13, stream: 3.5 } as Record<string, number>)[String(f.properties.class)]; if (f.type !== 2 || !w || f.properties.brunnel === "tunnel") continue; c.lineWidth = px(w); for (const ring of f.rings) { const pts = lines(t, ring, ways.extent); if (!skipped(pts[0])) { path(pts); c.stroke(); } } }
    }
    // 2. Aprons: concrete with slab joints on the sharp level.
    for (const t of visible) {
      const air = t.layers.aeroway; if (!air) continue;
      for (const f of air.features) {
        if (f.type !== 3 || !["apron", "taxiway", "runway", "helipad"].includes(String(f.properties.class))) continue;
        c.save(); c.beginPath(); for (const ring of f.rings) { const pts = lines(t, ring, air.extent); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.closePath(); }
        c.fillStyle = f.properties.class === "apron" ? "#8e8d88" : "#4a4b4e"; c.fill("evenodd");
        if (level.detailed && f.properties.class === "apron") { c.clip("evenodd"); c.strokeStyle = "rgba(40,40,38,.35)"; c.lineWidth = 1; const step = 7.5 * metre; c.beginPath(); for (let v = 0; v < size; v += step) { c.moveTo(v, 0); c.lineTo(v, size); c.moveTo(0, v); c.lineTo(size, v); } c.stroke(); }
        c.restore();
      }
    }
    // 3. Taxiways, then runways with full markings on the sharp level.
    for (const t of visible) {
      const air = t.layers.aeroway; if (!air) continue;
      for (const f of air.features) {
        if (f.type !== 2 || f.properties.class !== "taxiway") continue;
        for (const ring of f.rings) { const pts = lines(t, ring, air.extent); path(pts); c.strokeStyle = "#47484b"; c.lineWidth = px(23); c.stroke(); if (level.detailed) { c.strokeStyle = "#d9b21c"; c.lineWidth = px(0.35); c.stroke(); } }
      }
    }
    for (const t of visible) {
      const air = t.layers.aeroway; if (!air) continue;
      for (const f of air.features) {
        if (f.type !== 2 || f.properties.class !== "runway") continue;
        for (const ring of f.rings) {
          const pts = lines(t, ring, air.extent); path(pts);
          // Major runways are 45-60 m wide (Heathrow 50 m) with paved shoulders: the shoulders cover the photo's own edge lines so they do not double up.
          c.lineCap = "butt"; c.strokeStyle = "#3b3c3f"; c.lineWidth = px(64); c.stroke(); c.strokeStyle = "#e8e8e4"; c.lineWidth = px(50.5); c.stroke(); c.strokeStyle = "#26282b"; c.lineWidth = px(48.5); c.stroke(); c.lineCap = "round";
          if (!level.detailed) continue;
          c.strokeStyle = "#e8e8e4"; c.lineWidth = px(0.9); c.setLineDash([30 * metre, 20 * metre]); path(pts); c.stroke(); c.setLineDash([]);
          // Threshold piano keys, aiming points and touchdown-zone bars at both ends.
          for (const [a, b] of [[pts[0], pts[1]], [pts[pts.length - 1], pts[pts.length - 2]]] as [P, P][]) {
            const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
            const bar = (along: number, across: number, length: number, width: number) => { const cx = a[0] + ux * along * metre + nx * across * metre, cy = a[1] + uy * along * metre + ny * across * metre; c.beginPath(); c.moveTo(cx - (nx * width * metre) / 2, cy - (ny * width * metre) / 2); c.lineTo(cx + (nx * width * metre) / 2, cy + (ny * width * metre) / 2); c.lineTo(cx + (nx * width * metre) / 2 + ux * length * metre, cy + (ny * width * metre) / 2 + uy * length * metre); c.lineTo(cx - (nx * width * metre) / 2 + ux * length * metre, cy - (ny * width * metre) / 2 + uy * length * metre); c.closePath(); c.fill(); };
            c.fillStyle = "#e8e8e4";
            for (let k = 0; k < 8; k++) { const across = 3 + k * 2.4; bar(6, across, 30, 1.6); bar(6, -across, 30, 1.6); }
            bar(400, 10.5, 50, 9); bar(400, -10.5, 50, 9);
            for (const along of [150, 300, 600, 750, 900]) for (const across of [6, 9, 12]) { bar(along, across, 22, 1.6); bar(along, -across, 22, 1.6); }
            // Rubber from touchdowns darkens the first kilometre.
            c.strokeStyle = "rgba(10,10,10,.28)"; c.lineWidth = px(18); c.beginPath(); c.moveTo(a[0] + ux * 250 * metre, a[1] + uy * 250 * metre); c.lineTo(a[0] + ux * 950 * metre, a[1] + uy * 950 * metre); c.stroke();
          }
        }
      }
    }
    // 4. Roads and railways, minor first so major roads sit on top at junctions.
    for (const cls of ORDER) {
      const style = ROAD[cls];
      for (const t of visible) {
        const way = t.layers.transportation; if (!way) continue;
        for (const f of way.features) {
          if (f.type !== 2 || f.properties.class !== cls || f.properties.brunnel === "tunnel") continue;
          const single=Number(f.properties.oneway)!==0&&[1,-1].includes(Number(f.properties.oneway))||f.properties.oneway==='yes';
          const width = (single&&cls==='motorway'?11:single&&cls==='trunk'?9:style.w) * (Number(f.properties.ramp) === 1 ? 0.5 : 1);
          for (const ring of f.rings) {
            const pts = lines(t, ring, way.extent);
            // A darker kerb line, then the carriageway.
            path(pts); c.strokeStyle = style.scheme === "path" ? "rgba(0,0,0,0)" : "#25262a"; c.lineWidth = px(width + 1.2); c.stroke();
            c.strokeStyle = style.c; c.lineWidth = px(width); c.stroke();
            if (!level.detailed) continue;
            if (style.scheme === "motorway"&&single) {
              c.strokeStyle='#e6e6e2';c.lineWidth=px(.2);for(const side of[-1,1]){path(offset(pts,side*(width/2-1)*metre));c.stroke();}
              c.setLineDash([3*metre,7*metre]);path(pts);c.stroke();c.setLineDash([]);
            } else if (style.scheme === "motorway") {
              path(pts); c.strokeStyle = "#4d5a44"; c.lineWidth = px(2.6); c.stroke();
              c.strokeStyle = "#e6e6e2"; c.lineWidth = px(0.25);
              for (const side of [-1, 1]) { path(offset(pts, side * (width / 2 - 0.8) * metre)); c.stroke(); path(offset(pts, side * 1.8 * metre)); c.stroke(); }
              c.setLineDash([2 * metre, 7 * metre]); for (const side of [-1, 1]) for (const k of [1, 2]) { path(offset(pts, side * (1.8 + ((width / 2 - 2.6) * k) / 3) * metre)); c.stroke(); } c.setLineDash([]);
            } else if (style.scheme === "a") {
              c.strokeStyle = "#e6e6e2"; c.lineWidth = px(0.15); c.setLineDash([4 * metre, 5 * metre]); path(pts); c.stroke(); c.setLineDash([]);
              for (const side of [-1, 1]) { path(offset(pts, side * (width / 2 - 0.5) * metre)); c.stroke(); }
            } else if (style.scheme === "rail") {
              c.strokeStyle = "#a5a5a0"; c.lineWidth = px(0.16); for (const side of [-0.7175, 0.7175]) { path(offset(pts, side * metre)); c.stroke(); }
            }
          }
        }
      }
    }
  }
