import * as T from "three";
import { bodyToInertial, latLonToDir } from "./geo";
import { EARTH } from "./earth";
import { airVelocity } from "./combat-ai";
import { lineOfSight, type RadarContact } from "./contacts";
import { buildAircraft, type AircraftType } from "./aircraft-models";
import { aerofoil, bake, finish, Finish, fuselage, shipHull } from "./military";
import type { Combat, Drone } from "./combat";
import type { V } from "./vector";

const R = EARTH.radius;
/**
 * Fictional carrier strike groups, game values only. A hostile group is a no-go area: its escorts launch a missile
 * every couple of seconds at anything they can track inside 45 km, and guns take over inside 3 km. Two things beat
 * the radar, as in the stories: skimming the sea below 8 m, or arriving faster than about Mach 3.
 */
export const FLEET = { detect: 90, engage: 45, guns: 3, floor: 8, fast: 1.05, lockTime: 2, reload: 6, salvo: 8, damage: 40, deck: 32, deckLength: 224, deckWidth: 48 };
/** Ships are drawn 1.6 times life size, like every other aircraft in the game, so they read from the cockpit. */
const SCALE = 1.6;
export interface GroupSpec { id: string; name: string; side: "hostile" | "friendly"; lat: number; lon: number; heading: number }
/** Stations in open water around Britain; each group holds within about 15 km of its station, chosen afresh every session. */
const STATIONS: GroupSpec[] = [
  { id: "red-channel", name: "RED FLEET · ADMIRAL KUZNETSOV", side: "hostile", lat: 50.2, lon: 0.3, heading: 250 },
  { id: "blue-lyme", name: "HMS QUEEN ELIZABETH", side: "friendly", lat: 50.35, lon: -2.75, heading: 80 },
  { id: "red-north", name: "RED FLEET · PYOTR VELIKIY", side: "hostile", lat: 53.4, lon: 2.6, heading: 200 },
  { id: "blue-west", name: "HMS PRINCE OF WALES", side: "friendly", lat: 49.6, lon: -5.6, heading: 35 },
];
type Kind = "carrier" | "destroyer" | "support" | "submarine";
const SHIPS: Record<Kind, { label: string; hp: number; score: number; half: [number, number, number]; armed: boolean }> = {
  carrier: { label: "AIRCRAFT CARRIER", hp: 45, score: 5000, half: [38, 22, 150], armed: true },
  destroyer: { label: "DESTROYER", hp: 15, score: 1500, half: [10, 16, 78], armed: true },
  support: { label: "SUPPORT SHIP", hp: 12, score: 800, half: [13, 14, 95], armed: false },
  submarine: { label: "SUBMARINE", hp: 9, score: 1200, half: [6, 7, 55], armed: true },
};
/** Formation in metres: right of track, ahead of the carrier. */
const FORMATION: [Kind, number, number][] = [["carrier", 0, 0], ["destroyer", -1400, 1600], ["destroyer", 1500, 1300], ["destroyer", 300, -2100], ["support", -900, -1500], ["submarine", 1100, 2900]];

