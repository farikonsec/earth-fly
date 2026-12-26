import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * One mesh and one material per vehicle. A jet or a ship is modelled from many small parts, each with its own paint;
 * `bake` folds them into a single geometry that carries the paint in its vertices, so a carrier with its parked
 * aircraft is one draw call. The shared shader adds what flat paint lacks: panel seams, plating, wear, windows and a
 * reflection of the sky.
 */
export enum Finish { Plain = 0, Airframe = 1, Hull = 2, Glass = 3, Lamp = 4, Deck = 5, Cabin = 6, Airliner = 7, Fighter = 8, FlightDeck = 9, Camouflage = 10 }

/** Sky seen in the paint, shared by every vehicle; main.ts sets it once a frame. */
export const SKY = {
  milUp: { value: new T.Vector3(0, 1, 0) }, milZenith: { value: new T.Color(0.2, 0.4, 0.75) },
  milHorizon: { value: new T.Color(0.6, 0.7, 0.8) }, milGround: { value: new T.Color(0.08, 0.1, 0.08) }, milNight: { value: 0 },
};

/** Paint for a part that is going to be baked. */
export function finish(kind: Finish, color: number, roughness = 0.55, metalness = 0.12) {
  const m = new T.MeshStandardMaterial({ color, roughness, metalness }); m.userData.finish = kind; return m;
}

const REFLECT_PARS = `uniform vec3 milUp,milZenith,milHorizon,milGround;
vec3 milSky(vec3 r,float rough){float h=dot(r,milUp),b=.04+rough*.5;vec3 sky=mix(milHorizon,milZenith,smoothstep(0.,.65,h));return mix(milGround,sky,smoothstep(-b,b,h));}`;
const REFLECT = `{vec3 milV=normalize(vViewPosition),milR=inverseTransformDirection(reflect(-milV,normal),viewMatrix);float milF=pow(1.-clamp(dot(normal,milV),0.,1.),5.);
vec3 milF0=mix(vec3(.04),diffuseColor.rgb,metalnessFactor);outgoingLight+=milSky(milR,roughnessFactor)*(milF0+(max(vec3(1.-roughnessFactor),milF0)-milF0)*milF)*(1.-.72*roughnessFactor);}
#include <opaque_fragment>`;

