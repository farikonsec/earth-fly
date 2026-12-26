import * as T from "three";
import { aerofoil, bake, finish, Finish, fuselage } from "./military";

/** Recognisable low-poly silhouettes. Plan shapes are in metres, nose toward -Z; the result is in kilometres. */
export type AircraftType = "f22" | "f35" | "f16" | "f18" | "mig29" | "su27" | "typhoon" | "gripen" | "harrier" | "jumbo" | "helicopter" | "f15" | "b52" | "b2" | "c17" | "kc135" | "e3";
type Plan = [number, number][]; // (x outboard, z aft) for one side, root leading edge first
interface Spec {
  name: string; length: number; width: number; height: number; colour: number; trim: number;
  wing: Plan; wingY?: number; dihedral?: number; stab?: Plan; stabDihedral?: number; canard?: Plan;
  fins: 0 | 1 | 2; finCant?: number; fin: Plan; finZ: number; finSpread?: number;
  engines: number; spread?: number; nozzleZ: number; canopyZ: number; canopy?: [number, number, number];
  intakes?: "side" | "chin" | "cheek"; sting?: boolean; pods?: number; scale: number;
  /** Large aircraft: engine pod centres (one side, mirrored), twin pods for the B-52, tailplane height for T-tails. */
  podAt?: [number, number, number][]; twinPods?: boolean; podR?: number; stabY?: number;
  /** Special shapes: B-2 flying wing (no fuselage spindle), E-3 rotodome, tanker boom. */
  flyingWing?: boolean; rotodome?: boolean; boom?: boolean;
  /** Combat character: load limit in g, hit points, score, hit radius in km, and an optional top speed in km/s. */
  /** Published top speed as a Mach number at altitude; the energy model and transonic drag decide what is reachable lower down. */
  mach?: number;
  g: number; hp: number; score: number; radius: number; cap?: number; role: "fighter" | "scout" | "heavy" | "helicopter";
  /** Point-mass aerodynamics from public figures: wing loading kg/m², thrust-to-weight with afterburner, CLmax, zero-lift drag, induced-drag factor. Absent for the helicopter. */
  aero?: Aero;
}
export interface Aero { wl: number; tw: number; clmax: number; cd0: number; k: number }
export const AIRCRAFT: Record<AircraftType, Spec> = {
  f22: { name: "F-22 RAPTOR", mach: 2.25, length: 18.9, width: 3.4, height: 1.7, colour: 0x7c8590, trim: 0x565e68, wing: [[1.6, -3.2], [6.8, 3.4], [6.8, 4.8], [1.6, 6.2]], stab: [[1.5, 5.8], [4.3, 8.2], [4.3, 9.4], [1.5, 9.2]], fins: 2, finCant: 28, fin: [[0, 3.2], [2.6, 6.6], [2.6, 8.2], [0, 7.6]], finZ: 0, finSpread: 1.9, engines: 2, spread: 1.1, nozzleZ: 8.6, canopyZ: -4.4, intakes: "cheek", scale: 3.2, g: 9, hp: 4, score: 200, radius: 0.08, role: "fighter", aero: { wl: 375, tw: 1.09, clmax: 1.6, cd0: 0.019, k: 0.13 } },
  f35: { name: "F-35 LIGHTNING", mach: 1.6, length: 15.7, width: 3.2, height: 1.9, colour: 0x6f7780, trim: 0x4c535b, wing: [[1.5, -1.8], [5.3, 2.6], [5.3, 3.8], [1.5, 4.6]], stab: [[1.4, 4.4], [3.6, 6.4], [3.6, 7.4], [1.4, 7.4]], fins: 2, finCant: 20, fin: [[0, 2.6], [2.3, 5.4], [2.3, 6.8], [0, 6.2]], finZ: 0, finSpread: 1.7, engines: 1, nozzleZ: 7.2, canopyZ: -3.4, intakes: "cheek", scale: 3.2, g: 8.5, hp: 4, score: 180, radius: 0.075, role: "fighter", aero: { wl: 526, tw: 0.87, clmax: 1.5, cd0: 0.022, k: 0.14 } },
  f16: { name: "F-16 VIPER", mach: 2.0, length: 15, width: 1.7, height: 1.9, colour: 0x8a929b, trim: 0x5a626b, wing: [[0.9, -1.2], [4.7, 2.3], [4.7, 3.4], [0.9, 3.6]], stab: [[0.8, 4.6], [2.9, 6.2], [2.9, 7], [0.8, 7]], stabDihedral: -8, fins: 1, fin: [[0, 2.8], [3.1, 6.2], [3.1, 7.4], [0, 7.2]], finZ: 0, engines: 1, nozzleZ: 7.1, canopyZ: -3.6, canopy: [0.55, 0.75, 2.2], intakes: "chin", scale: 3.2, g: 9, hp: 2, score: 150, radius: 0.07, role: "scout", aero: { wl: 431, tw: 1.1, clmax: 1.55, cd0: 0.02, k: 0.12 } },
  f18: { name: "F/A-18 HORNET", mach: 1.8, length: 17.1, width: 2.4, height: 1.9, colour: 0x8f979f, trim: 0x636b73, wing: [[1.2, -0.6], [5.7, 1.4], [5.7, 3], [1.2, 3.6]], stab: [[1.1, 5.2], [3.5, 6.8], [3.5, 7.8], [1.1, 7.8]], fins: 2, finCant: 20, fin: [[0, 1.6], [2.9, 4.4], [2.9, 5.6], [0, 5.4]], finZ: 0, finSpread: 1.3, engines: 2, spread: 0.75, nozzleZ: 8, canopyZ: -4.2, intakes: "side", scale: 3.2, g: 7.5, hp: 3, score: 130, radius: 0.075, role: "fighter", aero: { wl: 453, tw: 0.96, clmax: 1.7, cd0: 0.024, k: 0.13 } },
  mig29: { name: "MiG-29 FULCRUM", mach: 2.25, length: 17.3, width: 2.8, height: 1.6, colour: 0x7f8a82, trim: 0x55605a, wing: [[1.6, -1.6], [5.6, 2.4], [5.6, 3.6], [1.6, 4.2]], stab: [[1.6, 5], [3.8, 6.8], [3.8, 7.8], [1.6, 7.6]], fins: 2, finCant: 6, fin: [[0, 2.8], [3, 5.6], [3, 6.8], [0, 6.8]], finZ: 0, finSpread: 1.6, engines: 2, spread: 1.15, nozzleZ: 8.2, canopyZ: -4.3, intakes: "side", scale: 3.2, g: 9, hp: 3, score: 140, radius: 0.075, role: "fighter", aero: { wl: 395, tw: 1.09, clmax: 1.6, cd0: 0.023, k: 0.13 } },
  su27: { name: "Su-27 FLANKER", mach: 2.35, length: 21.9, width: 3.4, height: 1.8, colour: 0x6f8aa8, trim: 0x4a6384, wing: [[1.8, -2.4], [7.3, 2.8], [7.3, 4.4], [1.8, 5.2]], stab: [[1.8, 6.2], [4.9, 8.4], [4.9, 9.6], [1.8, 9.4]], fins: 2, finCant: 2, fin: [[0, 3.6], [3.6, 6.8], [3.6, 8.4], [0, 8.4]], finZ: 0, finSpread: 2.1, engines: 2, spread: 1.35, nozzleZ: 9.6, canopyZ: -5.6, intakes: "side", sting: true, scale: 3.2, g: 9, hp: 5, score: 220, radius: 0.085, role: "fighter", aero: { wl: 377, tw: 1.07, clmax: 1.65, cd0: 0.021, k: 0.12 } },
  typhoon: { name: "TYPHOON", mach: 2.0, length: 16, width: 2.3, height: 1.8, colour: 0x9aa2a8, trim: 0x6d757b, wing: [[1.1, -2.6], [5.5, 4.4], [5.5, 5.2], [1.1, 5.6]], canard: [[0.9, -5.6], [2.6, -4.3], [2.6, -3.7], [0.9, -4]], fins: 1, fin: [[0, 1.6], [3.4, 5.6], [3.4, 6.8], [0, 6.6]], finZ: 0, engines: 2, spread: 0.6, nozzleZ: 7.6, canopyZ: -4, intakes: "chin", scale: 3.2, g: 9, hp: 3, score: 160, radius: 0.075, role: "fighter", aero: { wl: 312, tw: 1.15, clmax: 1.5, cd0: 0.02, k: 0.15 } },
  gripen: { name: "SAAB GRIPEN", mach: 2.0, length: 14.1, width: 1.8, height: 1.7, colour: 0x969ea4, trim: 0x687076, wing: [[0.9, -1.8], [4.2, 3.6], [4.2, 4.3], [0.9, 4.6]], canard: [[0.8, -3.6], [2.3, -2.6], [2.3, -2.1], [0.8, -2.2]], fins: 1, fin: [[0, 1.8], [2.9, 5.2], [2.9, 6.2], [0, 6]], finZ: 0, engines: 1, nozzleZ: 6.8, canopyZ: -3.6, intakes: "side", scale: 3.2, g: 9, hp: 2, score: 150, radius: 0.07, role: "scout", aero: { wl: 283, tw: 0.97, clmax: 1.45, cd0: 0.021, k: 0.16 } },
  harrier: { name: "HARRIER", mach: 0.9, length: 14.3, width: 2.2, height: 2.2, colour: 0x5d666b, trim: 0x3f474c, wing: [[0.9, -1.4], [4.6, 1.4], [4.6, 2.4], [0.9, 2.6]], wingY: 0.9, dihedral: -11, stab: [[0.7, 4.6], [2.3, 5.8], [2.3, 6.5], [0.7, 6.4]], stabDihedral: -14, fins: 1, fin: [[0, 2.6], [2.9, 5.6], [2.9, 6.6], [0, 6.6]], finZ: 0, engines: 1, nozzleZ: 6.6, canopyZ: -4, canopy: [0.6, 0.8, 1.9], intakes: "side", scale: 3.2, g: 6.5, hp: 2, score: 120, radius: 0.07, cap: 0.3, role: "scout", aero: { wl: 460, tw: 1.0, clmax: 1.4, cd0: 0.03, k: 0.11 } },
  jumbo: { name: "747 JUMBO", mach: 0.86, length: 70.6, width: 6.5, height: 7.4, colour: 0xe6e9ec, trim: 0x2f5fa8, wing: [[3, -8], [32, 12], [32, 15], [3, 7]], wingY: -1.6, dihedral: 6, stab: [[2.4, 24], [11, 31], [11, 33.5], [2.4, 31]], stabDihedral: 6, fins: 1, fin: [[0, 21], [10.5, 31], [10.5, 34], [0, 33]], finZ: 0, engines: 0, pods: 4, nozzleZ: 33, canopyZ: -29, canopy: [2.6, 1.9, 8], scale: 1.9, g: 2.5, hp: 14, score: 600, radius: 0.16, role: "heavy", aero: { wl: 650, tw: 0.25, clmax: 1.3, cd0: 0.017, k: 0.045 } },
  helicopter: { name: "ATTACK HELICOPTER", mach: 0.25, length: 15, width: 1.6, height: 2.2, colour: 0x4d5645, trim: 0x33392d, wing: [[0.7, -1.2], [2.6, -0.6], [2.6, 0.5], [0.7, 0.6]], wingY: -0.2, fins: 1, fin: [[0, 6.2], [2.4, 7.8], [2.4, 8.6], [0, 8.4]], finZ: 0, engines: 0, nozzleZ: 2, canopyZ: -3.2, canopy: [0.65, 0.95, 2.6], scale: 3.4, g: 3, hp: 4, score: 170, radius: 0.075, cap: 0.085, role: "helicopter" },
  // US aircraft at real dimensions (metres); big types use the airliner's 1.9 visibility scale, fighters 3.2.
  f15: { name: "F-15E STRIKE EAGLE", mach: 2.5, length: 19.4, width: 3, height: 2.2, colour: 0x5f6469, trim: 0x45494d, wing: [[1.6, -1.5], [6.5, 3.2], [6.5, 4.8], [1.6, 5.6]], stab: [[1.6, 6.6], [4.3, 8.6], [4.3, 9.6], [1.6, 9.6]], fins: 2, finCant: 2, finSpread: 1.6, fin: [[0, 4.4], [3.2, 7.6], [3.2, 9], [0, 9.2]], finZ: 0, engines: 2, spread: 0.85, nozzleZ: 9.4, canopyZ: -4.6, canopy: [0.6, 0.8, 2.6], intakes: "side", scale: 3.2, g: 9, hp: 3, score: 200, radius: 0.08, role: "fighter", aero: { wl: 600, tw: 0.93, clmax: 1.4, cd0: 0.022, k: 0.12 } },
  b52: { name: "B-52H STRATOFORTRESS", mach: 0.86, length: 48.5, width: 3.2, height: 4.6, colour: 0x6f7378, trim: 0x55595d, wing: [[2.6, -6], [28.2, 14], [28.2, 16.6], [2.6, 8]], wingY: 1.7, dihedral: -2.5, stab: [[1.4, 17], [8.5, 21.8], [8.5, 23.6], [1.4, 23.4]], fins: 1, fin: [[0, 12.6], [11, 19.5], [11, 23.4], [0, 24]], finZ: 0, engines: 0, podAt: [[8.3, -0.5, -2.6], [15.6, 0.2, 3]], twinPods: true, podR: 0.72, nozzleZ: 24, canopyZ: -19.5, canopy: [1.5, 1.1, 3.2], scale: 1.9, g: 2, hp: 20, score: 900, radius: 0.2, role: "heavy", aero: { wl: 590, tw: 0.31, clmax: 1.2, cd0: 0.019, k: 0.05 } },
  b2: { name: "B-2A SPIRIT", mach: 0.95, length: 21, width: 4, height: 2.6, colour: 0x3b4046, trim: 0x2b2f34, wing: [[0.01, -10.5], [26.2, 6.2], [26.2, 7.3], [17.6, 2.3], [10.4, 8.4], [4.8, 4.7], [0.01, 10.5]], fins: 0, fin: [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]], finZ: 0, engines: 0, nozzleZ: 6, canopyZ: -6.5, canopy: [1.4, 0.8, 2.4], flyingWing: true, scale: 1.9, g: 2.5, hp: 16, score: 1200, radius: 0.18, role: "heavy", aero: { wl: 340, tw: 0.2, clmax: 1.1, cd0: 0.012, k: 0.04 } },
  c17: { name: "C-17A GLOBEMASTER III", mach: 0.77, length: 53, width: 6.9, height: 6.9, colour: 0x6c7177, trim: 0x52575c, wing: [[3, -4], [25.9, 6], [25.9, 9.5], [3, 6.4]], wingY: 2.6, dihedral: -3, stab: [[0.6, 21.5], [9.9, 25.3], [9.9, 27.3], [0.6, 26.8]], stabY: 11.6, fins: 1, fin: [[0, 15.5], [11.5, 21.5], [11.5, 25.8], [0, 26.5]], finZ: 0, engines: 0, podAt: [[8.9, 0.6, -3.4], [15.6, 1.4, -0.7]], podR: 1.15, nozzleZ: 26, canopyZ: -23, canopy: [2.2, 1.4, 3], scale: 1.9, g: 2.5, hp: 16, score: 700, radius: 0.2, role: "heavy", aero: { wl: 750, tw: 0.28, clmax: 1.6, cd0: 0.02, k: 0.05 } },
  kc135: { name: "KC-135R STRATOTANKER", mach: 0.86, length: 41.5, width: 3.6, height: 4.1, colour: 0xb8bdc2, trim: 0x6f757b, wing: [[2.2, -4], [20, 8.5], [20, 10.4], [2.2, 4.8]], wingY: -1.2, dihedral: 6, stab: [[1.2, 15.8], [6.8, 19.4], [6.8, 20.8], [1.2, 20.6]], fins: 1, fin: [[0, 12.8], [8.5, 18.4], [8.5, 21.2], [0, 21]], finZ: 0, engines: 0, podAt: [[7.1, -2.4, -3], [12.9, -1.8, 1]], podR: 0.95, boom: true, nozzleZ: 21, canopyZ: -18, canopy: [1.6, 1.2, 2.6], scale: 1.9, g: 2.5, hp: 12, score: 500, radius: 0.17, role: "heavy", aero: { wl: 600, tw: 0.27, clmax: 1.4, cd0: 0.019, k: 0.05 } },
  e3: { name: "E-3 SENTRY AWACS", mach: 0.8, length: 46.6, width: 3.7, height: 4.2, colour: 0xc9ccd0, trim: 0x7b8086, wing: [[2.3, -4.6], [22.2, 9.3], [22.2, 11.4], [2.3, 5.4]], wingY: -1.2, dihedral: 6, stab: [[1.2, 18], [7.4, 21.8], [7.4, 23.4], [1.2, 23.2]], fins: 1, fin: [[0, 14.6], [9, 20.6], [9, 23.6], [0, 23.4]], finZ: 0, engines: 0, podAt: [[7.8, -2.4, -3.4], [14.1, -1.7, 1.1]], podR: 0.95, rotodome: true, nozzleZ: 23, canopyZ: -20.5, canopy: [1.6, 1.2, 2.6], scale: 1.9, g: 2.5, hp: 12, score: 500, radius: 0.18, role: "heavy", aero: { wl: 650, tw: 0.25, clmax: 1.4, cd0: 0.02, k: 0.05 } },
};
const KM = 0.001;
function glow(stops: [number, string][]) { const canvas = document.createElement("canvas"); canvas.width = canvas.height = 64; const c = canvas.getContext("2d")!, g = c.createRadialGradient(32, 32, 0, 32, 32, 32); for (const [at, colour] of stops) g.addColorStop(at, colour); c.fillStyle = g; c.fillRect(0, 0, 64, 64); const t = new T.CanvasTexture(canvas); t.colorSpace = T.SRGBColorSpace; return t; }
let flame: T.Texture | null = null;

