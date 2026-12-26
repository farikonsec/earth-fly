import * as T from "three";
import { DEPTH_FAR, REVERSED_DEPTH, depthTexture, sceneDepthGLSL, screenCamera } from "./depth";
import { seatOnGround, type GroundCorrection } from "./terrain-sample";

/** Layer that marks shadow casters; the visible cameras never test it. */
const CASTERS = 3;
interface Cascade { half: number; every: number; target: T.WebGLRenderTarget; focus: T.Vector3; sun: T.Vector3; toLight: T.Matrix4; toClip: T.Matrix4; age: number; valid: boolean }
export interface ShadeFrame {
  camera: T.PerspectiveCamera;
  /** Ship position, inertial, km: the origin of everything drawn. */
  ship: T.Vector3;
  sun: T.Vector3;
  /** Earth rotation angle now, radians. */
  spin: number;
  forward: T.Vector3;
  /** Height above ground, km. */
  height: number;
  hazeK: number;
  /** 0 when overcast, 1 in full sun. */
  sunlight: number;
  now: number;
}

/**
 * Shadows and contact shading for the local scene, worked out once per pixel from the depth buffer rather than in every
 * material: the terrain shader has no texture slot left, and hidden pixels cost nothing this way.
 * Buildings, bridges and trees do not move, so their two shadow maps are fixed to the ground and redrawn only when the
 * aircraft has flown on or a few seconds have passed.
 */