/** Ski-jump at the bow of a carrier: metres of rise at `ahead` metres from the middle of the ship. */
const ramp = (ahead: number) => 5.5 * Math.min(1, Math.max(0, (ahead - 112) / 38)) ** 2;
function vessel(kind: Kind, side: GroupSpec["side"], jet: AircraftType) {
  const g = new T.Group(), red = side === "hostile", base = red ? 0x565e66 : 0x838c94, dim = red ? 0x3a4047 : 0x636b73;
  const plate = finish(Finish.Hull, base, 0.62, 0.1), house = finish(Finish.Cabin, base, 0.6, 0.08), grey = finish(Finish.Plain, base, 0.6, 0.1), dark = finish(Finish.Plain, dim, 0.6, 0.15), black = finish(Finish.Plain, 0x16181a, 0.75, 0.1),
    deck = finish(Finish.Deck, red ? 0x4a3a35 : 0x43494e, 0.92, 0), flight = finish(Finish.FlightDeck, red ? 0x34383b : 0x3c4145, 0.94, 0), white = finish(Finish.Plain, 0xd6d9da, 0.45, 0.05), glass = finish(Finish.Glass, 0x0d1418, 0.08, 0.2), orange = finish(Finish.Plain, 0xc2501a, 0.6, 0);
  const put = (geometry: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) => { const b = new T.Mesh(geometry, m); b.position.set(x, y, z); g.add(b); return b; };
  const box = (w: number, h: number, l: number, m: T.Material, x: number, y: number, z: number) => put(new T.BoxGeometry(w, h, l), m, x, y, z);
  const pole = (r: number, h: number, x: number, y: number, z: number, m: T.Material = dark) => put(new T.CylinderGeometry(r * 0.6, r, h, 8), m, x, y, z);
  /** Deckhouse with sides leaning in, as warships have: base centre, size, and how far the top is drawn in. */
  const tower = (w: number, h: number, l: number, x: number, y: number, z: number, lean = 0.12, m: T.Material = house) => { const b = new T.CylinderGeometry(Math.SQRT1_2 * (1 - lean), Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).toNonIndexed(); b.computeVertexNormals(); b.scale(w, h, l); return put(b, m, x, y + h / 2, z); };
  const dish = (r: number, x: number, y: number, z: number, m: T.Material = white) => put(new T.SphereGeometry(r, 16, 12), m, x, y, z);
  /** Close-in gun: a drum, a white dome and its barrels. */
  const ciws = (x: number, y: number, z: number, aft = 1) => { pole(1.1, 1.6, x, y + 0.8, z, grey); dish(0.95, x, y + 2.6, z); put(new T.CylinderGeometry(0.16, 0.16, 2.6, 6).rotateX(Math.PI / 2), black, x, y + 2, z + aft * 1.6); };
  const boat = (x: number, y: number, z: number) => put(new T.CapsuleGeometry(1.1, 6, 4, 8).rotateX(Math.PI / 2), orange, x, y, z);
  /** Guard rails and whip aerials along a deck edge. */
  const rails = (half: number, y: number, from: number, to: number) => { for (const s of [1, -1]) { box(0.08, 0.08, to - from, grey, s * half, y + 1.1, (from + to) / 2); for (let z = from; z <= to; z += 5) box(0.08, 1.1, 0.08, grey, s * half, y + 0.55, z); } };
  if (kind === "carrier") {
    const h = shipHull(292, 42, 17, 0, 0.86, 0.34); put(h.side, plate);
    // Flight deck with the angled strip overhanging to port, and a ski-jump at the bow.
    const outline: [number, number][] = [[-13, -150], [13, -150], [22, -118], [36, -60], [37, 62], [25, 150], [-24, 150], [-38, 72], [-38, -40], [-22, -112]], plan = new T.Shape(outline.map(([x, z]) => new T.Vector2(x, -z)));
    const top = new T.ExtrudeGeometry(plan, { depth: 2.6, bevelEnabled: false }); top.rotateX(-Math.PI / 2); top.translate(0, 17.4, 0);
    const bow: [number, number, number][] = []; for (let i = 0; i <= 10; i++) { const z = -112 - i * 3.9, half = z > -118 ? 22 : 22 - (9 * (-118 - z)) / 32; bow.push([half, 20.02 + ramp(-z), z]); }
    const p: number[] = [], index: number[] = []; for (const [x, y, z] of bow) p.push(-x, y, z, x, y, z, -x, 17.4, z, x, 17.4, z);
    for (let i = 0; i < 10; i++) { const a = i * 4, b = a + 4; index.push(a, a + 1, b, a + 1, b + 1, b, a, b, a + 2, b, b + 2, a + 2, a + 1, a + 3, b + 1, b + 1, a + 3, b + 3); } index.push(40, 41, 42, 41, 43, 42);
    const lip = new T.BufferGeometry(); lip.setAttribute("position", new T.Float32BufferAttribute(p, 3)); lip.setIndex(index); const jump = lip.toNonIndexed(); jump.computeVertexNormals();
    put(top, flight); put(jump, flight);
    // Hangar openings, sponsons and galleries under the deck edge.
    for (const z of [-34, 46]) { box(0.6, 8, 19, black, 21.6, 11, z); box(13, 1, 17, flight, 30, 20.1, z).name = "lift"; }
    for (const s of [1, -1]) { box(3, 2.6, 190, dark, s * 21, 15.4, 8); for (const z of [-92, -20, 70, 118]) { box(7, 2, 11, grey, s * 23, 13.4, z); ciws(s * 25, 14.4, z); } for (let i = 0; i < 5; i++) boat(s * 21.8, 11.4, -70 + i * 26); }
    // Islands: the hostile ship has one long block with a funnel, the friendly one two separate towers.
    if (red) {
      tower(13, 14, 52, 29, 20, 12, 0.06); tower(11.5, 10, 34, 29, 34, 8, 0.12); tower(9, 5, 15, 29, 44, 2, 0.1); box(11.8, 1.3, 13, glass, 29, 46.6, 1.2); tower(8.5, 11, 13, 29, 44, 20, 0.22, dark); box(6, 0.6, 9, black, 29, 55.1, 20);
      put(new T.CylinderGeometry(4.4, 4.8, 7, 20), white, 29, 52.5, 3); pole(0.9, 20, 29, 65, 3); for (const y of [60, 65, 70]) box(9 - (y - 60) * 0.5, 0.35, 0.5, dark, 29, y, 3); for (const s of [1, -1]) for (const z of [-12, 32]) box(0.5, 5, 6, white, 29 + s * 6.6, 38, z);
    } else for (const z of [-14, 40]) {
      tower(12, 13, 26, 29.5, 20, z, 0.1); tower(9.5, 8, 17, 29.5, 33, z, 0.16); box(10.6, 1.4, 14, glass, 29.5, 39.6, z - 1.6); tower(6, 9, 7, 29.5, 41, z + 2, 0.3, grey); if (z < 0) { put(new T.CylinderGeometry(3.6, 3.8, 2.2, 20), dark, 29.5, 51, z + 2); } else dish(2.9, 29.5, 52, z + 2);
      pole(0.7, 16, 29.5, 58, z + 2); for (const y of [55, 59]) box(7, 0.3, 0.4, dark, 29.5, y, z + 2); box(3.6, 6, 5, black, 29.5, 43, z + 9);
    }
    // Aircraft and tractors parked to starboard, clear of the centre line that jets and the player land on.
    const park = (x: number, z: number, yaw: number) => { const j = new T.Group(), craft = buildAircraft(jet); for (const flame of craft.userData.engines as T.Sprite[]) flame.removeFromParent(); j.add(craft); j.scale.setScalar(1000 / 3.2 * 1.25); j.position.set(x, 21.5, z); j.rotation.y = yaw; g.add(j); };
    for (let i = 0; i < 5; i++) park(24, -98 + i * 15, 0.85); for (let i = 0; i < 4; i++) park(26, 78 + i * 15, 0.7);
    for (const [x, z] of [[17, 62], [18, -28], [14, 100]]) { box(1.8, 1.2, 3.4, finish(Finish.Plain, 0xc9a21c, 0.6, 0), x, 20.8, z); }
    rails(37.6, 20, -36, 60);
  } else if (kind === "destroyer") {
    const L = 156, h = shipHull(L, 19.5, 7.6, 3.6, 0.88, 0.42), y = (z: number) => h.deckAt(z); put(h.side, plate); put(h.deck, deck);
    // Main gun, vertical launch cells, bridge block with fixed radar faces, funnels, hangar and helicopter deck.
    put(new T.SphereGeometry(2.7, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.95, 1.25), grey, 0, y(-52), -52); put(new T.CylinderGeometry(0.22, 0.3, 8, 8).rotateX(Math.PI / 2 + 0.08), dark, 0, y(-52) + 1.7, -58);
    box(9, 0.8, 11, dark, 0, y(-40) + 0.3, -40); for (let i = 0; i < 4; i++) for (let k = 0; k < 6; k++) box(1.5, 0.12, 1.3, black, -3 + i * 2, y(-40) + 0.76, -44.5 + k * 1.75);
    tower(17, 7, 34, 0, 7.4, -14, 0.09); tower(14.5, 7.5, 20, 0, 14.4, -18, 0.18); box(13.2, 1.3, 11.5, glass, 0, 19.7, -20.5); tower(9, 5, 11, 0, 21.9, -16, 0.2, grey);
    for (const s of [1, -1]) for (const z of [-23, -9]) { const face = box(3.6, 3.6, 0.3, finish(Finish.Plain, 0x9a9e98, 0.7, 0), s * 5.7, 17.4, z); face.rotation.y = s * (z < -15 ? -0.8 : 0.8) + (z < -15 ? Math.PI : 0); }
    tower(5, 13, 6, 0, 26.5, -15, 0.55, grey); pole(0.5, 12, 0, 44, -15); for (const yy of [39, 43, 46]) box(8 - (yy - 39) * 0.6, 0.25, 0.4, dark, 0, yy, -15); dish(1.6, 0, 41, -15); dish(1.3, 4.6, 24, -8); dish(1.3, -4.6, 24, -8);
    for (const z of [8, 27]) { tower(8.5, 8.5, 9.5, 0, 7.5 + 4, z, 0.25, grey); box(4.6, 1.1, 5, black, 0, 20.4, z); } tower(14, 4.4, 34, 0, 7.4, 17, 0.06); tower(15, 7, 17, 0, 7.4, 42, 0.05); box(11, 5, 0.3, black, 0, 10.1, 50.6);
    box(17, 0.15, 25, finish(Finish.Deck, 0x34393d, 0.95, 0), 0, y(64) + 0.06, 64); put(new T.RingGeometry(5, 5.45, 40).rotateX(-Math.PI / 2), white, 0, y(64) + 0.2, 64); box(0.4, 0.06, 20, white, 0, y(64) + 0.17, 64);
    ciws(0, 14.4, 40); ciws(0, y(-30), -31.5, -1); for (const s of [1, -1]) { boat(s * 8.2, 12.4, 12); for (let k = 0; k < 2; k++) { const tube = put(new T.CylinderGeometry(0.42, 0.42, 6, 10).rotateX(Math.PI / 2 - 0.25), dark, s * 3.4, 13.4, 16 + k * 1.2); tube.rotation.y = s * 0.9; } }
    rails(8.6, 7.6, 2, 74); rails(7, y(-60), -58, -36); box(0.12, 0.12, 24, dark, 0, 34, 2).rotation.x = -0.25;
    if (red) box(4, 0.06, 6, finish(Finish.Plain, 0xa3222a, 0.8, 0), 0, y(64) + 0.18, 73);
  } else if (kind === "support") {
    const L = 190, h = shipHull(L, 26, 10, 3.4, 0.9, 0.3), y = (z: number) => h.deckAt(z); put(h.side, plate); put(h.deck, deck);
    // Bridge aft, cranes and replenishment gantries over the tank deck, helicopter deck at the stern.
    tower(22, 9, 36, 0, 10, 48, 0.05); tower(20, 8, 24, 0, 19, 46, 0.08); tower(18, 5, 13, 0, 27, 41, 0.08); box(18.6, 1.5, 11.5, glass, 0, 29.6, 39.8); tower(7, 10, 8, 0, 27, 56, 0.2, dark); box(4.6, 0.8, 5, black, 0, 37.2, 56); pole(0.6, 15, 0, 39, 41); box(8, 0.3, 0.4, dark, 0, 42, 41); dish(1.7, 0, 34, 42);
    for (const z of [-56, -30, -4, 18]) { for (const s of [1, -1]) { box(1.3, 19, 1.3, grey, s * 6.5, y(z) + 9.5, z); const arm = box(12, 0.8, 0.9, grey, s * 11, y(z) + 17, z); arm.rotation.z = s * 0.18; } box(14, 1.3, 1.6, grey, 0, y(z) + 18.4, z); }
    for (let k = 0; k < 5; k++) { put(new T.CylinderGeometry(0.4, 0.4, 88, 8).rotateX(Math.PI / 2), k % 2 ? white : dark, -4 + k * 2, y(0) + 1.4, -18); } for (const z of [-44, -18, 8]) { box(18, 1.6, 9, grey, 0, y(z) + 0.8, z); }
    box(22, 0.15, 24, finish(Finish.Deck, 0x34393d, 0.95, 0), 0, y(80) + 0.06, 79); put(new T.RingGeometry(5.4, 5.9, 40).rotateX(-Math.PI / 2), white, 0, y(80) + 0.2, 79); ciws(0, y(-78), -76, -1);
    for (const s of [1, -1]) for (let k = 0; k < 2; k++) boat(s * 11.6, 17.5, 40 + k * 11); rails(12.4, 10, -20, 92);
  } else {
    const skin = finish(Finish.Hull, 0x23272a, 0.7, 0.05), body = fuselage([[0, 0.02, 0], [0.01, 0.42, 0], [0.03, 0.7, 0], [0.07, 0.92, 0], [0.12, 1, 0], [0.7, 1, 0], [0.82, 0.82, 0.3], [0.92, 0.5, 0.8], [1, 0.08, 1.2]], 112, 11.4, 11, 28);
    put(body, skin, 0, -1.4, 0); const sail = aerofoil([[0, -21], [8.4, -18.6], [8.4, -7.4], [0, -4.6]], 0.26); sail.rotateZ(Math.PI / 2); put(sail, skin, 0, 3, 0); for (const s of [1, -1] as const) put(aerofoil([[0, -15.5], [7.6, -14], [7.6, -11.8], [0, -11.4]], 0.09, s), skin, 0, 9, 0);
    const rudder = aerofoil([[0, 40], [7.6, 45], [7.6, 50], [0, 51]], 0.1); rudder.rotateZ(Math.PI / 2); put(rudder, skin, 0, 0.5, 0); for (const [x, z, t] of [[0.3, -15, 8], [-0.2, -13, 6], [0.1, -11, 9.5]]) pole(0.18, t, x, 11 + t / 2, z, dark); box(3.4, 0.1, 40, finish(Finish.Deck, 0x1c1f21, 0.95, 0), 0, 4.08, 14);
  }
  bake(g, `ship-${kind}-${side}`); g.scale.setScalar(0.001 * SCALE);
  return g;
}

