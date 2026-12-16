// Indexed by driver ID. Times are elapsed milliseconds, null means DNF.
export type Round = { id:string; order:number[]; times:(number|null)[] };

/**
 * The Grand Prix over two courses, as simple as it can be: your time on each, and the place they add up to.
 * Whoever finished more races is ahead; then the lower total time; a full tie keeps the final race's order.
 */
export function cupTable(first:Round,last:Round) {
  return last.order.map(id=>{
    const a=first.times[id], b=last.times[id];
    return {id,a,b,finished:(a===null?0:1)+(b===null?0:1),total:(a??0)+(b??0)};
  }).sort((x,y)=>y.finished-x.finished || x.total-y.total);
}
