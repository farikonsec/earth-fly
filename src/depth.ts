import * as T from "three";
import { LITE } from "./device";

export const DEPTH_NEAR = 0.0005, DEPTH_FAR = 1000000;

/**
 * Reversed floating-point depth keeps centimetre precision from the cockpit to the horizon without writing depth in
 * the fragment shader, so the GPU can skip hidden pixels before shading them. Browsers without clip control, and lite
 * devices, keep the logarithmic buffer.
 */
export const REVERSED_DEPTH = typeof document !== "undefined" && !LITE && !new URLSearchParams(location.search).has("logdepth") && (() => {
  const gl = document.createElement("canvas").getContext("webgl2"), ok = !!gl?.getExtension("EXT_clip_control");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return ok;
})();

/** A depth attachment with the precision the active depth mode needs. */
export const depthTexture = (w = 1, h = 1) => new T.DepthTexture(w, h, REVERSED_DEPTH ? T.FloatType : T.UnsignedIntType);

/** Reads the scene depth as log2(1 + distance) / log2(1 + far), whichever way it is stored. Empty sky reads 1. */
export const sceneDepthGLSL = REVERSED_DEPTH
  ? `float sceneDepth(sampler2D map,vec2 uv){float d=texture2D(map,uv).r;return d<=0.?1.:min(1.,log2(1.+${DEPTH_NEAR}/d)/${Math.log2(DEPTH_FAR + 1).toFixed(6)});}\n`
  : `float sceneDepth(sampler2D map,vec2 uv){return texture2D(map,uv).r;}\n`;

/** Vertex half of `drapeFragment`: moves a layer nearer by a fixed share of its distance. Goes where the logdepthbuf_vertex chunk was. */
export const drapeVertex = (share: number) => `#include <logdepthbuf_vertex>
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position.z*=${(1 + share).toFixed(4)};
#endif`;
/** Draped layers win the depth test by a fixed share of distance, so they stay pinned to the terrain from every angle. */
export const drapeFragment = (share: number) => `#include <logdepthbuf_fragment>
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth -= log2(${(1 + share).toFixed(4)}) * logDepthBufFC * 0.5;
#endif`;
/** Camera for full-screen passes, already marked for the active depth mode. */
export function screenCamera() {
  const camera = new T.Camera();
  (camera as unknown as { _reversedDepth: boolean })._reversedDepth = REVERSED_DEPTH;
  return camera;
}
