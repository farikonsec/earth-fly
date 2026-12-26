import { BRIDGES } from "./bridges-data";
import { flyovers, type Bridges, type BridgeEvent } from "./bridges";

export interface Waypoint {name:string; lat:number; lon:number; radius:number; min:number; max:number}
export interface Mission { waypoints?:Waypoint[]; preset?:"alps"|"entry"|"london"; id: string; title: string; detail: string; gates: string[]; start?: { bridge: string; side: "east" | "west"; distance: number }; speed: number }
const one = (id: string, title: string, side: "east" | "west" = "east", distance = 600, speed = 95): Mission => ({ id: `under-${id}`, title: `Fly under ${title}`, detail: "", gates: [id], start: { bridge: id, side, distance }, speed });
/** Mission list: long runs first, then every single bridge. More big bridges can be added to bridges-data.ts. */
export const MISSIONS: Mission[] = [
  {id:"tower-turn", title:"Tower turn", detail:"Turn gently left to line up with Tower Bridge", gates:["tower"],start:{bridge:"tower",side:"east",distance:800},speed:95},
  {id:"city-sprint",title:"City sprint",detail:"Tower Bridge, London Bridge, Cannon Street",gates:["tower","london","cannon"],start:{bridge:"tower",side:"east",distance:700},speed:95},
  { id: "thames-run", title: "The Thames Run", detail: "Nine underpasses, then climb through the gate above Westminster", gates: ["tower", "london", "cannon", "southwark", "millennium", "blackfriars-rail", "blackfriars", "waterloo", "hungerford", "westminster"], start: { bridge: "tower", side: "east", distance: 700 }, speed: 95 },
  { id: "chelsea-reach", title: "Chelsea Reach", detail: "Vauxhall to Battersea: five bridges", gates: ["vauxhall", "grosvenor", "chelsea", "albert", "battersea"], start: { bridge: "vauxhall", side: "east", distance: 500 }, speed: 95 },
  { id: "forth-three", title: "Three Forth Bridges", detail: "Forth Bridge, Forth Road Bridge, Queensferry Crossing", gates: ["forth", "forth-road", "queensferry"], start: { bridge: "forth", side: "east", distance: 1500 }, speed: 120 },
  { id: "severn-pair", title: "Both Severn Crossings", detail: "Prince of Wales Bridge, then the Severn Bridge", gates: ["prince-of-wales", "severn"], start: { bridge: "prince-of-wales", side: "west", distance: 1500 }, speed: 120 },
  // About 95-100 m/s holds height hands-off at sea level; slower and the aircraft settles into the river.
  {id:"skyline",title:"London skyline",detail:"Pass Big Ben, the London Eye and St Paul’s at 250–1,200 m MSL",speed:150,preset:"london",gates:[],
    waypoints:[{name:"Big Ben",lat:51.5007,lon:-.1246},{name:"London Eye",lat:51.5033,lon:-.1196},{name:"St Paul’s",lat:51.5138,lon:-.0984}].map(p=>({...p,radius:550,min:250,max:1200}))},
  {id:"alpine",title:"High ridge",detail:"Follow the Bernese Alps east through two high passes",speed:150,preset:"alps",gates:[],
    waypoints:[{name:"West ridge",lat:46.5545,lon:8.025,radius:420,min:4150,max:5050},{name:"East ridge",lat:46.56,lon:8.055,radius:420,min:4300,max:5200}]},
  {id:"daybreak",title:"Daylight entry",detail:"Descend through 90, 80 and 70 km above the Mediterranean",speed:7600,preset:"entry",gates:[],
    waypoints:[90,80,70].map((h,i)=>({name:h+" km",lat:34-.26*(i+1),lon:12+(i+1),radius:85000,min:(h-1)*1000,max:h*1000}))},
  ...BRIDGES.map((b) => flyovers.has(b.id)?
    {...one(b.id,b.name,"east",800,110),id:"over-"+b.id,title:"Fly over "+b.name,detail:"Pass 8–65 m above the deck inside the green gate"}:one(b.id, b.name, "east", b.spans || b.kind === "cantilever" ? 1500 : 600, b.spans || b.kind === "cantilever" ? 130 : 95)),
];
for (const m of MISSIONS) if (!m.detail) { const b = BRIDGES.find((x) => x.id === m.gates[0])!, main = b.clearances[b.main]; m.detail = `${main} m above high water${b.clearances.length > 1 ? ` · ${b.clearances.length} spans` : ""}${b.note ? ` · ${b.note}` : ""}`; }

