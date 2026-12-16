// Indexed by driver ID. Times are elapsed milliseconds, null means DNF.
export type Round = { id:string; order:number[]; times:(number|null)[] };

export function cupTable(first:Round,last:Round) {
  const points = (round:Round,id:number) =>
    round.times[id]===null ? 0 : round.order.length-round.order.indexOf(id);
  // Stable sort retains the final race order when both totals tie.
  return last.order.map(id=>{
    const a=points(first,id), b=points(last,id);
    return {id,a,b,total:a+b,time:(first.times[id]??Infinity)+(last.times[id]??Infinity)};
  }).sort((a,b)=>b.total-a.total || a.time-b.time);
}
