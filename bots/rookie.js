function createBot({seed,playerId}) {
  const style=2, wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  let last=null,stuck=0,goal=null,route=[];
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function clear(o,a,b,pad=17){return !o.walls.some(w=>{let lo=0,hi=1;for(let [v,d,min,max] of [[a.x,b.x-a.x,w.x-pad,w.x+w.w+pad],[a.y,b.y-a.y,w.y-pad,w.y+w.h+pad]]){if(Math.abs(d)<1e-9){if(v<min||v>max)return false}else{let x=(min-v)/d,y=(max-v)/d;if(x>y)[x,y]=[y,x];lo=Math.max(lo,x);hi=Math.min(hi,y);if(lo>hi)return false}}return true})}
  function path(o,s,g){let cells=[],n=o.arena.width/120;for(let y=60;y<o.arena.height;y+=120)for(let x=60;x<o.arena.width;x+=120)cells.push({x,y});let idx=p=>Math.min(cells.length-1,Math.max(0,Math.floor(p.y/120)*n+Math.floor(p.x/120))),a=idx(s),b=idx(g),q=[a],prev=new Map([[a,-1]]);while(q.length){let i=q.shift();if(i===b)break;for(let j of [i-1,i+1,i-n,i+n])if(cells[j]&&!prev.has(j)&&dist(cells[i],cells[j])===120&&clear(o,cells[i],cells[j])){prev.set(j,i);q.push(j)}}let out=[];if(prev.has(b)){for(let i=b;i!==-1;i=prev.get(i))out.unshift(cells[i]);if(out.length>1&&clear(o,s,out[1]))out.shift();else if(out.length&&dist(s,out[0])<25)out.shift()}return out}
  return {step(o){let s=o.self,es=o.enemies.filter(x=>x.alive).sort((a,b)=>dist(s,a)-dist(s,b));if(!es.length)return {};let e=es[0],aim=wrap(Math.atan2(e.y-s.y,e.x-s.x)-s.angle),los=clear(o,s,e,4),pickup=!s.skill&&o.pickups.slice().sort((a,b)=>dist(s,a)-dist(s,b))[0];
    if(last&&dist(last,s)<1)stuck++;else stuck=0;last={x:s.x,y:s.y};let g=style!==2&&pickup&&(!los||style===0)?pickup:e;
    if(los&&Math.abs(aim)<0.18)return {turn:aim*4,throttle:style===1?-0.65:0,fire:true};
    if(los&&dist(s,e)<230)return {turn:aim*4,throttle:0,fire:Math.abs(aim)<.22};
    if(!goal||dist(goal,g)>70||!route.length||o.tick%120===0){goal={x:g.x,y:g.y};route=path(o,s,g)}while(route.length&&(dist(s,route[0])<20||route.length>1&&clear(o,s,route[1])))route.shift();let p=clear(o,s,g)?g:route[0]||g,err=wrap(Math.atan2(p.y-s.y,p.x-s.x)-s.angle);if(stuck>25&&Math.abs(err)<.3){route=path(o,s,g);return {turn:style===1?-1:1,throttle:-.7,fire:false}}return {turn:err*4,throttle:Math.abs(err)>.5?0:1,fire:los&&Math.abs(aim)<.18||style===2&&o.tick%60===0};
  }};
}