interface Ship { kind: Kind; dir: T.Vector3; drone: Drone; model: T.Group; alive: boolean; sink: number; gun: number; burst: number }
interface Jet { model: T.Group; phase: number }
export interface Group { spec: GroupSpec; ships: Ship[]; centre: T.Vector3; east: T.Vector3; north: T.Vector3; forward: T.Vector3; p: T.Vector3; lock: number; reload: number; jets: Jet[]; distance: number }

/** Carrier circuit in deck metres [right, up, ahead] at `t` seconds into the 146 s loop: catapult, climb, downwind, final, trap. */
function circuit(t: number): [number, number, number] {
  const speed = 90, r = 600, top = 140 + speed * 20, down = (top + 1800) / speed, arc = (Math.PI * r) / speed;
  if (t < 6) { const ahead = -60 + 200 * (t / 6) ** 2; return [0, 21.6 + ramp(ahead), ahead]; }
  t -= 6; if (t < 20) return [0, 21.6 + ramp(140) + t * (14 - ramp(140) / 20), 140 + speed * t];
  t -= 20; if (t < arc) { const a = (t / arc) * Math.PI; return [-r + r * Math.cos(a), 301.6, top + r * Math.sin(a)]; }
  t -= arc; if (t < down) return [-2 * r, 301.6, top - speed * t];
  t -= down; if (t < arc) { const a = (t / arc) * Math.PI; return [-r - r * Math.cos(a), 301.6 - 180 * (t / arc), -1800 - r * Math.sin(a)]; }
  t -= arc; if (t < 24) { const k = t / 24; return [0, 121.6 - 100 * k, -1800 + 1700 * k]; }
  t -= 24; if (t < 3) { const k = t / 3; return [0, 21.6, -100 + 80 * (2 * k - k * k)]; }
  return [0, 21.6, -20];
}
const CIRCUIT = 146;