/** Returns a group with userData { hull, engines, rotor }. `hull` flashes on hits; `engines` are the nozzle glows. */
export function buildAircraft(type: AircraftType) {
  const s = AIRCRAFT[type], group = new T.Group(), body = new T.Group(), big = type === "jumbo" || !!s.podAt || !!s.flyingWing;
  const hull = finish(Finish.Airframe, s.colour, s.flyingWing ? 0.72 : 0.52, 0.14), trim = finish(Finish.Airframe, s.trim, 0.56, 0.14), skin = finish(big ? Finish.Airliner : Finish.Fighter, s.colour, 0.5, 0.14),
    glass = finish(Finish.Glass, type === "f22" || type === "f35" || type === "f16" ? 0x2a2112 : 0x0d151b, 0.06, 0.35), steel = finish(Finish.Plain, 0x3a3835, 0.42, 0.85), soot = finish(Finish.Plain, 0x0c0b0b, 0.95, 0), white = finish(Finish.Plain, 0xc9cdd0, 0.5, 0.05);
  const add = (g: T.BufferGeometry, m: T.Material, at?: [number, number, number]) => { const mesh = new T.Mesh(g, m); if (at) mesh.position.set(...at); body.add(mesh); return mesh; };
  const half = s.length / 2;
  const w = s.width, h = s.height, L = s.length;
  if (s.flyingWing) add(new T.SphereGeometry(1, 32, 20).scale(2.6, 1.35, 9.6), skin, [0, 0.25, -1.6]); // B-2: blended centre body, no separate fuselage
  else if (type === "helicopter") add(fuselage([[0, 0.02, 0], [0.03, 0.34, 0], [0.09, 0.62, 0], [0.2, 0.92, 0], [0.34, 1, 0], [0.55, 1, 0], [0.75, 0.82, 0.1], [0.9, 0.5, 0.25], [1, 0.2, 0.35]], L * 0.55, w, h, 20, 0.8), hull, [0, 0, -2.6]);
  // Transport: a round tube with a blunt nose and an upswept tail cone.
  else if (big) add(fuselage([[0, 0.01, 0], [0.006, 0.26, 0], [0.02, 0.5, 0], [0.045, 0.75, 0], [0.08, 0.92, 0], [0.12, 1, 0], [0.4, 1, 0], [0.66, 1, 0], [0.76, 0.9, h * 0.06], [0.86, 0.66, h * 0.17], [0.94, 0.38, h * 0.29], [1, 0.1, h * 0.38]], L, w, h, 32), skin);
  // Fighter: pointed radome, forward fuselage, full-width centre section, then in to the engine bay.
  else add(fuselage([[0, 0.01, 0], [0.02, 0.1, 0], [0.06, 0.24, 0], [0.12, 0.42, 0], [0.2, 0.6, 0], [0.3, 0.8, 0], [0.42, 1, 0], [0.7, 1, 0], [0.86, 0.88, 0], [0.97, s.engines === 2 ? 0.72 : 0.62, 0]], L, w, h, 28, 0.86), skin);
  const canopy = s.canopy ?? [0.5, 0.6, 1.9];
  if (type === "jumbo") add(fuselage([[0, 0.02, 0], [0.05, 0.5, 0], [0.14, 0.86, 0], [0.28, 1, 0], [0.6, 1, 0], [0.85, 0.7, 0], [1, 0.05, 0]], 24, w * 0.62, h * 0.62, 24), skin, [0, h * 0.27, -L / 2 + 16]);
  else if (!big || s.flyingWing) {
    add(new T.SphereGeometry(1, 24, 14).scale(canopy[0] * 0.92, canopy[1] * 0.95, canopy[2] * 1.12), glass, [0, h * (type === "helicopter" ? 0.22 : s.flyingWing ? 0.36 : 0.27), s.canopyZ]);
    // The spine carries the canopy line back into the fuselage.
    if (!s.flyingWing) add(new T.SphereGeometry(1, 18, 10).scale(canopy[0] * 0.95, canopy[1] * 0.78, L * 0.24), hull, [0, h * 0.26, s.canopyZ + L * 0.2]);
  }
  const wingRoot = s.wingY ?? 0, tilt = ((s.dihedral ?? 0) * Math.PI) / 180, root = s.wing[0];
  for (const side of [1, -1] as const) {
    const panel = (plan: Plan, ratio: number, paint: T.Material, at: [number, number, number], roll: number) => { add(aerofoil(plan, ratio, side), paint, at).rotation.z = side * roll; };
    panel(s.wing, s.flyingWing ? 0.1 : big ? 0.115 : 0.05, hull, [0, wingRoot, 0], tilt);
    if (s.stab) panel(s.stab, big ? 0.1 : 0.045, hull, [0, s.stabY ?? (big ? 1.2 : 0.1), 0], ((s.stabDihedral ?? 0) * Math.PI) / 180);
    if (s.canard) panel(s.canard, 0.05, trim, [0, 0.35, 0], 0);
    // Leading-edge root extensions of the lifting-body fighters.
    if (type === "f16" || type === "f18" || type === "mig29" || type === "su27" || type === "f35") panel([[0.3, -L * 0.27], [root[0] + 0.55, root[1] + 0.6], [root[0] + 0.55, root[1] + 2.4], [0.3, root[1] + 3]], 0.03, hull, [0, wingRoot + 0.08, 0], 0);
    // Stores on the types that carry them outside: a missile under each half wing and one at the tip.
    if (!big && type !== "f22" && type !== "f35" && type !== "helicopter") {
      const tip = s.wing[1], mid = root[0] + (tip[0] - root[0]) * 0.5, lead = root[1] + (tip[1] - root[1]) * 0.5;
      const missile = (x: number, y: number, z: number, long: number) => {
        add(new T.CylinderGeometry(0.09, 0.09, long, 10).rotateX(Math.PI / 2), white, [side * x, y, z]); add(new T.ConeGeometry(0.09, 0.32, 10).rotateX(-Math.PI / 2), steel, [side * x, y, z - long / 2 - 0.16]);
        for (const turn of [0.785, 2.356]) add(new T.BoxGeometry(0.62, 0.025, 0.34).rotateZ(turn), white, [side * x, y, z + long / 2 - 0.2]);
      };
      const drop = (x: number) => wingRoot + (x - root[0]) * Math.sin(tilt);
      add(new T.BoxGeometry(0.1, 0.42, 1.5), trim, [side * mid, drop(mid) - 0.3, lead + 1.6]); missile(mid, drop(mid) - 0.58, lead + 1.3, 3.3); missile(tip[0] + 0.1, drop(tip[0]), tip[1] + 0.5, 2.7);
    }
  }
  // Fins: the plan is drawn in the wing plane, then stood up and canted outward.
  for (const side of s.fins === 0 ? [] : s.fins === 2 ? [1, -1] : [0]) { const g = aerofoil(s.fin, big ? 0.09 : 0.045); g.rotateZ(Math.PI / 2 - (side * (s.finCant ?? 0) * Math.PI) / 180); add(g, big ? hull : trim, [side * (s.finSpread ?? 0), h * 0.3, s.finZ]); }
  if (s.intakes === "side" || s.intakes === "cheek") for (const side of [1, -1]) { const iw = s.intakes === "cheek" ? 1.1 : 0.8, x = side * w * 0.42, z = -L * 0.06; add(new T.BoxGeometry(iw, 0.95, L * 0.3), hull, [x, -0.12, z]); add(new T.BoxGeometry(iw * 0.82, 0.76, 0.05), soot, [x, -0.12, z - L * 0.15 - 0.02]); }
  if (s.intakes === "chin") { add(new T.BoxGeometry(1.15, 0.75, L * 0.3), hull, [0, -h * 0.42, -L * 0.1]); add(new T.BoxGeometry(0.98, 0.58, 0.05), soot, [0, -h * 0.42, -L * 0.25 - 0.02]); }
  if (s.sting) { const c = new T.ConeGeometry(0.45, 4.2, 8); c.rotateX(Math.PI / 2); add(c, hull, [0, 0.1, half + 0.9]); }
  if (type === "jumbo") {
    add(new T.BoxGeometry(s.width * 1.01, 0.5, s.length * 0.72), trim, [0, 0.4, 0]);
    for (const side of [1, -1]) for (const [x, z] of [[11.5, -1.5], [21, 5.5]]) { const pod = new T.CylinderGeometry(1.25, 1.05, 5.4, 12); pod.rotateX(Math.PI / 2); add(pod, hull, [side * x, -3 + x * 0.1, z]); add(new T.BoxGeometry(0.3, 1.6, 3.4), hull, [side * x, -1.9 + x * 0.1, z + 0.8]); }
  }
  // Engine pods under the wing (the B-52 has them in pairs), with pylons.
  if (s.podAt) for (const [x, y, z] of s.podAt) for (const side of [1, -1]) {
    const r = s.podR ?? 1;
    for (const dx of s.twinPods ? [-r * 1.05, r * 1.05] : [0]) { const pod = new T.CylinderGeometry(r, r * 0.82, s.twinPods ? 4.6 : 5.6, 14); pod.rotateX(Math.PI / 2); add(pod, hull, [side * x + dx, y, z]); add(new T.CylinderGeometry(r * 0.7, r * 0.7, 0.3, 14).rotateX(Math.PI / 2), trim, [side * x + dx, y, z - (s.twinPods ? 2.3 : 2.8)]); }
    add(new T.BoxGeometry(0.35, 1.4, 3.6), hull, [side * x, y + r + 0.4, z + 0.6]);
  }
  let dome: T.Object3D | null = null;
  if (s.rotodome) {
    // E-3: a 9.1 m rotodome on two struts above the aft fuselage, white with the dark radome band.
    dome = new T.Group(); dome.userData.live = true; dome.position.set(0, s.height / 2 + 3.4, 7.5); body.add(dome);
    dome.add(new T.Mesh(new T.CylinderGeometry(4.55, 4.55, 1.8, 40), finish(Finish.Plain, 0xd9dcdf, 0.5, 0.05)));
    const band = new T.Mesh(new T.CylinderGeometry(4.58, 4.58, 0.5, 40, 1, true), finish(Finish.Plain, 0x24282c, 0.6, 0.05)); dome.add(band);
    for (const dz of [-1.3, 1.3]) add(new T.BoxGeometry(0.5, 3.4, 1.6), hull, [0, s.height / 2 + 1.5, 7.5 + dz]);
  }
  if (s.boom) {
    // Flying boom under the tail, trailed at about 30 degrees with its small V control vanes.
    const boom = new T.Group(); boom.position.set(0, -1.6, s.length / 2 - 3.5); boom.rotation.x = 0.55; body.add(boom);
    const rod = new T.Mesh(new T.CylinderGeometry(0.28, 0.22, 14, 10).rotateX(Math.PI / 2), trim); rod.position.z = 7; boom.add(rod);
    for (const side of [1, -1]) { const vane = new T.Mesh(new T.BoxGeometry(2.2, 0.08, 0.9), trim); vane.position.set(side * 0.9, 0.2, 3.5); vane.rotation.z = side * 0.6; boom.add(vane); }
  }
  let rotor: T.Object3D | null = null;
  if (type === "helicopter") {
    const boom = new T.CylinderGeometry(0.28, 0.5, 8, 8); boom.rotateX(Math.PI / 2); add(boom, hull, [0, 0.35, 3.4]);
    add(new T.CylinderGeometry(0.25, 0.25, 1, 8), trim, [0, 1.45, -2.4]);
    rotor = new T.Group(); rotor.userData.live = true; for (let i = 0; i < 4; i++) { const blade = new T.Mesh(new T.BoxGeometry(7.3, 0.05, 0.42), trim); blade.position.x = 3.65; const arm = new T.Group(); arm.rotation.y = (i * Math.PI) / 2; arm.add(blade); rotor.add(arm); }
    const disc = new T.Mesh(new T.CircleGeometry(7.3, 40).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x20261c, transparent: true, opacity: 0.16, side: T.DoubleSide, depthWrite: false })); rotor.add(disc);
    rotor.position.set(0, 2, -2.4); body.add(rotor);
    const tail = new T.Mesh(new T.CircleGeometry(1.4, 20).rotateY(Math.PI / 2), new T.MeshBasicMaterial({ color: 0x20261c, transparent: true, opacity: 0.3, side: T.DoubleSide, depthWrite: false })); tail.position.set(0.35, 1.6, 7.6); body.add(tail);
    for (const side of [1, -1]) { add(new T.CylinderGeometry(0.22, 0.22, 2.2, 8).rotateX(Math.PI / 2), trim, [side * 2.2, -0.45, -0.4]); add(new T.BoxGeometry(0.12, 1, 0.12), trim, [side * 0.9, -1.4, -2.6]); add(new T.CylinderGeometry(0.28, 0.28, 0.2, 10).rotateZ(Math.PI / 2), trim, [side * 0.9, -1.9, -2.6]); }
  }
  flame ??= glow([[0, "#ffffff"], [0.25, "#ffc890"], [1, "#ff401000"]]);
  const engines: T.Sprite[] = [], nozzles: [number, number, number][] = s.podAt ? s.podAt.flatMap(([x, y, z]) => [[x, y, z + 3], [-x, y, z + 3]] as [number, number, number][]) : s.pods ? [[11.5, -1.9, 1.6], [-11.5, -1.9, 1.6], [21, -1, 8.6], [-21, -1, 8.6]] : s.engines === 2 ? [[s.spread ?? 1, 0, s.nozzleZ], [-(s.spread ?? 1), 0, s.nozzleZ]] : s.engines === 1 ? [[0, 0, s.nozzleZ]] : [];
  for (const at of nozzles) {
    if (!s.pods && !s.podAt) { add(new T.CylinderGeometry(0.46, 0.66, 1.5, 20).rotateX(Math.PI / 2), steel, [at[0], at[1], at[2] - 0.55]); add(new T.CylinderGeometry(0.38, 0.38, 0.03, 18).rotateX(Math.PI / 2), soot, [at[0], at[1], at[2] + 0.21]); }
    const sprite = new T.Sprite(new T.SpriteMaterial({ map: flame, color: new T.Color(1, 0.5, 0.22).multiplyScalar(5), blending: T.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false })); sprite.position.set(at[0], at[1], at[2] + 0.4); sprite.userData.base = s.pods || s.podAt ? 2.2 : 3.2; body.add(sprite); engines.push(sprite);
  }
  // Navigation lights help pick out attitude at a distance.
  const tip = s.wing[1]; for (const side of [1, -1]) { const lamp = new T.Mesh(new T.SphereGeometry(0.13, 6, 5), finish(Finish.Lamp, side > 0 ? 0x10ff30 : 0xff1010)); lamp.position.set(side * tip[0], wingRoot + tip[0] * Math.sin(tilt), tip[1]); body.add(lamp); }
  const paint = bake(body, type);
  body.scale.setScalar(KM * s.scale); group.add(body);
  group.userData = { hull: paint, engines, rotor, dome, type };
  return group;
}