/** Adds the sky reflection to an ordinary standard material, such as those of a loaded model. */
export function reflectSky(m: T.MeshStandardMaterial) {
  m.onBeforeCompile = (s) => { Object.assign(s.uniforms, SKY); s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\n" + REFLECT_PARS).replace("#include <opaque_fragment>", REFLECT); };
  m.customProgramCacheKey = () => "military-reflect"; m.needsUpdate = true;
}

/** The paint shader. Each vehicle gets its own material, for the hit flash, but they all share one program. */
export function militaryMaterial() {
  const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, emissive: new T.Color(0, 0, 0) });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, SKY);
    s.vertexShader = "attribute vec3 finish;attribute vec2 foil;varying vec3 vFinish,vPart,vPartN;varying vec2 vFoil;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvFinish=finish;vPart=position;vPartN=normal;vFoil=foil;");
    s.fragmentShader = `varying vec3 vFinish,vPart,vPartN;varying vec2 vFoil;uniform float milNight;\n` + s.fragmentShader
      .replace("#include <common>", `#include <common>
${REFLECT_PARS}
float milRough,milMetal,milGlow;
float milHash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);}
float milNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(milHash(i),milHash(i+vec2(1,0)),f.x),mix(milHash(i+vec2(0,1)),milHash(i+vec2(1,1)),f.x),f.y);}
// A line of half-width w every s metres. Thinner than a pixel it gets fainter, and it is gone before it can shimmer.
float milLine(float x,float s,float w){float d=abs(fract(x/s-.5)-.5)*s,a=fwidth(x);return (1.-smoothstep(w,w+a,d))*min(1.,2.*w/a)*(1.-smoothstep(.12,.45,a/s));}
float milMark(float d,float w){float a=fwidth(d);return (1.-smoothstep(w,w+a,abs(d)))*min(1.,2.*w/a);}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
milRough=vFinish.y;milMetal=vFinish.z;milGlow=0.;
{int k=int(vFinish.x+.5);vec3 p=vPart,n=abs(normalize(vPartN));vec2 q=n.y>.55?p.xz:n.x>.5?p.yz:p.xy;float a=length(fwidth(p));
if(k==1||k==7||k==8){
  vec2 cell=vec2(q.x/1.15,q.y/1.9);cell.x+=step(.5,fract(floor(cell.y)*.5))*.5;
  float tone=(milHash(floor(cell))-.5)*.09*(1.-smoothstep(.2,1.2,a)),wear=milNoise(vec2(q.x*2.6,q.y*.35))*.6+milNoise(q*.7)*.4;
  float seam=max(milLine(q.y,1.9,.014),milLine(q.x+step(.5,fract(floor(q.y/1.9)*.5))*.57,1.15,.01));
  diffuseColor.rgb*=1.+tone+(wear-.5)*.2;diffuseColor.rgb*=1.-seam*.5;milRough=clamp(milRough+(wear-.5)*.28,.18,1.);
  // Wings: hinge lines of the flaps and ailerons, and a cleaner leading edge.
  if(vFoil.y>.001&&k==1){float in1=step(.1,vFoil.y)*step(vFoil.y,.94),hinge=milMark(vFoil.x-.76,.004)*in1;hinge=max(hinge,milMark(vFoil.y-.55,.004)*step(.76,vFoil.x));hinge=max(hinge,milMark(vFoil.x-.12,.003)*in1);
    diffuseColor.rgb*=1.-hinge*.55;diffuseColor.rgb*=1.+.1*(1.-smoothstep(.02,.06,vFoil.x));}
  if(k==8){float nose=1.-smoothstep(1.55,1.57+a,vFoil.x);diffuseColor.rgb*=1.-nose*.36;milRough=mix(milRough,.7,nose);}
  if(k==7){float top=vFoil.y,band=step(1.7,vFoil.x)*step(vFoil.x,3.7+abs(p.x)*.0)*step(.3,top)*step(top,.72);float post=milLine(p.x,.95,.06);
    if(band>.5){diffuseColor.rgb=mix(vec3(.015,.02,.028),diffuseColor.rgb*.8,post);milRough=mix(.08,milRough,post);milMetal=0.;}}
}else if(k==2){
  float plate=max(milLine(p.y,2.6,.03),milLine(p.z+step(.5,fract(floor(p.y/2.6)*.5))*4.5,9.,.03)),streak=milNoise(vec2((n.x>.5?p.z:p.x)*1.7,p.y*.09)),tone=milHash(vec2(floor((p.z+step(.5,fract(floor(p.y/2.6)*.5))*4.5)/9.),floor(p.y/2.6)));
  diffuseColor.rgb*=1.+(tone-.5)*.1+(milNoise(vec2(p.z*.05,p.y*.3))-.5)*.16;diffuseColor.rgb*=1.-plate*.25;
  float rust=smoothstep(.66,.95,streak)*smoothstep(9.,0.,p.y)*.55;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.19,.085,.04),rust);
  float boot=1.-smoothstep(.55,.55+fwidth(p.y),p.y),below=1.-smoothstep(-.75,-.75+fwidth(p.y),p.y);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.012),boot);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.2,.03,.025),below);
}else if(k==5){
  float worn=milNoise(p.xz*.22)*.6+milNoise(p.xz*vec2(1.4,.5))*.4;diffuseColor.rgb*=.8+worn*.4;diffuseColor.rgb*=1.-.18*max(milLine(p.x,6.,.03),milLine(p.z,6.,.03));
}else if(k==9){
  float worn=milNoise(p.xz*.12)*.6+milNoise(p.xz*vec2(.9,.12))*.4;diffuseColor.rgb*=.78+worn*.44;
  if(vPartN.y>.5){
  float c=cos(.14),s=sin(.14);vec2 o=vec2(p.x+14.,p.z-40.);float across=o.x*c+o.y*s,along=-o.x*s+o.y*c,strip=step(-100.,along)*step(along,100.);
  float tyre=(milNoise(vec2(across*1.6,along*.03))*.5+.5)*(1.-smoothstep(2.,8.,abs(across)))*strip;diffuseColor.rgb*=1.-tyre*.38;
  float w=max(milMark(across,.42)*step(.42,fract(along/12.)),milMark(abs(across)-11.,.38))*strip;
  w=max(w,milMark(p.x-9.,.4)*step(p.z,-20.)*step(.35,fract(p.z/9.)));
  for(int i=0;i<4;i++){vec2 e=p.xz-vec2(9.,-105.+float(i)*28.);w=max(w,milMark(length(e)-5.2,.22));}
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78),w*(.72+.28*worn));
  float wire=0.;for(int i=0;i<4;i++)wire=max(wire,milMark(along-(26.+float(i)*13.),.12)*step(abs(across),13.));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02),wire);
  float foul=milMark(across-13.4,.45)*strip;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.55,.05,.03),foul*.85);
  }
}else if(k==6){
  float side=1.-step(.55,n.y),u=n.x>.5?p.z:p.x;diffuseColor.rgb*=1.+(milNoise(vec2(u*.8,p.y*.2))-.5)*.16;diffuseColor.rgb*=1.-.2*side*milLine(p.y,3.,.04);
  vec2 g=vec2(u/2.1,(p.y-1.9)/3.),f=fract(g);float lit=step(.45,milHash(floor(g)+7.)),fade=1.-smoothstep(.25,1.1,a),pane=side*step(.6,milHash(floor(g)+31.))*(1.-smoothstep(.13,.13+a/2.1,length((f-vec2(.5,.55))*vec2(1.,1.43))))*fade;
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02,.028,.035),pane);milRough=mix(milRough,.12,pane);milGlow=pane*lit*milNight;
}else if(k==10){
  float c1=milNoise(q*.55+3.),c2=milNoise(q*.8+19.);diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.42,.45,.4),smoothstep(.52,.56,c1));diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.5,1.32,1.),smoothstep(.62,.66,c2));diffuseColor.rgb*=.86+.28*milNoise(q*3.);
}}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor=milRough;").replace("#include <metalnessmap_fragment>", "float metalnessFactor=milMetal;")
      .replace("#include <emissivemap_fragment>", `if(vFinish.x>3.5&&vFinish.x<4.5){totalEmissiveRadiance+=diffuseColor.rgb*6.;diffuseColor.rgb=vec3(0.);}totalEmissiveRadiance+=vec3(1.6,1.05,.5)*milGlow;`)
      .replace("#include <opaque_fragment>", REFLECT);
  };
  m.customProgramCacheKey = () => "military"; return m;
}

/**
 * A wing, tailplane or fin with a real section: thickest a third of the way back, sharp at the trailing edge, thinner
 * toward the tip. The plan is one side in metres, leading edge first (root, tip), then the trailing edge back to the root.
 */
export function aerofoil(plan: [number, number][], ratio: number, side: 1 | -1 = 1) {
  const [r, t] = plan, back = plan.slice(2).reverse(), xs = new Set<number>();
  for (let i = 0; i <= 4; i++) xs.add(r[0] + ((t[0] - r[0]) * i) / 4); for (const [x] of back) if (x > r[0] && x < t[0]) xs.add(x);
  const stations = [...xs].sort((a, b) => a - b), chord = [0, 0.03, 0.1, 0.22, 0.38, 0.6, 0.8, 1], n = chord.length, row = 2 * n;
  const trailing = (x: number) => { if (x <= back[0][0]) return back[0][1]; for (let i = 1; i < back.length; i++) if (x <= back[i][0]) return back[i - 1][1] + ((back[i][1] - back[i - 1][1]) * (x - back[i - 1][0])) / Math.max(1e-6, back[i][0] - back[i - 1][0]); return back[back.length - 1][1]; };
  const p: number[] = [], foil: number[] = [], index: number[] = [];
  stations.forEach((x) => {
    const u = (x - r[0]) / Math.max(1e-6, t[0] - r[0]), lead = r[1] + (t[1] - r[1]) * u, length = Math.max(0.05, trailing(x) - lead), thick = length * ratio * (1 - 0.35 * u);
    for (const s of [1, -1]) for (const c of chord) { p.push(x * side, (s * thick * Math.sqrt(c) * (1 - c)) / 0.77, lead + c * length); foil.push(c, 0.002 + u * 0.998); }
  });
  const quad = (a: number, b: number, c: number, d: number) => { if (side > 0) index.push(a, c, b, b, c, d); else index.push(a, b, c, b, d, c); };
  for (let j = 0; j < stations.length - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * row + i, b = a + row; quad(a, b, a + 1, b + 1); quad(a + n + 1, b + n + 1, a + n, b + n); }
  const last = (stations.length - 1) * row; for (let i = 0; i < n - 1; i++) quad(last + i, last + n + i, last + i + 1, last + n + i + 1);
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.setAttribute("foil", new T.Float32BufferAttribute(foil, 2)); g.setIndex(index); g.computeVertexNormals(); return g;
}

/** Fuselage from nose (-Z) to tail as rings of [distance from nose 0..1, radius 0..1, rise in metres]. `foil` holds metres from the nose and height. */
export function fuselage(rings: [number, number, number][], length: number, width: number, height: number, sides = 24, square = 1) {
  const p: number[] = [], foil: number[] = [], index: number[] = [];
  for (const [u, r, rise] of rings) for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), x = Math.sign(c) * Math.abs(c) ** square, y = Math.sign(s) * Math.abs(s) ** square;
    p.push((x * r * width) / 2, (y * r * height) / 2 + rise, (u - 0.5) * length); foil.push(u * length, y);
  }
  const w = sides + 1; for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < sides; i++) { const a = j * w + i, b = a + w; index.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.setAttribute("foil", new T.Float32BufferAttribute(foil, 2)); g.setIndex(index); g.computeVertexNormals();
  // The seam's first and last vertices share a place: give them one normal.
  const nrm = g.getAttribute("normal") as T.BufferAttribute, v = new T.Vector3(), v2 = new T.Vector3();
  for (let j = 0; j < rings.length; j++) { const a = j * w, b = a + sides; v.fromBufferAttribute(nrm, a).add(v2.fromBufferAttribute(nrm, b)).normalize(); nrm.setXYZ(a, v.x, v.y, v.z); nrm.setXYZ(b, v.x, v.y, v.z); }
  return g;
}

/** Ship hull in metres, bow toward -Z: raked stem, flared bow, flat stern; `sheer` lifts the foredeck. */
export function shipHull(length: number, beam: number, height: number, sheer = 0, stern = 0.82, entry = 0.3) {
  const N = 18, p: number[] = [], index: number[] = [], levels = 5;
  const deckAt = (u: number) => height + sheer * Math.max(0, 1 - u / 0.45) ** 2;
  for (let j = 0; j <= N; j++) {
    const u = (j / N) ** 1.35, deck = deckAt(u), full = Math.min(1, u / entry), aft = u > 0.8 ? 1 - ((u - 0.8) / 0.2) ** 2 * (1 - stern) : 1;
    for (let i = 0; i < levels; i++) {
      const k = i / (levels - 1), y = -4 + (deck + 4) * k, sharp = 1.35 - 0.8 * k, half = (beam / 2) * Math.max(0.012, Math.sin((full * Math.PI) / 2) ** sharp) * aft * (0.86 + 0.14 * k), rake = (1 - u) ** 6 * (1 - k) * height * 0.75;
      p.push(half, y, (u - 0.5) * length + rake);
    }
  }
  const w = levels, half = (N + 1) * w; for (let i = 0; i < half; i++) p.push(-p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  for (let j = 0; j < N; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i, b = a + w; index.push(a, a + 1, b, a + 1, b + 1, b, a + half, b + half, a + 1 + half, a + 1 + half, b + half, b + 1 + half); }
  // The transom has its own vertices, so the stern keeps a hard edge.
  const back = p.length / 3; for (const o of [N * w, N * w + half]) for (let i = 0; i < w; i++) p.push(p[(o + i) * 3], p[(o + i) * 3 + 1], p[(o + i) * 3 + 2]);
  for (let i = 0; i < w - 1; i++) { const a = back + i; index.push(a, a + 1, a + w, a + 1, a + 1 + w, a + w); }
  const side = new T.BufferGeometry(); side.setAttribute("position", new T.Float32BufferAttribute(p, 3)); side.setIndex(index);
  const d: number[] = [], di: number[] = []; for (let j = 0; j <= N; j++) { const a = (j * w + w - 1) * 3; d.push(p[a], p[a + 1], p[a + 2], -p[a], p[a + 1], p[a + 2]); if (j < N) { const k = j * 2; di.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
  const deck = new T.BufferGeometry(); deck.setAttribute("position", new T.Float32BufferAttribute(d, 3)); deck.setIndex(di);
  side.computeVertexNormals(); deck.computeVertexNormals();
  return { side, deck, deckAt: (z: number) => deckAt(z / length + 0.5) };
}

const baked = new Map<string, { root: T.BufferGeometry; live: T.BufferGeometry[] }>();
/** Collects the opaque standard-material parts below `root`, stopping at groups marked `userData.live`. */
function collect(root: T.Object3D) {
  const parts: T.Mesh[] = [], live: T.Object3D[] = [];
  const walk = (o: T.Object3D) => { for (const c of o.children) { if (c.userData.live) { live.push(c); continue; } const m = (c as T.Mesh).material as T.MeshStandardMaterial | undefined; if ((c as T.Mesh).isMesh && m?.isMeshStandardMaterial && !m.transparent) parts.push(c as T.Mesh); walk(c); } };
  walk(root); return { parts, live };
}
function fold(root: T.Object3D, parts: T.Mesh[]) {
  const inverse = root.matrixWorld.clone().invert(), done: T.BufferGeometry[] = [], a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3();
  for (const mesh of parts) {
    const m = mesh.material as T.MeshStandardMaterial, source = mesh.geometry, g = new T.BufferGeometry(), at = inverse.clone().multiply(mesh.matrixWorld);
    const full = source.index ? source.toNonIndexed() : source.clone(), count = full.getAttribute("position").count, wide = mesh.geometry.getAttribute("finish") as T.BufferAttribute | undefined;
    g.setAttribute("position", full.getAttribute("position")); g.setAttribute("normal", full.getAttribute("normal")); if (wide) { g.setAttribute("color", full.getAttribute("color")); g.setAttribute("finish", full.getAttribute("finish")); }
    g.setAttribute("foil", full.getAttribute("foil") ?? new T.BufferAttribute(new Float32Array(count * 2), 2)); g.applyMatrix4(at);
    if (!wide) {
      const colour = new Float32Array(count * 3), look = new Float32Array(count * 3), kind = (m.userData.finish as Finish | undefined) ?? Finish.Plain;
      for (let i = 0; i < count; i++) { colour.set([m.color.r, m.color.g, m.color.b], i * 3); look.set([kind, m.roughness, m.metalness], i * 3); }
      g.setAttribute("color", new T.BufferAttribute(colour, 3)); g.setAttribute("finish", new T.BufferAttribute(look, 3));
    }
    // Mirrored parts arrive wound the wrong way round, which would light them from the inside: turn those triangles over.
    const names = ["position", "normal", "color", "finish", "foil"], pos = g.getAttribute("position") as T.BufferAttribute, nrm = g.getAttribute("normal") as T.BufferAttribute;
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1).sub(a); c.fromBufferAttribute(pos, i + 2).sub(a); b.cross(c); n.fromBufferAttribute(nrm, i).add(c.fromBufferAttribute(nrm, i + 1)).add(c.fromBufferAttribute(nrm, i + 2));
      if (b.dot(n) < 0) for (const name of names) { const at = g.getAttribute(name) as T.BufferAttribute, s = at.itemSize, array = at.array as Float32Array; for (let k = 0; k < s; k++) { const x = array[(i + 1) * s + k]; array[(i + 1) * s + k] = array[(i + 2) * s + k]; array[(i + 2) * s + k] = x; } }
    }
    full.dispose(); done.push(g);
  }
  const merged = mergeGeometries(done)!; for (const g of done) g.dispose(); return merged;
}
/**
 * Replaces the painted parts of `root` with one mesh, and does the same inside each `userData.live` group (rotor,
 * radome, radar) so those can still turn. Vehicles with the same `key` share their geometry. Returns the material.
 */
export function bake(root: T.Object3D, key: string) {
  root.updateWorldMatrix(true, true);
  const { parts, live } = collect(root), jobs: [T.Object3D, T.Mesh[]][] = [[root, parts], ...live.map((l): [T.Object3D, T.Mesh[]] => [l, collect(l).parts])];
  let stored = baked.get(key);
  if (!stored) { const [first, ...rest] = jobs.map(([o, list]) => (list.length ? fold(o, list) : new T.BufferGeometry())); stored = { root: first, live: rest }; baked.set(key, stored); }
  const material = militaryMaterial(), all = [stored.root, ...stored.live];
  jobs.forEach(([o, list], i) => { if (!list.length) return; for (const p of list) { p.removeFromParent(); } const mesh = new T.Mesh(all[i], material); mesh.name = "baked"; o.add(mesh); });
  // Groups that only held painted parts are empty now.
  const prune = (o: T.Object3D) => { for (const c of [...o.children]) { prune(c); if (!c.children.length && (c as T.Group).isGroup && !c.userData.live) c.removeFromParent(); } }; prune(root);
  return material;
}