export class SunShade {
  enabled = true;
  /** Times a shadow map has been redrawn, for the tests and the console. */
  redraws = 0;
  private cascades: Cascade[];
  private light = new T.OrthographicCamera(-1, 1, 1, -1, -9, 9);
  private plain = new T.Scene(); private seated = new T.Scene();
  private shade = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter });
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2)); private quadScene = new T.Scene(); private quadCamera = screenCamera();
  private measure: T.ShaderMaterial; private apply: T.ShaderMaterial;

  constructor(private renderer: T.WebGLRenderer, private scene: T.WebGLRenderTarget, correction: GroundCorrection) {
    const cascade = (half: number, every: number): Cascade => {
      const depth = depthTexture(2048, 2048);
      depth.compareFunction = REVERSED_DEPTH ? T.GreaterEqualCompare : T.LessEqualCompare;
      depth.minFilter = depth.magFilter = T.LinearFilter;
      const target = new T.WebGLRenderTarget(2048, 2048, { format: T.RedFormat, depthTexture: depth }); target.texture.generateMipmaps = false;
      return { half, every, target, focus: new T.Vector3(), sun: new T.Vector3(), toLight: new T.Matrix4(), toClip: new T.Matrix4(), age: 0, valid: false };
    };
    this.cascades = [cascade(1.3, 0.25), cascade(6.5, 0.8)];
    (this.light as unknown as { _reversedDepth: boolean })._reversedDepth = REVERSED_DEPTH;
    this.light.layers.set(CASTERS); this.light.matrixAutoUpdate = this.light.matrixWorldAutoUpdate = false;
    // Streamed buildings are lifted onto the drawn terrain in their vertex shader; their shadows must be lifted alike.
    const lifted = new T.MeshBasicMaterial({ side: T.DoubleSide }); seatOnGround(lifted, correction);
    this.plain.overrideMaterial = new T.MeshBasicMaterial({ side: T.DoubleSide }); this.seated.overrideMaterial = lifted;
    this.quad.frustumCulled = false; this.quadScene.add(this.quad);
    const vertexShader = "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
    this.measure = new T.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false, vertexShader,
      uniforms: {
        tDepth: { value: scene.depthTexture }, near: { value: this.cascades[0].target.depthTexture }, far: { value: this.cascades[1].target.depthTexture },
        nearClip: { value: this.cascades[0].toClip }, farClip: { value: this.cascades[1].toClip }, lens: { value: new T.Vector2() }, texel: { value: new T.Vector2() },
        cameraWorld: { value: new T.Matrix4() }, sun: { value: new T.Vector3() }, strength: { value: 0 }, hazeK: { value: 0 }, samples: { value: 10 },
      },
      fragmentShader: /* glsl */ `precision highp float;varying vec2 vUv;
uniform sampler2D tDepth;uniform highp sampler2DShadow near;uniform highp sampler2DShadow far;uniform mat4 nearClip;uniform mat4 farClip;
uniform vec2 lens;uniform vec2 texel;uniform mat4 cameraWorld;uniform vec3 sun;uniform float strength;uniform float hazeK;uniform int samples;
${sceneDepthGLSL}
// View-space position in km; sky lands beyond every range used here.
vec3 at(vec2 uv){float z=exp2(sceneDepth(tDepth,uv)*${Math.log2(DEPTH_FAR + 1).toFixed(6)})-1.;return vec3((uv*2.-1.)*lens*z,-z);}
float tap(highp sampler2DShadow map,vec3 p){return texture(map,p);}
vec3 clipOf(mat4 m,vec3 p){vec3 c=(m*vec4(p,1.)).xyz;c.xy=c.xy*.5+.5;${REVERSED_DEPTH ? "" : "c.z=c.z*.5+.5;"}return c;}
float soft(highp sampler2DShadow map,vec3 c,float spread){
  vec2 t=vec2(spread/2048.);
  return (tap(map,c+vec3(-t.x,-t.y*.4,0.))+tap(map,c+vec3(t.x*.4,-t.y,0.))+tap(map,c+vec3(t.x,t.y*.4,0.))+tap(map,c+vec3(-t.x*.4,t.y,0.)))*.25;
}
void main(){
  vec3 P=at(vUv);float z=-P.z;
  if(z>14.){gl_FragColor=vec4(1.);return;}
  // Surface normal from the nearer neighbour on each axis, so silhouettes do not bend it.
  vec3 l=P-at(vUv-vec2(texel.x,0.)),r=at(vUv+vec2(texel.x,0.))-P,d=P-at(vUv-vec2(0.,texel.y)),u=at(vUv+vec2(0.,texel.y))-P;
  vec3 N=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(d.z)<abs(u.z)?d:u));
  float shade=1.;
  if(strength>.001){
    mat3 spin=mat3(cameraWorld);vec3 n=spin*N,p=cameraWorld[3].xyz+spin*P;float facing=dot(n,sun);
    if(facing>0.){
      vec3 a=clipOf(nearClip,p+n*.0016),b=clipOf(farClip,p+n*.007);
      vec2 ea=abs(a.xy-.5),eb=abs(b.xy-.5);float inside=1.-smoothstep(.44,.49,max(ea.x,ea.y)),reach=1.-smoothstep(.42,.49,max(eb.x,eb.y));
      float lit=1.;
      if(reach>0.&&inside<1.)lit=mix(1.,soft(far,b,.8),reach);
      if(inside>0.)lit=mix(lit,soft(near,a,1.1),inside);
      // What is left is skylight. Surfaces the sun only grazes had little to lose.
      shade=mix(1.,lit,strength*facing/(facing+.13));
    }
  }
  // Contact shading: how much of the sky nearby walls and slopes hide, over a radius that grows with distance.
  float ao=1.,fade=1.-smoothstep(3.,8.,z);
  if(fade>0.){
    float reach=clamp(z*.022,.004,.07),spread=reach/(z*lens.y)*.5,sum=0.;
    float turn=6.2831853*fract(52.9829189*fract(dot(mod(gl_FragCoord.xy,4.),vec2(.06711056,.00583715)*37.)));
    for(int i=0;i<samples;i++){
      float k=(float(i)+.5)/float(samples),angle=turn+float(i)*2.3999632;
      vec3 v=at(vUv+vec2(cos(angle)*lens.y/lens.x,sin(angle))*spread*sqrt(k))-P;
      float q=dot(v,v)/(reach*reach);
      sum+=max(0.,dot(v,N)/reach-.03)*max(0.,1.-q)/(q+.02);
    }
    ao=mix(1.,clamp(1.-sum*1.1/float(samples),0.,1.),fade);
  }
  float clear=exp(-z*hazeK);
  float pack=log2(z*1000.+1.)/15.,hi=floor(pack*255.)/255.;
  gl_FragColor=vec4(mix(1.,shade,clear),mix(1.,ao,clear),hi,(pack-hi)*255.);
}` });
    this.apply = new T.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, toneMapped: false, vertexShader,
      blending: T.CustomBlending, blendSrc: T.ZeroFactor, blendDst: T.SrcColorFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor,
      uniforms: { tShade: { value: this.shade.texture }, texel: { value: new T.Vector2() }, contact: { value: 0.8 } },
      fragmentShader: /* glsl */ `precision highp float;varying vec2 vUv;uniform sampler2D tShade;uniform vec2 texel;uniform float contact;
void main(){
  vec4 c=texture2D(tShade,vUv);float depth=c.b+c.a/255.,sum=0.,weight=0.;
  // The sampling pattern repeats every 4 pixels, so a 4x4 average removes it; depth keeps it from crossing edges.
  for(int y=0;y<4;y++)for(int x=0;x<4;x++){vec4 s=texture2D(tShade,vUv+(vec2(float(x),float(y))-1.5)*texel);
    float w=max(1e-4,1.-abs(s.b+s.a/255.-depth)*400.);sum+=s.g*w;weight+=w;}
  float ao=sum/weight;ao=mix(1.,ao,contact*mix(1.,.65,c.r));
  // Shade under open sky is lit blue.
  gl_FragColor=vec4(mix(vec3(.2,.27,.4),vec3(1.),c.r)*ao,1.);
}` });
  }

  /** Forget the drawn shadows, after a jump or a change to the city. */
  invalidate() { for (const c of this.cascades) c.valid = false; }

  /** Ship-relative inertial coordinates to the light's frame, for ground that has turned with the Earth. */
  private place(c: Cascade, f: ShadeFrame) {
    const y = new T.Vector3(0, 1, 0), z = c.sun, x = y.cross(z).normalize(), up = z.clone().cross(x);
    const turn = new T.Matrix4().makeRotationY(-f.spin), origin = f.ship.clone().applyMatrix4(turn).sub(c.focus);
    c.toLight.makeBasis(x, up, z).transpose().multiply(new T.Matrix4().makeTranslation(origin)).multiply(turn);
  }

  private redraw(c: Cascade, f: ShadeFrame, focus: T.Vector3, plain: T.Object3D[], seated: T.Object3D[]) {
    c.focus.copy(focus); c.sun.copy(f.sun).applyAxisAngle(new T.Vector3(0, 1, 0), -f.spin); c.age = f.now; c.valid = true; this.redraws++;
    this.place(c, f);
    const l = this.light, { renderer } = this;
    l.left = l.bottom = -c.half; l.right = l.top = c.half; l.updateProjectionMatrix();
    l.matrixWorldInverse.copy(c.toLight); l.matrixWorld.copy(c.toLight).invert();
    const casts = (o: T.Object3D) => { const m = o as T.Mesh, material = m.material as T.Material | undefined; if (m.isMesh && material && !Array.isArray(material) && !material.transparent && !material.userData.draped) m.layers.enable(CASTERS); };
    for (const o of plain) o.traverse(casts); for (const o of seated) o.traverse(casts);
    // Borrowed, not re-parented: the groups stay where they are in the visible scene.
    this.plain.children = plain; this.seated.children = seated;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(c.target); renderer.clear(true, true, false);
    renderer.render(this.plain, l); renderer.render(this.seated, l);
    renderer.setRenderTarget(previous);
    this.plain.children = []; this.seated.children = [];
  }

  /** Call between the opaque local scene and anything that should stay unshaded, with the scene target bound. */
  render(f: ShadeFrame, tier: number, plain: T.Object3D[], seated: T.Object3D[]) {
    if (!this.enabled) return;
    const { renderer, scene } = this, up = f.ship.clone().normalize(), elevation = up.dot(f.sun);
    const strength = T.MathUtils.smoothstep(elevation, 0.015, 0.09) * f.sunlight * (1 - T.MathUtils.smoothstep(f.height, 4, 7));
    if (f.height > 12) return;
    if (strength > 0) {
      const flat = f.forward.clone().addScaledVector(up, -f.forward.dot(up)); if (flat.lengthSq() > 1e-6) flat.normalize();
      const sunBody = f.sun.clone().applyAxisAngle(new T.Vector3(0, 1, 0), -f.spin); let busy = false;
      for (const c of this.cascades) {
        const focus = f.ship.clone().addScaledVector(flat, c.half * 0.6).setLength(f.ship.length() - f.height).applyAxisAngle(new T.Vector3(0, 1, 0), -f.spin);
        const age = f.now - c.age, moved = c.focus.distanceTo(focus), turned = c.sun.angleTo(sunBody) > 0.004;
        // One map a frame at most, except when there is nothing usable to show.
        if (!c.valid || (!busy && (((moved > c.half * 0.22 || turned) && age > c.every) || age > 5))) { this.redraw(c, f, focus, plain, seated); busy = true; }
        else this.place(c, f);
        const l = this.light; l.left = l.bottom = -c.half; l.right = l.top = c.half; l.updateProjectionMatrix();
        c.toClip.multiplyMatrices(l.projectionMatrix, c.toLight);
      }
    }
    if (this.shade.width !== scene.width || this.shade.height !== scene.height) this.shade.setSize(scene.width, scene.height);
    const u = this.measure.uniforms, p = f.camera.projectionMatrix.elements;
    u.lens.value.set(1 / p[0], 1 / p[5]); u.texel.value.set(1 / scene.width, 1 / scene.height); u.cameraWorld.value.copy(f.camera.matrixWorld);
    u.sun.value.copy(f.sun); u.strength.value = strength; u.hazeK.value = f.hazeK; u.samples.value = [6, 9, 14][tier];
    this.apply.uniforms.texel.value.copy(u.texel.value); this.apply.uniforms.contact.value = 0.3 + 0.55 * T.MathUtils.smoothstep(elevation, -0.05, 0.1);
    const previous = renderer.getRenderTarget();
    this.quad.material = this.measure; renderer.setRenderTarget(this.shade); renderer.render(this.quadScene, this.quadCamera);
    this.quad.material = this.apply; renderer.setRenderTarget(previous); renderer.render(this.quadScene, this.quadCamera);
  }
}
