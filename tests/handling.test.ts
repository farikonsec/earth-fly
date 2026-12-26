import {test, expect} from "bun:test";
import * as T from "three";
import { PilotInput, type PilotAxes } from "../src/pilot";
import { advanceFlight, atmosphereVelocity, engineAcceleration, FlightControl, smoothFlight, type FlightTelemetry } from "../src/flight";
import { EARTH, type EarthState } from "../src/earth";
import { EarthSurface } from "../src/geo";
import { add, type V } from "../src/vector";

// Drive the same stick filter, rate servo and airframe as the game over a featureless ocean.
function fly(speed: number, axes: Partial<PilotAxes>, duration: number, dt = .02, altitude = 1000) {
  const p: V = [EARTH.radius + altitude / 1000, 0, 0];
  const state: EarthState & {tele?: FlightTelemetry} = {
    p, v: add(atmosphereVelocity(p), [0, 0, -speed / 1000]), t: 0, fuel: 100, status: "flying", body: "",
  };
  const input = new PilotInput(), control = new FlightControl();
  control.maxRate.set(.65, .55, 1.9);
  const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1), -Math.PI / 2);
  const env = {surface: new EarthSurface(), gear: false};
  const engine = {throttle: .45, hover: 0, lateral: 0, surge: 0};
  const neutral = {roll: 0, pitch: 0, yaw: 0};
  let maxBank = 0, maxAlpha = 0, maxVs = 0, minVs = 0, bank = 0, height = 0, minHeight = 0, maxSlip = 0;
  const h = () => (Math.hypot(...state.p) - EARTH.radius) * 1000;
  for(let i=0; i < Math.round((10 + duration)/dt); i++) {
    const up = new T.Vector3(...state.p).normalize().applyQuaternion(rotation.clone().invert());
    bank = Math.atan2(up.x, up.y);
    const f = state.tele;
    if(f) {
      const elapsed = i * dt - 5;
      const raw = elapsed >= 0 && elapsed < duration ? {...neutral, ...axes} : neutral;
      const stick = input.update(raw, bank, f.airspeed, f.dynamicPressure, dt, "game");
      const guidance = smoothFlight(f, input.value, bank, engine.throttle * engineAcceleration(engine));
      control.update(rotation, new T.Vector3(stick.pitch, stick.yaw, stick.roll), dt, {
        alpha: f.alpha, beta: f.beta, speed: f.airspeed, qbar: f.dynamicPressure, guidance,
      });
      if(elapsed === 0) height = h();
      if(elapsed >= 0) {
        maxBank = Math.max(maxBank, Math.abs(bank));
        maxAlpha = Math.max(maxAlpha, Math.abs(f.alpha));
        maxSlip = Math.max(maxSlip, Math.abs(f.beta));
        maxVs = Math.max(maxVs, f.verticalSpeed);
        minVs = Math.min(minVs, f.verticalSpeed);
        minHeight = Math.min(minHeight, h() - height);
      }
    }
    advanceFlight(state, dt, rotation, engine, env);
  }
  return {bank, maxBank, maxAlpha, maxSlip, maxVs, minVs, minHeight, heightChange: h() - height, finalVs: state.tele!.verticalSpeed, turn: state.v[1]};
}
for (const speed of [105, 150, 250, 330]) {
  test(`Smooth turns at ${speed} m/s stay upright and recover on release`, () => {
    const turn = fly(speed, {roll: 1}, 2.5);
    expect(turn.turn).toBeGreaterThan(.02);
    expect(turn.maxBank).toBeGreaterThan(.75);
    expect(turn.maxBank).toBeLessThan(.94);
    expect(turn.maxSlip).toBeLessThan(.05);
    expect(turn.minHeight).toBeGreaterThan(-1);
    expect(Math.abs(turn.bank)).toBeLessThan(.01);
    expect(Math.abs(turn.finalVs)).toBeLessThan(.2);
  });
  test(`Short inputs at ${speed} m/s give small corrections`, () => {
    const turn = fly(speed, {roll: -1}, .22);
    expect(turn.turn).toBeLessThan(0);
    expect(turn.maxBank).toBeGreaterThan(.1);
    expect(turn.maxBank).toBeLessThan(.28);
    const climb = fly(speed, {pitch: 1}, .24);
    expect(climb.heightChange).toBeGreaterThan(2);
    expect(climb.heightChange).toBeLessThan(16);
    expect(Math.abs(climb.finalVs)).toBeLessThan(.35);
    expect(climb.maxAlpha).toBeLessThan(.24);
  });
}
test("Smooth flight recovers from a descending turn at both physics step sizes", () => {
  const a = fly(160, {pitch: -.8, roll: .65}, 1.8);
  const b = fly(160, {pitch: -.8, roll: .65}, 1.8, .01);
  expect(a.minVs).toBeLessThan(-10);
  expect(a.heightChange).toBeLessThan(-15);
  expect(Math.abs(a.heightChange - b.heightChange)).toBeLessThan(1);
  expect(Math.abs(a.finalVs)).toBeLessThan(.6);
});
test("Shallow bank at water level leaves clearance for both wingtips", () => {
  const pass = fly(150, {roll: 1}, 2, .02, 12);
  expect(pass.maxBank).toBeLessThan(.32);
  expect(pass.minHeight).toBeGreaterThan(-1);
});
test("Guidance blends out at high speed and yields in thin air and inverted flight", () => {
  const axes = {pitch:0, roll:0, yaw:0};
  const tele = {airspeed: 450, groundSpeed: 450, verticalSpeed: 0, dynamicPressure: 35000,
    mach: 1.4, alpha: .01, beta: 0, agl: 8000};
  expect(smoothFlight(tele, axes, 0, 0)?.weight).toBeCloseTo(.5);
  expect(smoothFlight({...tele, airspeed: 540}, axes, 0, 0)).toBeUndefined();
  expect(smoothFlight({...tele, dynamicPressure: 50}, axes, 0, 0)).toBeUndefined();
  expect(smoothFlight(tele, axes, Math.PI, 0)).toBeUndefined();
});
