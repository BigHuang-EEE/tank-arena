function createBot({seed, playerId}) {
    const {abs, min, max, sqrt, cos, sin, atan2, PI, floor, round, ceil} = Math;
    const TAU = 2 * PI, INF = 1e9;
    const sq = x => x*x;
    const clamp = (x, l = -1, h = 1) => x < l ? l : x > h ? h : x;
    const wrap = x => x - TAU * floor(x/TAU + .5);
    const d2 = (a,b) => sq(a.x-b.x) + sq(a.y-b.y);
    const dist = (a,b) => sqrt(d2(a,b));
    const heading = (a,b) => atan2(b.y-a.y,b.x-a.x);
    const beam = k => k === 'laser' || k === 'chain';
    let C, W, H, cell, cols, rows, walls, buckets, grid, stride, graph;
    let R, F, B, A, D, nose, spec, me, foes, last = [], obs;
    let tick, left, weapon, pulse, ready, bomb, prior, battle, goal;
    let enemy, aim, reload, force, pickups, stuck = 0, lastMe, recover = 0;
    const HZ = 36;
    let field, atRisk, riskLoad, lastFight = 0;

    function init(o) {
        C = o.constants;
        ({width:W,height:H,cell,cols,rows} = o.arena);
        R = C.radius; F = C.speed/C.hz; B = C.reverse/C.hz;
        A = C.turn/C.hz; D = C.decisionEvery; nose = R+7;
        spec = {shell:[C.bulletRadius,C.bulletSpeed/C.hz,C.maxBounces,C.bulletTTL],
                homing:[C.bulletRadius,C.homingSpeed/C.hz,C.maxBounces,C.bulletTTL]};
        for (let k of ['frag','scatter','shrapnel'])
            spec[k] = [C[k+'Radius'],C[k+'Speed']/C.hz,C[k+'Bounces'],C[k+'TTL']];
        walls = o.walls.map(w=>({x:w.x,y:w.y,r:w.x+w.w,b:w.y+w.h}));
        grid = cell/2; stride = 2*cols;
        buckets = Array.from({length:stride*rows*2},()=>[]);
        for (const w of walls) {
            for (let j=max(0,floor((w.y-21)/grid)); j<min(2*rows,1+floor((w.b+21)/grid)); j++)
                for (let i=max(0,floor((w.x-21)/grid)); i<min(stride,1+floor((w.r+21)/grid)); i++)
                    buckets[i+j*stride].push(w);
        }
        graph = [];
        for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
            const n = {x:(i+.5)*cell,y:(j+.5)*cell,id:graph.length,edges:[]};
            graph.push(n);
            for (const p of [i && graph[n.id-1], j && graph[n.id-cols]]) {
                if (p && clear(n,p,R)) {
                    n.edges.push(p); p.edges.push(n);
                }
            }
        }
        for (let s of graph) {
            const q = [s], costs = s.costs = new Uint8Array(graph.length).fill(255);
            costs[s.id] = 0;
            for (let i=0;i<q.length;i++) {
                const p = q[i];
                for (let n of p.edges) if (costs[n.id]===255) {
                    costs[n.id] = costs[p.id]+1;
                    q.push(n);
                }
            }
        }
    }

    function free(x,y) {
        if (x<R || y<R || x>W-R || y>H-R) return false;
        const ws = buckets[floor(y/grid)*stride+floor(x/grid)];
        for (let i=0;i<ws.length;i++) {
            const w=ws[i];
            const dx = x<w.x ? w.x-x : x>w.r ? x-w.r : 0;
            if (dx>=R) continue;
            const dy = y<w.y ? w.y-y : y>w.b ? y-w.b : 0;
            if (dx*dx + dy*dy < R*R) return false;
        }
        return true;
    }

    // Direction is a unit vector. Coincident entries at a corner can flip both axes.
    let flip;
    function ray(x,y,u,v,r,limit) {
        const ix=1/(u || 1e-16), iy=1/(v || 1e-16);
        const ws=limit<=12 && x>=0 && y>=0 && x<W && y<H ?
            buckets[floor(y/grid)*stride+floor(x/grid)] : walls;
        let f=0;
        for (let i=0;i<ws.length;i++) {
            const w=ws[i];
            const ax=((u>=0?w.x-r:w.r+r)-x)*ix;
            if (ax>limit+1e-7) continue;
            const bx=((u>=0?w.r+r:w.x-r)-x)*ix;
            if (bx<0) continue;
            const ay=((v>=0?w.y-r:w.b+r)-y)*iy;
            if (ay>limit+1e-7 || ay>bx) continue;
            const by=((v>=0?w.b+r:w.y-r)-y)*iy;
            if (by<0 || ax>by) continue;
            const enter=max(ax,ay);
            if (enter< -1e-7) continue;
            const side=(ax>=ay-1e-8 ? 1:0) | (ay>=ax-1e-8 ? 2:0);
            if (enter<limit-1e-7) f=side;
            else f|=side;
            limit=max(0,min(limit,enter));
        }
        flip=f;
        return limit;
    }
    function clear(p,q,pad) {
        const d=dist(p,q);
        if (d<.001) return true;
        ray(p.x,p.y,(q.x-p.x)/d,(q.y-p.y)/d,pad,d);
        return !flip;
    }
    function move(p,th,tr) {
        let a = p.a + tr*A, v = th*(th<0 ? B:F);
        let x=p.x+v*cos(a), y=p.y+v*sin(a);
        if (!free(x,p.y)) x=p.x;
        if (!free(x,y)) y=p.y;
        return {x,y,a};
    }
    const node = p => graph[floor(p.y/cell)*cols+floor(p.x/cell)];
    function cost(p,q) {
        let l=dist(p,q);
        if (clear(p,q,R)) return l;
        let s=node(p), g=node(q);
        return max(l, (s.costs[g.id]-.36)*cell + .45*(dist(p,s)+dist(q,g)));
    }
    function waypoint(p) {
        const s=node(me), g=node(p);
        if (recover>tick && dist(me,s)>13) return s;
        if (clear(me,p,R+.8) || s===g) return p;
        let here=s, out=s;
        for (let i=0;i<8 && here!==g;i++) {
            let next, value=INF;
            for (let q of here.edges) if (g.costs[q.id]<g.costs[here.id]) {
                const c=dist(q,p)+.3*dist(me,q);
                if (c<value) {value=c; next=q;}
            }
            if (!next) break;
            here=next;
            if (clear(me,here,R+1.6)) out=here;
        }
        if (out===s && dist(me,s)<12 && s!==g) {
            return s.edges.find(n=>n.costs[g.id]<s.costs[g.id]) || p;
        }
        return out;
    }

    function observe(o) {
        if (!C) init(o);
        obs=o; tick=o.tick; left=o.timeLeft==null?INF:o.timeLeft;
        const s=o.self;
        me={...s,a:s.angle};
        weapon=s.chainLeft?'chain':s.skill||'shell';
        pulse=!!s.chainLeft && s.chainAt===tick;
        reload=s.chainLeft ? max(0,s.chainAt-tick) : max(0,s.cooldown-1);
        ready=reload===0;
        foes=[];
        for (const p of o.enemies) if (p.alive) {
            const old=last[p.id];
            const t=old ? clamp(wrap(p.angle-old.angle)/(D*A)):0;
            const vx=old?(p.x-old.x)/D:0, vy=old?(p.y-old.y)/D:0;
            const proj=vx*cos(p.angle-t*A)+vy*sin(p.angle-t*A);
            const th=clamp(proj/(proj>0 ? F:B));
            const a=p.angle, d=dist(p,me), dir=heading(me,p);
            const gun=p.chainLeft?'chain':p.skill||'shell';
            const vis=clear(me,p,beam(gun)||beam(weapon)?1:C.bulletRadius);
            const facing=abs(wrap(a-dir-PI));
            const e={...p,a,t,vx,vy,th,d,dir,gun,vis,facing,maze:cost(me,p),
                     wait:p.chainLeft?max(0,p.chainAt-tick):max(0,p.cooldown-1)};
            e.next=move(e,th,t);
            e.closing=(vx*cos(dir)+vy*sin(dir));
            e.prevTh=old?old.th:0;
            last[p.id]=e;
            foes.push(e);
        }
        foes.sort((a,b)=>a.d-b.d);
        pickups=s.skill || s.chainLeft ? [] : o.pickups;
        bomb=o.bullets.find(b=>b.owner===s.id && b.type==='frag');
        if (lastMe && dist(me,lastMe)<1.1 && abs(lastMe.th)>.5) stuck++;
        else stuck=max(0,stuck-1);
        if (stuck>=5) {recover=tick+18; stuck=0;}
        force=foes.length===1 && (left<12 || tick-lastFight>700);
    }

    function objectives() {
        let best=INF, food=null, value=INF;
        for (const e of foes) {
            const m = (e.vis ? .75*e.d-100 : e.maze) +
                42*abs(wrap(e.dir-me.a)) - (e.vis ? 95*max(0,1-e.facing) + (beam(e.gun)?120:0) : 0);
            if (m<best) {enemy=e; best=m;}
        }
        for (const p of pickups) {
            const d=cost(me,p);
            let race=INF;
            for (const e of foes) if (!e.skill && !e.chainLeft) race=min(race,cost(e,p));
            const q=beam(p.type) ? 1.8 : p.type==='scatter'?1.4:p.type==='homing'?1.2:.84;
            const v=(d+.92*max(0,d-race-60))/q;
            if (v<value) {value=v;food=p;}
        }
        let limit=enemy.vis ? min(530,enemy.d*1.13+20) : min(790,enemy.maze+295);
        if (foes.length>1) limit*=1.48;
        if (food && beam(food.type)) limit*=1.3;
        if (left<12) limit=min(limit,65*left);
        if (food && value>limit && dist(me,food)>72) food=null;
        let wait=!food && !beam(weapon) && left>17 &&
            ((foes.length>1 && tick<780 && !enemy.vis) || (beam(enemy.gun) && tick-lastFight<520));
        let goalPoint=food || enemy;
        if (wait) {
            let v=-INF;
            for (const n of graph) {
                const l=node(me).costs[n.id];
                if (l>4) continue;
                let gap=8, danger=0;
                for (const e of foes) {
                    const sep=node(e).costs[n.id];
                    gap=min(gap,sep);
                    const lethal=beam(e.gun);
                    if (sep<=(lethal?12:6) && clear(e,n,3))
                        danger+=(lethal?590:185)*min(1,350/dist(e,n));
                    if (sep<=2) danger+=42*(3-sep);
                    if (l>1 && sep<l && e.d<300) danger+=126;
                }
                const score=min(gap,4)*78 - 38*l - .10*dist(me,n) + min(n.edges.length,3)*38
                             - danger - .052*(abs(n.x-W*.5)+abs(n.y-H*.5));
                if (score>v) {v=score;goalPoint=n;}
            }
        }
        const p=waypoint(goalPoint);
        goal={food,wait,p,d:dist(p,me),dir:heading(me,p)};
    }

    function line(x,y,a,r,length,banks) {
        let u=cos(a), v=sin(a), at=0;
        const out=[];
        for (let i=0;i<=banks && at<length;i++) {
            const l=ray(x,y,u,v,r,length-at);
            out.push({x,y,u,v,l,at,i});
            if (!flip) break;
            x+=u*l; y+=v*l; at+=l;
            if (flip&1) {u=-u; x+=u<0?-.001:.001;}
            if (flip&2) {v=-v; y+=v<0?-.001:.001;}
        }
        return out;
    }

    function gap(s,p,start=0) {
        const x=p.x-s.x, y=p.y-s.y;
        const t=clamp(x*s.u+y*s.v,start,s.l);
        return sq(x-t*s.u)+sq(y-t*s.v);
    }
    function entry(s,p,r,start) {
        const x=p.x-s.x, y=p.y-s.y;
        const n=r*r-sq(x*s.v-y*s.u);
        if (n<0) return INF;
        const t=x*s.u+y*s.v, h=sqrt(n);
        if (t+h<start || t-h>s.l) return INF;
        return max(start,t-h);
    }
    function laser(p,a,chain) {
        const path=line(p.x,p.y,a,1,C.laserRange+nose,chain?C.chainBounces:0);
        if (path[0].l<=nose) return 0;
        for (let s of path) {
            const first=s.i?0:nose;
            let nearest=s.i?entry(s,p,R+1,0):INF, value=nearest<INF?-1:0;
            for (const e of foes) {
                const t=entry(s,e.next,R+1,first);
                if (t<nearest) {
                    nearest=t;
                    value=2+max(0,16-sqrt(gap(s,e.next,first)))*.04 +
                          max(0,15-sqrt(gap(s,e,first)))*.03 + 110/(e.d+110);
                }
            }
            if (value) return value;
        }
        return 0;
    }

    // A coarse search across headings also finds shooting lanes around corners.
    function aimPlan() {
        const instant=beam(weapon);
        const pad=instant?1:spec[weapon][0];
        let best=-INF, answer=null;
        function consider(a,exact) {
            const turn=abs(wrap(a-me.a));
            if (instant) {
                const score=laser(me,a,weapon==='chain');
                if (score<=0) return;
                const value=score*10 - 44*turn;
                if (value>best) {
                    best=value;
                    answer={a,e:enemy,bank:false,value};
                }
                return;
            }
            const paths=line(me.x,me.y,a,pad,665,3);
            if (paths[0].l<=nose) return;
            for (const s of paths) {
                if (s.i && gap(s,me)<sq(R+pad+3) && s.at<140) break;
                if (s.i && weapon==='homing') break;
                for (const e of foes) {
                    if (e.d>735) continue;
                    const time=clamp((s.at+clamp((e.x-s.x)*s.u+(e.y-s.y)*s.v,0,s.l)-nose)/spec[weapon][1],1,14);
                    const lead={x:e.x+e.vx*time*.78, y:e.y+e.vy*time*.78};
                    const g=sqrt(gap(s,e)), h=sqrt(gap(s,lead));
                    const m=min(g+min(9,h*.3),h+min(7,g*.12));
                    if (m>24) continue;
                    const l=s.at+clamp((e.x-s.x)*s.u+(e.y-s.y)*s.v,0,s.l);
                    if (weapon==='frag' && l>365) continue;
                    const score=122-.145*l-13*s.i-22*turn-1.12*m+
                        (e===enemy?12:0)+(exact?1:0);
                    if (score>best) {
                        best=score;
                        answer={a,e,bank:!!s.i,l,value:score};
                    }
                }
            }
        }
        for (const e of foes) {
            if (instant) consider(heading(me,e.next),true);
            else {
                consider(e.dir,true);
                const t=clamp((e.d-nose)/(spec[weapon][1]-e.closing),1,13);
                const p={x:e.x+t*e.vx*.78,y:e.y+t*e.vy*.78};
                consider(heading(me,p),true);
            }
        }
        if (weapon!=='laser' && (instant || enemy.d<660)) {
            const n=instant?328:88;
            const span=best>90?1.15:PI;
            for (let j=0;j<n;j++) consider(me.a+span*(2*j/n-1),false);
        }
        aim=answer;
        const e=answer?answer.e:enemy;
        battle=!!answer && (instant || (!goal.food && !goal.wait && (answer.l<475 || e.vis))
            || (e.vis && e.d<218 && goal.d>85) || (answer.l<173 && goal.d>62)
            || (goal.wait && goal.d<46 && e.d<375));
        if (battle) enemy=e;
        if (enemy.vis && enemy.d<330) lastFight=tick;
    }

    function predict(e) {
        const future=[];
        function add(th,tr,until,weight,afterTh=th,afterTr=0) {
            let p=e;
            const path=[e];
            for (let t=1;t<=30;t++) {
                p=t<=until?move(p,th,tr):move(p,afterTh,afterTr);
                path.push(p);
            }
            future.push({path,weight});
        }
        const consistent=abs(e.th-e.prevTh)<.22;
        add(e.th,e.t,4,consistent?3.5:2.2);
        if (weapon==='shell' && e===enemy) {
            for (const v of [1,-1]) {
                for (const t of [1,-1]) {
                    add(v,t,4,.85,v,0);
                    add(v,0,6,.6,v,t);
                    add(v,t,6,.6,-v,0);
                }
            }
        }
        add(e.th,0,12,1.15);
        add(0,0,30,.95);
        add(1,0,30,1.2);
        add(-1,0,30,1.2);
        for (const t of [-1,1]) {
            add(1,t,9,.7);
            add(-1,t,9,.7);
            add(e.th,e.t,3,.76,1,t);
            add(e.th,e.t,3,.76,-1,t);
        }
        // Weight evasive choices by how long they survive the rounds already in flight.
        const lane=[];
        for (const b of obs.bullets) {
            if (b.type==='homing' || dist(e,b)>388) continue;
            const [rad,speed,banks]=spec[b.type];
            const end=min(29,b.ttl-1);
            if (end<1) continue;
            const segs=line(b.x,b.y,atan2(b.vy,b.vx),rad,end*speed,banks-b.bounces);
            for (const s of segs) {
                if (b.owner===e.id && b.type!=='shrapnel' && !b.bounces && !s.i) continue;
                const finish=ceil((s.at+s.l)/speed);
                if (gap(s,e)>sq(finish*F+R+rad+12)) continue;
                const start=1+floor(s.at/speed);
                const g=sqrt(gap(s,e));
                if (g>R+rad+12+F*finish) continue;
                lane.push({s,speed,start,finish:min(end,finish),w:R+rad});
            }
        }
        if (lane.length) {
            for (const r of future) {
                let danger=0;
                for (const laneSeg of lane) {
                    const {s,speed,start,finish,w}=laneSeg;
                    for (let t=start;t<=finish;t++) {
                        const x=r.path[t].x-s.x,y=r.path[t].y-s.y;
                        const at=(t-1)*speed-s.at;
                        const d=sq(x*s.v-y*s.u)+sq(x*s.u+y*s.v-clamp(x*s.u+y*s.v,max(0,at),min(at+speed,s.l)));
                        if (d<sq(w+8)) {
                            danger=max(danger,(d<sq(w)?1:clamp((w+8-sqrt(d))*.097,0,1))*min(1,15/t));
                            if (danger>=1) break;
                        }
                    }
                    if (danger>=1) break;
                }
                r.weight*=1-.93*danger;
            }
        }
        let sum=0;
        for (const r of future) sum+=r.weight;
        for (const r of future) r.weight/=sum;
        e.future=future;
    }

    function shotQuality(p,a,type) {
        const [r,v]=spec[type], range=type==='frag'?325:type==='scatter'?500:720;
        const path=line(p.x,p.y,a,r,range,type==='homing'?1:5);
        if (path[0].l<=nose) return -1;
        const width=R+r;
        let best=-1;
        for (const e of foes) {
            if (e.d>range+125) continue;
            let hits=0, quick=0, early=0, supp=0, soft=0;
            for (const s of path) {
                const first=s.i?0:nose;
                const g=sqrt(gap(s,e,first));
                if (g>185) continue;
                let l=s.at+clamp((e.x-s.x)*s.u+(e.y-s.y)*s.v,first,s.l);
                const t=(l-nose)/v;
                const diff=sqrt(gap(s,{x:e.x+e.vx*min(15,t)*.65,y:e.y+e.vy*min(15,t)*.65},first));
                const off=min(diff+.15*g,g+.24*diff);
                const space=max(0,1.1-off/(40+min(t,22)));
                supp=max(supp,space*(1-.075*s.i)*min(1,260/(l+40)));
                if (type==='homing' && !s.i && s.l>90 && off<100) {
                    supp=max(supp,1.2-off*.009);
                }
                if (type==='frag' && off<48) supp=max(supp,1.25-off*.012);
            }
            if (e.d<385 && e.future) {
                for (let z of e.future) {
                    const q=z.path;
                    let good=false, near=100;
                    for (let s of path) {
                        const t0=max(1,1+floor((s.at-nose)/v)), t1=min(30,ceil((s.at+s.l-nose)/v));
                        if (t0>t1 || gap(s,e)>sq(width+F*t1+10)) continue;
                        for (let t=t0;t<=t1;t++) {
                            const u=q[t].x-s.x, w=q[t].y-s.y;
                            const along=nose+(t-1)*v-s.at;
                            const proj=u*s.u+w*s.v;
                            if (proj>along+v+width+12) {
                                t+=floor((proj-(along+v+width+12))/(v+F));
                                continue;
                            }
                            if (proj<along-width-12) break;
                            const d=sq(u*s.v-w*s.u)+sq(proj-clamp(proj,max(0,along),min(s.l,along+v)));
                            if (d<width*width) {
                                hits+=z.weight;
                                quick+=z.weight*max(0,1-t/23);
                                early+=z.weight*max(0,1-t/8);
                                good=true;break;
                            }
                            near=min(near,d-width*width);
                        }
                        if (good) break;
                    }
                    if (!good && near<95) soft+=z.weight*(1-near/95);
                }
            }
            const q=28*supp+35*hits+72*quick+120*early+18*soft;
            if (hits>.999 && early>.35) best=max(best,q+300);
            else best=max(best,q);
        }
        return best;
    }

    let seeker, nearestDanger;
    function layer() {
        return Array.from({length:HZ+1},()=>[]);
    }
    function mark(f,t,x,y,u,v,l,r,kind) {
        const reach=F*t+R+r+22+l;
        if (abs(x-me.x)>reach || abs(y-me.y)>reach) return;
        f[t].push({x,y,u,v,l,w:R+r,kind});
        if (f===field) {
            riskLoad++;
            if (sq(x-me.x)+sq(y-me.y)<sq(24+F*t*.55+R+r+l)) {
                atRisk=true;
                nearestDanger=min(nearestDanger,t);
            }
        }
    }
    // A decision spans three moves. Split continuous rays at tick boundaries and bounces.
    function project(f,b,start=1,kind=0) {
        const [r,v,m]=spec[b.type];
        const end=min(HZ-start+1,b.ttl-1);
        if (end<1 || dist(b,me)>F*HZ+end*v+60) return;
        const path=line(b.x,b.y,atan2(b.vy,b.vx),r,end*v,m-b.bounces);
        const friendly=b.owner===me.id, frag=b.type==='frag';
        for (const s of path) {
            const counts=!friendly || s.i || b.bounces || b.type==='shrapnel';
            const first=floor(s.at/v), lastT=min(end,ceil((s.at+s.l)/v));
            for (let j=first;j<lastT;j++) {
                const k=max(0,j*v-s.at), l=min(s.l,(j+1)*v-s.at);
                const x=s.x+s.u*k, y=s.y+s.v*k;
                if (counts) mark(f,start+j,x,y,s.u,s.v,l-k,r,kind);
                if (frag && !friendly && b.age+j+1>=C.fragArmTicks)
                    mark(f,start+j,x,y,s.u,s.v,l-k,37,3);
            }
        }
        if (frag && b.ttl+start<=HZ && b.ttl>1) {
            const s=path[path.length-1];
            if (s.at+s.l>=end*v-.001)
                burst(f,s.x+s.l*s.u,s.y+s.l*s.v,atan2(s.v,s.u),b.ttl+start,kind);
        }
    }
    function burst(f,x,y,a,t,kind) {
        for (let i=0;i<C.shrapnelCount;i++) {
            const h=a+i*TAU/C.shrapnelCount;
            project(f,{x,y,vx:cos(h),vy:sin(h),owner:me.id,bounces:0,
                type:'shrapnel',ttl:C.shrapnelTTL},t,kind);
        }
    }

    function seekerStep(b,t,x,y) {
        if (t>=b.ttl || b.bounces>C.maxBounces) return 1000;
        let u=b.u,v=b.v;
        if (b.age+t-1>=9) {
            let dx=x-b.x,dy=y-b.y,best=b.owner===me.id?INF:dx*dx+dy*dy;
            for (const e of foes) if (e.id!==b.owner) {
                const nx=e.x+e.vx*min(t,9)-b.x,ny=e.y+e.vy*min(t,9)-b.y;
                const d=nx*nx+ny*ny;
                if (d<best) {best=d;dx=nx;dy=ny;}
            }
            if (best<INF) {
                const h=atan2(v,u), a=h+clamp(wrap(atan2(dy,dx)-h),-C.homingTurn/C.hz,C.homingTurn/C.hz);
                u=cos(a);v=sin(a);
            }
        }
        let d=C.homingSpeed/C.hz, gap=1e5;
        for (let j=0;j<3 && d>1e-7;j++) {
            const l=ray(b.x,b.y,u,v,C.bulletRadius,d);
            if (b.bounces || b.owner!==me.id) {
                const a=x-b.x, c=y-b.y;
                const p=clamp(a*u+c*v,0,l);
                gap=min(gap,sq(a-u*p)+sq(c-v*p));
            }
            b.x+=u*l;b.y+=v*l;
            if (!flip || ++b.bounces>C.maxBounces) break;
            if (flip&1) {u=-u;b.x+=u>0?.001:-.001;}
            if (flip&2) {v=-v;b.y+=v>0?.001:-.001;}
            d-=l;
        }
        b.u=u;b.v=v;
        return sqrt(gap)-R-C.bulletRadius;
    }
    function cloneHoming(b) {
        return {x:b.x,y:b.y,u:b.vx/C.homingSpeed,v:b.vy/C.homingSpeed,age:b.age,
                ttl:b.ttl,owner:b.owner,bounces:b.bounces};
    }

    function opponentLines(e) {
        if (!e.vis || e.d>420 && !beam(e.gun)) return;
        const when=1+e.wait;
        if (when>10 || e.facing>A*max(when,1)+.07+(e.gun==='scatter'?38:14)/e.d) return;
        const p={x:e.x+e.vx*when,y:e.y+e.vy*when};
        const base=e.a+clamp(wrap(heading(p,me)-e.a),-A*when,A*when);
        const speed=beam(e.gun)?0:spec[e.gun][1];
        const pad=speed?spec[e.gun][0]:1;
        const num=e.gun==='scatter'?2:0;
        for (let i=-num;i<=num;i++) {
            const a=base+i*C.scatterSpread;
            const d=ray(p.x,p.y,cos(a),sin(a),pad,speed?min((HZ-when+1)*speed+nose,e.d+135):C.laserRange);
            if (d<=nose) continue;
            const ux=cos(a),uy=sin(a);
            if (!speed) mark(field,when,p.x+ux*nose,p.y+uy*nose,ux,uy,d-nose,pad,4);
            else {
                for (let j=when;j<=HZ;j++) {
                    const k=nose+(j-when)*speed;
                    if (k>=d) break;
                    mark(field,j,p.x+ux*k,p.y+uy*k,ux,uy,min(speed,d-k),pad,2);
                }
            }
        }
    }
    function forecast() {
        field=layer(); atRisk=false; nearestDanger=INF; riskLoad=0;
        seeker=null;
        for (const b of obs.bullets) {
            if (b.type==='homing') {
                if (dist(b,me)>HZ*(F+spec.homing[1])+50) continue;
                if (!seeker && b.owner!==me.id && dist(b,me)<245) {
                    seeker=b; atRisk=true; nearestDanger=min(nearestDanger,9);
                } else {
                    let z=cloneHoming(b);
                    for (let t=1;t<=HZ && t<z.ttl;t++) {
                        const x=z.x,y=z.y;
                        seekerStep(z,t,me.x,me.y);
                        if (z.bounces>C.maxBounces) break;
                        if (z.owner!==me.id || z.bounces) {
                            const l=dist(z,{x,y})||.0001;
                            mark(field,t,x,y,(z.x-x)/l,(z.y-y)/l,l,4,t>9?5:0);
                        }
                    }
                }
            } else if (b.type==='frag' && b.ttl===1) {
                burst(field,b.x,b.y,atan2(b.vy,b.vx),2,0);
            } else project(field,b,1,b===bomb?1:0);
        }
        for (const e of foes) opponentLines(e);
    }

    const decay=[0], severity=[0];
    for (let t=1;t<=42;t++) {
        decay[t]=1/(1+.009*t*t);
        severity[t]=t<=3?3e6/t:t<=6?400000/t:t<=12?18000/(t-5):18000/sq(t-10)+95;
    }
    function danger(set,x,y,t,det) {
        let cost=0;
        for (let j=0;j<set.length;j++) {
            const b=set[j], a=x-b.x,c=y-b.y, reach=b.w+14+b.l;
            if (abs(a)>reach || abs(c)>reach || (det && b.kind===1)) continue;
            const along=clamp(a*b.u+c*b.v,0,b.l);
            const d=sq(a-along*b.u)+sq(c-along*b.v);
            if (d>sq(b.w+13)) continue;
            const g=sqrt(d)-b.w;
            if (b.kind===2 || b.kind===4) {
                const penalty=g<0 ? 6+min(21,-g*2) : max(0,6-g*.62);
                cost+=penalty*(b.kind===4 ? 7 : (t<11?2.5:1))*decay[t];
            } else if (b.kind===3) {
                cost+=max(0,11-g)*.54*decay[t];
            } else if (g<=.015) {
                cost+=b.kind===5 ? 20*decay[t] : severity[t] + (12-g)*decay[t];
            } else {
                cost+=sq(max(0,12-g))*.037*decay[t];
            }
        }
        return cost;
    }

    function ownField(p,a) {
        const f=layer();
        const [pad,spd,_,ttl]=spec[weapon];
        const n=weapon==='scatter'?2:0;
        let count=0;
        for (let i=-n;i<=n;i++) {
            const h=a+i*C.scatterSpread,u=cos(h),v=sin(h);
            ray(p.x,p.y,u,v,pad,nose);
            if (flip) continue;
            const b={x:p.x+u*nose,y:p.y+v*nose,vx:u*spd*C.hz,vy:v*spd*C.hz,
                     type:weapon,ttl,age:0,bounces:0,owner:me.id};
            if (weapon==='homing') {
                const z=cloneHoming(b);
                for (let t=1;t<=HZ;t++) {
                    seekerStep(z,t,me.x,me.y);
                    if (z.bounces>C.maxBounces) break;
                    if (z.bounces) mark(f,t,z.x,z.y,0,0,0,pad+1,t>12?5:0);
                }
            } else project(f,b);
            count++;
        }
        return count?f:null;
    }

    function triggerPlan() {
        if (!bomb || bomb.age<C.fragArmTicks || bomb.ttl===1) return null;
        let q=0;
        for (const e of foes) {
            const d=dist(e,bomb);
            if (d<100 && clear(e,bomb,3)) {
                const away=(e.x-bomb.x)*bomb.vx+(e.y-bomb.y)*bomb.vy<0;
                q=max(q,d<40?162:d<52?91:away||d<68?44:18);
            }
        }
        if (q===0 && (bomb.age>24 || bomb.ttl<14) && dist(me,bomb)>120) q=22;
        if (!q) return null;
        const f=layer();
        burst(f,bomb.x,bomb.y,atan2(bomb.vy,bomb.vx),2,0);
        return {f,q};
    }

    function shotOptions() {
        const options=[];
        if (!ready || bomb) return options;
        if (beam(weapon)) {
            for (const th of [0,-1,1]) {
                let b=0, turn=0;
                for (let i=-16;i<=16;i++) {
                    const tr=i/16;
                    const p=move(me,th,tr);
                    const q=laser(p,p.a,weapon==='chain');
                    if (q>b) {b=q;turn=tr;}
                }
                if (b>0) options.push({th,tr:turn,value:4800+110*b,f:null});
            }
            return options;
        }
        if (foes[0].d>760 || (weapon==='frag' && foes[0].d>355)) return options;
        for (const e of foes) if (e.d<385) predict(e);
        const ranked=[];
        function assess(tr) {
            const angle=me.a+tr*A;
            let q=shotQuality(me,angle,weapon);
            if (weapon==='scatter') {
                let total=max(0,q);
                for (const i of [-2,-1,1,2]) {
                    let w=shotQuality(me,angle+i*C.scatterSpread,weapon);
                    q=max(q,w);
                    total+=max(0,w);
                }
                q=q*.85+total*.53;
            }
            if (weapon==='homing' && q>12) q+=22;
            if (weapon==='frag' && q>18) q+=15;
            const threshold=weapon==='scatter'?38:weapon==='frag'?25:weapon==='homing'?19:
                (battle && enemy.d<135?23:foes.length===1?8:12);
            if (q>threshold) ranked.push({tr,q});
        }
        const n=weapon==='scatter'?6:10;
        for (let i=-n;i<=n;i++) assess(i/n);
        if (aim && abs(wrap(aim.a-me.a))<=A) assess(wrap(aim.a-me.a)/A);
        ranked.sort((a,b)=>b.q-a.q);
        const chosen=[];
        for (let k of ranked) {
            if (chosen.length>=3 || k.q<ranked[0].q*.45) break;
            if (chosen.some(t=>abs(t-k.tr)<.45)) continue;
            chosen.push(k.tr);
            for (let th of [-1,1,0]) {
                const p=move(me,th,k.tr);
                const f=ownField(p,p.a);
                if (!f) continue;
                const q=weapon==='shell' && enemy.d<170 ? shotQuality(p,p.a,weapon) : k.q;
                if (q<=0) continue;
                options.push({th,tr:k.tr,value:q*1.15+17,f});
            }
        }
        return options;
    }

    function maneuverValue(m,p) {
        const th=m.th,tr=m.tr, shot=m.value, firing=m.fire || pulse;
        const e=enemy, delta=dist(p,e)-e.d;
        let score = shot;
        if (pulse && !shot) {
            const s=move(me,th,tr);
            const q=laser(s,s.a,true);
            if (q<0) score-=1e6;
            if (q>0) score+=4800+110*q;
        }
        if (goal.food || pickups.length) {
            for (const b of pickups) if (dist(p,b)<R+C.pickupRadius) {
                score+=beam(b.type)?113:55;
            }
            if (m.fire && !bomb && pickups.some(b=>dist(b,move(me,th,tr))<R+C.pickupRadius)) score-=2000;
        }
        const nav=goal.dir, progress=goal.d-dist(p,goal.p);
        if (battle) {
            const h=aim.bank || beam(weapon) ? aim.a : heading(p,e)+wrap(aim.a-e.dir);
            const err=abs(wrap(h-p.a));
            const attention=beam(weapon)?115:firing?29:reload>=4?55:94;
            score-=attention*err;
            let preferred=foes.length>1?180:140;
            const angle=abs(wrap(me.a-e.dir));
            const away=e.facing>1.28+max(0,angle-.4);
            if (away && angle<.95 || e.wait>=6 && e.d<170 && angle<.65 && !reload) preferred=64;
            if (aim.bank && !e.vis) preferred=95;
            if (beam(weapon)) preferred=250;
            if (weapon==='scatter' && e.facing>.5) preferred=125;
            if (force && e.d>120) preferred-=45;
            if (e.gun==='scatter') preferred+=75;
            if (e.d<130 && away && angle<.65 && (firing || reload<6)) preferred=33;
            score+=(abs(e.d-preferred)-abs(e.d+delta-preferred))*(e.d<preferred?.87:.66);
            if (!e.vis && !goal.wait) score+=progress*.48;
            if (goal.food || goal.wait) score+=.92*progress;
        } else {
            const err=abs(wrap(nav-p.a));
            const back=PI-err;
            const driveBack=(goal.d<154 || goal.wait && e.vis) && abs(wrap(nav-me.a))>1.85 && tick>=recover;
            const stop=goal.wait && goal.d<24;
            if (stop) {
                score-=.38*dist(me,p)+26*abs(wrap(e.dir-p.a));
            } else {
                score+=progress*(goal.food?1.39:goal.wait?1.23:1.04);
                score-=(driveBack?back:err)*(goal.d<35?17:38);
                if (abs(th)<.1 && progress<=0 && err<.5) score-=3;
                if (goal.food && beam(goal.food.type)) score+=.45*progress;
                if (!goal.food && !e.vis && e.d<170 && e.maze<300)
                    score-=18*abs(wrap(heading(p,e)-p.a));
            }
        }
        for (const z of foes) {
            if (z.d>350 && !beam(z.gun)) continue;
            const d=dist(z,p), change=d-z.d;
            const face=abs(wrap(z.a-heading(z,p)));
            const turn=abs(wrap(p.a-heading(p,z)));
            const predicted=z.d+z.closing*3;
            const sees=z.vis || (d<245 || beam(z.gun)) && clear(z,p,beam(z.gun)?1:4);
            if (!sees) {
                if (d<155 && z.maze<250 && !(goal.food && goal.d<65))
                    score+=change*max(0,1.1-face)*.7;
                continue;
            }
            const hostile=clamp(1.52-face,0,1);
            if (beam(z.gun) && shot<4000) {
                if (clear(z,p,1)) {
                    score-=max(0,1.65-face)*78;
                    if (face<.49) score-=185;
                }
                if (!z.vis) score-=180*hostile;
                if (face<1.5) {
                    score-=85*hostile;
                    score+=min(.85,face)*55;
                }
                if (!clear(z,p,1)) score+=200;
            }
            const risk=hostile*(z.gun==='scatter'?1.7:1);
            if (risk>0 && shot<390) {
                const need=clamp((223-predicted)/80,0,1.35);
                const side=abs(sin(turn));
                const immediate=clamp((1.03-face)*1.6,0,1);
                score+=risk*need*(change*1.72 + side*(14+immediate*25));
                score-=risk*need*max(0,147-d)*.42;
                if (!z.vis && face<1 && d<180) score-=62;
                if (face<.55 && d<183 && !beam(z.gun)) {
                    const live=z.wait<5?1:.6;
                    const bad=max(0,163-d-39*side+12*(1-cos(turn)));
                    score-=.94*bad*live;
                    score+=live*min(1,(183-d)/58)*min(14,abs(sin(face)*d))*.6;
                }
                if (d<180 && turn>1.25 && face<.72) score+=change;
            }
            if (z!==e && d<260) score+=change*.84;
            if (goal.wait && z.vis && !clear(p,z,4)) score+=28;
            if (d<60 && !firing) score-=(60-d)*1.1;
        }
        return score;
    }

    const tails=[];
    for (const v of [-1,1]) {
        tails.push([v,0,0,v,0]);
        for (const r of [-1,1]) {
            for (const d of [3,6,12,24]) tails.push([v,r,d,v,0]);
            tails.push([v,r,6,v,-r]);
        }
    }
    tails.push([0,0,30,0,0]);
    const fan=[[1,0],[1,1],[1,-1],[-1,0],[-1,1],[-1,-1],[0,1],[0,-1],[0,0]];
    let hitTime, continuePlan=null;
    function run(m,start,tail,limit,step=0,end=3,out=null) {
        let {x,y,a}=start;
        const sw=tail?step+tail[2]:end;
        let th=tail?tail[0]:m.th, tr=tail?tail[1]:m.tr;
        let v=th<0?th*B:th*F, da=tr*A;
        let z=seeker ? (step===0?cloneHoming(seeker):{...start.z}):null;
        let total=0;
        hitTime=INF;
        for (let t=step+1;t<=end;t++) {
            if (t===sw+1) {
                th=tail[3]; tr=tail[4]; v=th<0?th*B:th*F; da=tr*A;
            }
            a+=da;
            if (v!==0) {
                let u=x+v*cos(a), w=y+v*sin(a);
                if (!free(u,y)) u=x;
                if (!free(u,w)) w=y;
                if (foes[0].d<35+F*t*2) {
                    for (const e of foes) {
                        if (sq(u-e.x-e.vx*min(t,5))+sq(w-e.y-e.vy*min(t,5))<4*R*R) {
                            u=x;w=y;break;
                        }
                    }
                }
                x=u;y=w;
            }
            let c=field[t].length?danger(field[t],x,y,t,m.det):0;
            if (m.f && m.f[t].length) c+=danger(m.f[t],x,y,t,false);
            if (z) {
                const g=seekerStep(z,t,x,y);
                if (g<0) c+=severity[t];
                else if (g<18) c+=.12*sq(18-g)*decay[t];
            }
            total+=c;
            if (c>=severity[t] && hitTime===INF) hitTime=t;
            if (step && (total>limit || hitTime<INF)) break;
        }
        if (!step) m.p={x,y,a,z};
        if (out) {out.x=x;out.y=y;out.a=a;out.z=z;}
        return total;
    }

    // Rescue search keeps distinct positions and headings alive instead of committing
    // to the locally cheapest arc. The remaining controls serve as a fallback next turn.
    const pool=[];
    let poolUsed=0;
    function escape(roots,best) {
        const width=seeker?16:riskLoad>400?24:40;
        let open=[];
        for (const m of roots) {
            if (m.now>=severity[3] || m.base-9<=best) continue;
            open.push({m,p:m.p,v:m.base-9,parent:null,cmd:null});
        }
        let answer=null;
        let fallback=null;
        for (let t=3;t<HZ && open.length;t+=3) {
            const children=[];
            for (const z of open) {
                const m=z.m;
                for (const cmd of fan) {
                    let state=pool[poolUsed];
                    if (!state) {
                        state={m:null,p:{x:0,y:0,a:0,z:null},v:0,parent:null,cmd:null,rank:0,key:0};
                        pool.push(state);
                    }
                    const p=state.p;
                    const v=z.v-run(m,z.p,cmd,z.v-best,t,t+3,p);
                    if (v<=best) continue;
                    if (hitTime<INF) {
                        if (!fallback || v>fallback.v) fallback={m,v,parent:z,cmd};
                        continue;
                    }
                    let hint=0;
                    for (let u=t+5;u<=min(t+11,HZ);u+=3) {
                        hint+=min(16,danger(field[u],p.x,p.y,u,m.det));
                        if (m.f) hint+=min(12,danger(m.f[u],p.x,p.y,u,false));
                    }
                    const key=round(p.x/8)+256*round(p.y/8)+65536*round(p.a*3.6);
                    const rank=clamp(v-best,0,65)*.10-.43*hint+.017*v;
                    state.m=m;state.v=v;state.parent=z;state.cmd=cmd;
                    state.rank=rank;state.key=key;
                    poolUsed++;
                    children.push(state);
                }
            }
            if (t+3===HZ) {
                for (const child of children) if (child.v>best) {
                    best=child.v; answer=child;
                }
                break;
            }
            children.sort((a,b)=>b.rank-a.rank);
            const seen=new Set();
            open=[];
            for (let c of children) {
                if (seen.has(c.key)) continue;
                seen.add(c.key);open.push(c);
                if (open.length>=width) break;
            }
        }
        return answer || fallback;
    }

    function decide() {
        const roots=[];
        function add(th,tr,fire=false,value=0,f=null,det=false) {
            const m={th,tr,fire,value,f,det,tail:null};
            m.now=run(m,me,null,INF);
            m.base=maneuverValue(m,m.p)-m.now;
            roots.push(m);
        }
        const steer=clamp(wrap((battle ? aim.a : goal.dir)-me.a)/(A*D));
        const turns=[0,1,-1];
        if (abs(steer)<.99 && abs(steer)>.01) turns.push(steer);
        if (atRisk || pulse) {
            turns.push(-.52,.52);
            if (nearestDanger<=6) turns.push(-.78,.78,-.25,.25);
        }
        const det=triggerPlan();
        for (let r of turns) {
            for (let v of [1,-1,0]) {
                add(v,r);
                if (det && (abs(r)===1 || !r || r===steer)) add(v,r,true,det.q,det.f,true);
            }
            if (nearestDanger<=6) {
                add(.51,r);add(-.51,r);
            }
        }
        const shots=shotOptions();
        // An immediate winning pulse need only survive the simultaneous hit check.
        if (beam(weapon) && foes.length===1 && shots.length) {
            let best=null;
            for (const q of shots) {
                const u=move(me,q.th,q.tr);
                if (danger(field[1],u.x,u.y,1,false)>=severity[1]) continue;
                if (seeker && seekerStep(cloneHoming(seeker),1,u.x,u.y)<0) continue;
                if (!best || best.value<q.value) best=q;
            }
            if (best) return {throttle:best.th,turn:best.tr,fire:!pulse};
        }
        for (let q of shots) add(q.th,q.tr,!pulse,q.value,q.f);
        if (prior && prior[2]===0) prior=[prior[3],prior[4],27,prior[3],0];
        if (prior) add(prior[0],prior[1]);
        let backup=null;
        if (continuePlan && continuePlan.length) {
            add(continuePlan[0][0],continuePlan[0][1]);
            backup=roots[roots.length-1];
        }
        roots.sort((a,b)=>b.base-a.base);
        let best=-INF*10, chosen=roots[0];
        let count=0;
        const budget=(seeker?208:riskLoad>520?230:riskLoad>350?360:625);
        for (let m of roots) {
            if (m.base<best) break;
            if ((!riskLoad && !seeker && !m.f) || m.now>=severity[3]) {
                if (m.base>best) {best=m.base;chosen=m;}
                continue;
            }
            let low=INF, ok=0, scans=0;
            function tryTail(tail) {
                const q=run(m,m.p,tail,max(low,25),3,HZ);
                count++;scans++;
                if (q<21 && hitTime>14) ok++;
                if (q<low) {
                    low=q;
                    m.tail=tail;
                }
            }
            if (prior && m.th===prior[0] && m.tr===prior[1]) {
                tryTail([prior[0],prior[1],max(0,prior[2]-D),prior[3],prior[4]]);
            }
            for (let t of tails) {
                tryTail(t);
                if (count>budget && (scans>=5 || low<.01)) break;
            }
            if (m===backup) {
                let p=m.p, q=0;
                for (let j=1;j<HZ/3;j++) {
                    let n={};
                    q+=run(m,p,continuePlan[min(j,continuePlan.length-1)],INF,j*3,j*3+3,n);
                    if (hitTime<INF || q>=low) break;
                    p=n;
                }
                if (q<low && hitTime===INF) {m.saved=true;low=q;}
            }
            const penalty=low+(atRisk || m.f ? 17*sq(1-ok/scans):0);
            m.score=m.base-penalty;
            if (m.score>best) {best=m.score;chosen=m;}
        }
        if (atRisk && best<roots[0].base-17 && best>-severity[3]) {
            const saved=escape(roots,best);
            if (saved) {
                chosen=saved.m;
                chosen.tail=null;
                continuePlan=[];
                for (let z=saved;z && z.cmd;z=z.parent) continuePlan.unshift(z.cmd);
                chosen.saved=true;
            } else if (chosen.saved) continuePlan.shift();
        } else if (chosen.saved) continuePlan.shift();
        while (poolUsed) {
            const state=pool[--poolUsed];
            state.m=null;state.parent=null;
        }
        if (!chosen.saved) continuePlan=null;
        prior=chosen.saved?null:chosen.tail;
        lastMe={x:me.x,y:me.y,th:chosen.th};
        return {throttle:chosen.th,turn:chosen.tr,fire:chosen.fire};
    }
    return {step(o) {
        observe(o);
        if (!foes.length) return {throttle:0,turn:0,fire:false};
        objectives();
        aimPlan();
        forecast();
        return decide();
    }};
}
