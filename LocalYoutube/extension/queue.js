"use strict";
// Pure queue decisions. The sidebar owns the queue; no automatic download.
globalThis.LocalQueue=Object.freeze({
  next(q,available,delta,shuffle,repeat,random=Math.random){
    if(!available.length||!available.includes(q.id))return null;
    if(shuffle){
      if(delta<0)return q.history.slice(0,-1).reverse().find(id=>available.includes(id))||null;
      let candidates=available.filter(id=>id!==q.id&&!q.visited.has(id));
      if(!candidates.length&&repeat)candidates=available.filter(id=>id!==q.id);
      if(!candidates.length)return repeat&&available.length===1?q.id:null;
      return candidates[Math.min(candidates.length-1,Math.floor(random()*candidates.length))];
    }
    const i=available.indexOf(q.id)+delta;
    return available[i]||(repeat?available[(i+available.length)%available.length]:null);
  },
  record(q,id,delta,shuffle){
    if(shuffle&&delta<0){const i=q.history.lastIndexOf(id);if(i>=0)q.history=q.history.slice(0,i+1);}
    else if(q.history.at(-1)!==id)q.history.push(id);
    if(shuffle&&delta>0&&q.ids.every(x=>q.visited.has(x)))q.visited.clear();
    q.visited.add(id);
  }
});
