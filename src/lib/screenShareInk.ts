export const screenInkTopic = "yl-screen-ink-v1";
export const inkColors = ["#facc15", "#fb7185", "#38bdf8", "#ffffff"] as const;
export type InkColor = (typeof inkColors)[number];
export const inkLimit = 48, maxInkPoints = 192, inkGrid = 10_000;
export type InkStroke = {id:string; color:InkColor; points:number[]};
export type InkMessage = {kind:"preview"|"stroke"; feed:string; stroke:InkStroke} | {kind:"erase"; feed:string; ids:string[]};
const idOk = (id:unknown):id is string => typeof id === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(id);
export function readInkMessage(value:unknown): InkMessage|null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string,unknown>;
  if (!idOk(r.feed)) return null;
  if (r.kind === "erase") return Array.isArray(r.ids) && r.ids.length > 0 && r.ids.length <= inkLimit * 2 && r.ids.every(idOk)
    ? {kind:"erase",feed:r.feed,ids:r.ids} : null;
  if (r.kind !== "preview" && r.kind !== "stroke" || !r.stroke || typeof r.stroke !== "object") return null;
  const s = r.stroke as Record<string,unknown>, p = s.points;
  if (!idOk(s.id) || !inkColors.includes(s.color as InkColor) || !Array.isArray(p) || p.length < 2 || p.length%2
    || p.length > (r.kind === "preview" ? 48 : maxInkPoints)*2 || !p.every(n => Number.isInteger(n) && n >= 0 && n <= inkGrid)) return null;
  return {kind:r.kind,feed:r.feed,stroke:{id:s.id,color:s.color as InkColor,points:p}};
}
export type Box = {left:number; top:number; width:number; height:number};
export function videoContentBox(cw:number,ch:number,vw:number,vh:number):Box|null {
  if (![cw,ch,vw,vh].every(n=>Number.isFinite(n)&&n>0)) return null;
  const scale = Math.min(cw/vw,ch/vh), width = vw*scale, height = vh*scale;
  return {left:(cw-width)/2,top:(ch-height)/2,width,height};
}
export function inkPoint(x:number,y:number,w:number,h:number):[number,number] {
  const grid=(v:number)=>Math.round(Math.min(1,Math.max(0,v))*inkGrid);
  return [grid(x/w),grid(y/h)];
}
export function sampleInk(p:number[],limit:number):number[] {
  const count=p.length/2;
  if(count<=limit)return p;
  return Array.from({length:limit},(_,i)=>Math.round(i*(count-1)/(limit-1))*2).flatMap(i=>[p[i],p[i+1]]);
}
