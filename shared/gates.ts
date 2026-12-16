import { ARCADE, CITY, DESK, TOWN, type Track } from './track';

export type Gate = { s:number; lane:number; radius:number };
export type Challenge = { mode:'jump'|'moving'|'magic'|'chain'; label:string; color:number; gates:Gate[] };
function gates(distances:number[], lanes:number[], radius:number) {
  return distances.map((s,i)=>({s,lane:lanes[i%lanes.length],radius}));
}
export const challenges = new Map<Track,Challenge>([
  [TOWN,{mode:'jump',label:'AIR',color:0xffda32,gates:gates([424,563],[0],3.65)}],
  [ARCADE,{mode:'moving',label:'PULSE',color:0x36fff1,gates:gates([59,187,294,424],[0],2.45)}],
  [DESK,{mode:'magic',label:'MAGIC',color:0xda8aff,gates:gates([62,212,372,538,692],[-2.7,2.7,0],2.55)}],
  [CITY,{mode:'chain',label:'COMBO',color:0x65ff96,gates:gates([64,139,241,324,418,496,601],[-2,2,0],2.65)}],
]);
export function gateLane(c:Challenge, gate:Gate, time:number) {
  return c.mode==='moving' ? Math.sin(time*1.35+gate.s)*2.65 : gate.lane;
}

export const gateTips = {
  jump:'Jump through gold rings for a speed boost',
  moving:'Catch moving gates for 50% turbo charge',
  magic:'Pass purple gates to fill your turbo',
  chain:'Chain green gates for longer boosts',
};