export class Fleets {
  group = new T.Group(); groups: Group[] = []; private serial = 950000; private seed = 91177;
  private rand = () => { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; };
  constructor() {
    this.group.name = "Carrier groups";
    for (const station of STATIONS) {
      const spec = { ...station, lat: station.lat + (Math.random() - 0.5) * 0.2, lon: station.lon + (Math.random() - 0.5) * 0.3, heading: station.heading + (Math.random() - 0.5) * 60 };
      const centre = new T.Vector3(...latLonToDir(spec.lat, spec.lon)), east = new T.Vector3(0, 1, 0).cross(centre).normalize(), north = centre.clone().cross(east), h = (spec.heading * Math.PI) / 180;
      const forward = north.clone().multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h)), right = forward.clone().cross(centre), jet: AircraftType = spec.side === "hostile" ? "su27" : "f35";
      const group: Group = { spec, ships: [], centre, east, north, forward, p: new T.Vector3(), lock: 0, reload: 3, jets: [], distance: 1e9 };
      for (const [kind, x, z] of FORMATION) {
        const info = SHIPS[kind], dir = centre.clone().addScaledVector(right, x / 1000 / R).addScaledVector(forward, z / 1000 / R).normalize(), model = vessel(kind, spec.side, jet);
        const ship: Ship = { kind, dir, model, alive: true, sink: 0, gun: 0, burst: 0,
          drone: { id: ++this.serial, ground: true, external: true, name: `${spec.side === "hostile" ? "HOSTILE" : "FRIENDLY"} ${info.label}`, radius: (info.half[2] * SCALE) / 1000, score: info.score, p: new T.Vector3(), v: new T.Vector3(), hp: info.hp, maxHp: info.hp, phase: 0,
            collisionBox: { right: new T.Vector3(), up: new T.Vector3(), forward: new T.Vector3(), half: new T.Vector3(info.half[0], info.half[1], info.half[2]).multiplyScalar(0.001 * SCALE) } } };
        ship.drone.destroy = () => { ship.alive = false; };
        group.ships.push(ship); this.group.add(model);
      }
      for (let i = 0; i < 3; i++) { const model = new T.Group(); model.add(buildAircraft(jet)); model.scale.setScalar(1.6); this.group.add(model); group.jets.push({ model, phase: (i * CIRCUIT) / 3 }); }
      this.groups.push(group);
    }
  }
  /** Hostile ships still afloat, as targets for the player's weapons. */
  get targets() { return this.groups.flatMap((g) => (g.spec.side === "hostile" ? g.ships.filter((s) => s.alive).map((s) => s.drone) : [])); }
  /** Flight decks as terrain: a carrier that is afloat can be landed on. */
  decks() { return this.groups.filter((g) => g.ships[0].alive).map((g) => ({ lat: g.spec.lat, lon: g.spec.lon, heading: g.spec.heading, halfLength: FLEET.deckLength, halfWidth: FLEET.deckWidth, height: FLEET.deck })); }
  get contacts(): RadarContact[] { return this.groups.flatMap((g) => g.distance > 250 ? [] : g.ships.filter((s) => s.alive).map((s) => ({ id: "ship-" + s.drone.id, name: s.drone.name!, kind: "ground" as const, p: s.drone.p, v: s.drone.v, detail: g.spec.name + (g.spec.side === "hostile" ? ` · engages inside ${FLEET.engage} km` : " · cleared to land"), targetId: g.spec.side === "hostile" ? s.drone.id : undefined }))); }
  locks() { return this.groups.filter((g) => g.lock > 0.3).map((g) => ({ p: g.p, name: "CARRIER GROUP", ground: true })); }
  /** A nuclear burst sinks everything inside `radius` km of `centre`. Returns how many ships went down. */
  nuked(centre: T.Vector3, radius: number) {
    let sunk = 0;
    for (const g of this.groups) for (const s of g.ships) if (s.alive && s.drone.p.distanceTo(centre) < radius) { s.alive = false; s.drone.hp = 0; sunk++; }
    return sunk;
  }
  update(dt: number, time: number, ship: T.Vector3, shipV: T.Vector3, altitude: number, flying: boolean, combat: Combat) {
    const spin = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), (time / EARTH.rotation) * Math.PI * 2);
    const place = (dir: T.Vector3, h = 0) => new T.Vector3(...bodyToInertial(dir.clone().multiplyScalar(R + h / 1000).toArray() as V, time, EARTH.rotation));
    for (const g of this.groups) {
      g.p.copy(place(g.centre)); g.distance = g.p.distanceTo(ship);
      const near = g.distance < 120;
      for (const s of g.ships) s.model.visible = near && s.sink < 60;
      for (const j of g.jets) j.model.visible = near && g.ships[0].alive;
      if (!near) { g.lock = 0; for (const s of g.ships) s.drone.p.copy(g.p); continue; }
      const up = g.p.clone().normalize(), forward = g.forward.clone().applyQuaternion(spin), right = forward.clone().cross(up), attitude = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, forward.clone().negate()));
      for (const s of g.ships) {
        if (!s.alive) s.sink = Math.min(60, s.sink + dt * 2.2);
        const p = place(s.dir, -s.sink * 0.6); s.drone.p.copy(p); s.drone.v.copy(airVelocity(p));
        const box = s.drone.collisionBox!; box.right.copy(right); box.up.copy(up); box.forward.copy(forward);
        s.model.position.copy(p).sub(ship); s.model.quaternion.copy(attitude);
        // A stricken ship lists and settles by the stern.
        if (s.sink > 0) s.model.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(Math.min(0.35, s.sink * 0.012), 0, Math.min(0.5, s.sink * 0.02))));
      }
      // Air operations: three jets fly the launch and recovery circuit, spaced a third of a lap apart.
      if (g.ships[0].alive) for (const j of g.jets) {
        const t = (time + j.phase) % CIRCUIT, a = circuit(t), b = circuit(Math.min(CIRCUIT, t + 0.2)), at = (c: [number, number, number]) => g.p.clone().addScaledVector(right, (c[0] * SCALE) / 1000).addScaledVector(up, (c[1] * SCALE) / 1000).addScaledVector(forward, (c[2] * SCALE) / 1000);
        const here = at(a), ahead = at(b).sub(here); j.model.position.copy(here).sub(ship);
        const f = ahead.lengthSq() > 1e-12 ? ahead.normalize() : forward, r = f.clone().cross(up).normalize(), bank = a[0] !== 0 && Math.abs(a[0] + 1200) > 1 && a[1] > 100 ? -0.6 : 0;
        j.model.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(r, r.clone().cross(f), f.clone().negate())).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), bank));
      }
      if (g.spec.side !== "hostile") continue;
      const armed = g.ships.filter((s) => s.alive && SHIPS[s.kind].armed);
      const air = shipV.clone().sub(airVelocity(ship)).length();
      const tracking = flying && armed.length > 0 && combat.active && combat.allowEngage && !combat.completed && g.distance < FLEET.engage && altitude > FLEET.floor && air < FLEET.fast && lineOfSight(g.p.clone().addScaledVector(up, 0.04), ship);
      g.lock = tracking ? g.lock + dt : Math.max(0, g.lock - dt * 2); g.reload = Math.max(0, g.reload - dt);
      const aloft = combat.incoming.filter((m) => m.name === "NAVAL SAM").length;
      if (tracking && g.lock > FLEET.lockTime && g.reload === 0 && aloft < FLEET.salvo) {
        const from = armed[Math.floor(this.rand() * armed.length)].drone.p, launch = up.clone().multiplyScalar(0.9).add(ship.clone().sub(from).normalize()).normalize();
        combat.incoming.push({ p: from.clone().addScaledVector(up, 0.03), v: airVelocity(from).addScaledVector(launch, 0.3), age: 0, life: 50, weapon: "missile", damage: FLEET.damage, turn: 0.55, accel: 0.6, maxSpeed: 1.7, owner: armed[0].drone.id, name: "NAVAL SAM" });
        g.reload = FLEET.reload / armed.length; combat.event?.("enemyGun", from);
      }
      // Close-in guns: each armed ship walks bursts onto anything above the wave tops inside 3 km.
      if (flying && combat.active && !combat.completed && altitude > FLEET.floor) for (const s of armed) {
        const toPlayer = ship.clone().sub(s.drone.p), d = toPlayer.length(); s.gun = Math.max(0, s.gun - dt);
        if (d > FLEET.guns || s.gun > 0) continue;
        if (!s.burst) s.burst = 8; s.burst--; s.gun = s.burst ? 0.07 : 0.9 + this.rand() * 0.6;
        const aim = toPlayer.addScaledVector(shipV.clone().sub(s.drone.v), d / 1.3).normalize().add(new T.Vector3(this.rand() - 0.5, this.rand() - 0.5, this.rand() - 0.5).multiplyScalar(0.035)).normalize();
        combat.incoming.push({ p: s.drone.p.clone().addScaledVector(up, 0.025), v: s.drone.v.clone().addScaledVector(aim, 1.3), life: 3, age: 0, weapon: "gun", damage: 5, owner: s.drone.id }); combat.event?.("enemyGun", s.drone.p);
      }
    }
  }
}