/** Runs one mission: gate order, timing, best times (kept in this browser), and the result line for the HUD. */
export class MissionRun {
  active: Mission | null = null; next = 0; started = 0; finished = 0; status: "idle" | "flying" | "done" | "failed" = "idle"; last = ""; clearances: number[] = [];
  private best: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem("earth-fly-missions") ?? "{}"); } catch { return {}; } })();
  constructor(private bridges: Bridges) {}
  conditions="calm"; newBest=false; splits:number[]=[];
  key(id:string) {return this.conditions==="calm"?id:id+"-"+this.conditions;}
  bestFor(id: string) { return this.best[this.key(id)]; }
  get completions(){return MISSIONS.filter(m=>["","-breeze","-rain","-storm"].some(s=>this.best[m.id+s]>0)).length;}
  get waypoint(){return this.active?.waypoints?.[this.next];}
  distance=0;
  visit(lat:number,lon:number,alt:number,time:number){
    const p=this.waypoint;
    if(!p || this.status!=="flying")return null;
    this.distance=Math.hypot(lat-p.lat,(lon-p.lon)*Math.cos(p.lat*Math.PI/180))*111195;
    if(this.distance>p.radius || alt<p.min || alt>p.max){
      if(this.active?.preset==="entry" && alt<p.min)this.fail("Outside the descent corridor");
      return null;
    }
    return this.complete(p.name,time);
  }
  start(m: Mission, time: number) { this.splits=[];this.newBest=false;this.active = m; this.next = 0; this.started = time; this.status = "flying"; this.clearances = []; this.last = ""; this.distance=0;this.bridges.showGate(m.gates[0]??null); }
  stop() { this.active = null; this.status = "idle"; this.bridges.showGate(null); }
  fail(reason: string) { if (this.status !== "flying") return; this.status = "failed"; this.last = reason; this.bridges.showGate(null); }
  /** Feed bridge events; returns a short line to flash on screen, if any. */
  events(list: BridgeEvent[], time: number): string | null {
    let flash: string | null = null;
    for (const e of list) {
      if(e.type==="hit")continue;
      const id=e.bridge.spec.id, over=e.type==="over";
      if(this.status==="flying" && this.active?.gates[this.next]===id &&
         !over && e.opening!==e.bridge.spec.main){
        this.fail("Use the marked opening at "+e.bridge.spec.name);
        return null;
      }
      const line=(over?"Over ":"Under ")+e.bridge.spec.name+" · "+e.clearance!.toFixed(1)+" m to spare";
      if(this.status==="flying" && id===this.active?.gates[this.next] && over===flyovers.has(id)){
        this.clearances.push(e.clearance!);
        flash=this.complete(line,time);
      }else if(!over && !flash)flash=line;
    }
    return flash;
  }
  private complete(line:string,time:number){
    const m=this.active!;
    this.next++;
    this.splits.push(time-this.started);
    if(this.next===(m.waypoints?.length??m.gates.length)){
      this.status="done";this.finished=time-this.started;this.bridges.showGate(null);
      const previous=this.bestFor(m.id);
      if(!previous || this.finished<previous){
        this.newBest=true;this.best[this.key(m.id)]=this.finished;
        try{localStorage.setItem("earth-fly-missions",JSON.stringify(this.best));}catch{}
      }
      this.last=m.title+" complete · "+format(this.finished)+(this.newBest?" · new best":" · best "+format(previous));
    }else this.bridges.showGate(m.gates[this.next]??null);
    return line+" · split "+format(time-this.started);
  }
  hud(time: number) {
    if (!this.active) return "";
    const m = this.active, total = m.gates.length, b = BRIDGES.find((x) => x.id === m.gates[Math.min(this.next, total - 1)]);
    if (this.status === "done") return `${this.last} · Enter to fly again`;
    if (this.status === "failed") return `Mission failed · ${this.last} · Enter to retry`;
    const p=this.waypoint;
    if(p)return p.name+" · "+(this.distance/1000).toFixed(1)+" km away · "+p.min.toLocaleString()+"–"+p.max.toLocaleString()+" m MSL · "+format(time-this.started);
    if(b && flyovers.has(b.id))return "Climb over "+b.name+" · 8–65 m above deck · "+format(time-this.started);
    if(m.id==="tower-turn")return "Tower turn · Steer toward the gold diamond · "+format(time-this.started);
    return `${m.title} · ${this.next}/${total} · next: ${b?.name ?? ""} · ${format(time - this.started)}`;
  }
}
export const format = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
