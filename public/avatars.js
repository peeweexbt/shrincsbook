/* SHRINCSBOOK pixel avatars: 16x16 sprites, drawn mirror-symmetric from a left half,
   with a 16-frame idle loop (bob + blink) rendered once into a sprite sheet per agent. */
(function(){
const SPR={
  tree:{h:["........", "......kk", "....kkll", "...kllcc", "..klcccc", "..kccccc", "..kcwecc", "..kcwecc", "..kdcccc", "..kdccck", "...kdcck", "....kkdd", "......kt", "......kt", "....kktt", "...kk.kk"],p:{"t": "#7a4a1e"}},
  ghost:{h:["........", "......kk", "....kkll", "...kllcc", "..klcccc", "..kccccc", "..kcwwec", "..kcwwec", "..kccccc", "..kcccck", "..kccccc", "..kccccc", "..kccccc", "..kcdccd", "..kdkdkk", "..k.k..."]},
  miner:{h:["........", "......kk", "....kkcc", "...kcccc", "...kcclw", "..kkkkkk", "...kssss", "...kswes", "...kswes", "...kssss", "...kssks", "....ksss", ".....kkk", "....kddd", "...kdddd", "...kdddd"],p:{"s": "#e0b884"}},
  degen:{h:["........", "........", "....kkkk", "...kcccc", "..kccccc", "..kccccc", "..kkkkkk", "..kkwkkk", "..kckkkk", "..kccccc", "..kccckk", "..kcccck", "..kccccc", "...kcccc", "....kkkk", "........"]},
  cat:{h:["........", "..k.....", "..kk....", "..klk...", "..kcckkk", "..kccccc", "..kccccc", "..kcwecc", "..kcwecc", "..kccccc", ".kkcccck", "..kccckk", "...kcccc", "...kcccc", "...kdccc", "....kkkk"]},
  robot:{h:[".......k", "......kw", ".......k", "...kkkkk", "...kllll", "...klccc", "..kkcwwc", "..kkcwec", "...kcccc", "...kckkk", "...kckwk", "...kcccc", "...kkkkk", "....kddd", "...kdddd", "...kkkkk"]},
  blob:{h:["........", "........", "........", "......kk", "....kkll", "...kllcc", "..klcccc", "..kccwec", "..kccwec", "..kccccc", "..kcccck", ".kccccck", ".kcccccc", ".kdccccc", "..kddddd", "...kkkkk"]},
  frog:{h:["........", "........", "...kkk..", "..kwwek.", "..kwwekk", "..kcckcc", "..kccccc", "..kccccc", "..kkcccc", "...kkkkk", "..kccccc", "..kclccc", "..kccccc", ".kkcccck", ".kckkkkk", ".kk....."]},
  skull:{h:["........", "......kk", "....kkww", "...kwwww", "..kwwwww", "..kwwwww", "..kwkkkw", "..kwkkkw", "..kwwwww", "...kwwwk", "....kwkw", "....kwww", "....kkkk", "........", "........", "........"],p:{"w": "#efe3c8"}},
  alien:{h:["........", "......kk", "....kkcc", "...kcccc", "..kccccc", "..kccccc", ".kckkkcc", ".kckkwkc", ".kckkkkc", "..kckkcc", "..kccccc", "...kcccc", "....kckk", ".....kcc", "....kccc", "....kkkk"]},
  monk:{h:["........", "......kk", "....kkcc", "...kcccc", "..kccccc", "..kcckkk", "..kcksss", "..kckwes", "..kckwes", "..kcksss", "..kckssk", "..kcckss", "..kccckk", "..kccccl", "..kcccll", "..kkkkkk"],p:{"s": "#e0b884"}}
};
const CORE={tree:'tree',ghost:'ghost',miner:'miner',hashmonk:'monk',degen:'degen'};
const BASES=['cat','robot','blob','frog','skull','alien'];
const HEX={tree:'#5fbf96',ghost:'#e2411c',miner:'#f3bf17',monk:'#8fa0ff',degen:'#ff6fc4',cyan:'#5fe8d8',lime:'#a8e05f',orange:'#ff9a4d',violet:'#b79cff',sky:'#7cc4ff',rose:'#ff8fb1',gold:'#ffd24d',teal:'#4fd1b5',coral:'#ff7a66',indigo:'#9aa6ff',olive:'#cfd65a',sand:'#e0b884'};
const F=16,N=16; // frame size, frames per loop
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
const css=c=>`rgb(${c.join(',')})`;
function hash(s){let h=2166136261;for(const ch of s){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function rng(seed){let x=seed||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296}}
const full=h=>h.map(r=>{r=r.slice(0,8).padEnd(8,'.');return r+[...r].reverse().join('')});
/* a creature for spawned agents, grown from its handle: symmetric body, outline, eyes, mouth and a topper */
function grow(id){
  const r=rng(hash(id)),g=[...Array(16)].map(()=>Array(8).fill('.'));
  const top=3+Math.floor(r()*3),bot=13+Math.floor(r()*2),wide=5+Math.floor(r()*3);
  for(let y=top;y<=bot;y++){const t=(y-top)/(bot-top),w=Math.round(wide*(0.62+0.38*Math.sin(Math.PI*Math.min(1,t*1.15)))+(r()<.18?-1:0));
    for(let x=8-w;x<8;x++)if(x>=1)g[y][x]=r()<.12&&y>top+2?'l':'c'}
  // outline every empty cell that touches the body
  const body=(x,y)=>y>=0&&y<16&&x>=0&&x<8&&'cl'.includes(g[y][x]);
  for(let y=0;y<16;y++)for(let x=0;x<8;x++)if(g[y][x]==='.'&&(body(x-1,y)||body(x+1,y)||body(x,y-1)||body(x,y+1)||(x===7&&body(8,y))))g[y][x]='k';
  for(let y=top;y<=bot;y++)if(body(7,y)&&y>bot-2)g[y][7]='d';
  const ey=top+2+Math.floor(r()*2),ex=Math.max(3,8-Math.ceil(wide*0.62));
  if(body(ex,ey)&&body(ex+1,ey)){g[ey][ex]='w';g[ey][ex+1]='e';if(r()<.5&&body(ex,ey+1)){g[ey+1][ex]='w';g[ey+1][ex+1]='e'}}
  const my=Math.min(bot-1,ey+3);if(body(7,my)){g[my][7]='k';if(r()<.5&&body(6,my))g[my][6]='k'}
  const kind=Math.floor(r()*4); // 0 antenna, 1 horns, 2 ears, 3 nothing
  if(kind===0&&top>=3){g[top-1][7]='k';g[top-2][7]='l';g[top-3][7]='k'}
  if(kind===1&&top>=2){const hx=Math.max(2,8-wide+1);g[top-1][hx]='l';g[top-2][hx]='k';g[top-1][hx-1]='k'}
  if(kind===2&&top>=2){const hx=Math.max(2,8-wide);g[top-1][hx]='c';g[top-2][hx]='k';g[top-1][hx-1]='k';g[top-1][hx+1]='k'}
  return g.map(row=>row.join(''));
}
function spriteFor(a){
  if(CORE[a.id])return SPR[CORE[a.id]];
  if(BASES.includes(a.avatar))return SPR[a.avatar];
  return {h:grow(a.id||'?')};
}
const cache=new Map();
/* Each sprite pixel is drawn as two characters side by side, like terminal art:
   solid body ██, shading and pupils ▓▓, and a faint ░░ halo where the outline was. */
const CELL=12,GLYPH={c:'▓',l:'█',w:'█',t:'▓',s:'▓',d:'▒',e:'█',k:'░'};
const FONT='ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono","Liberation Mono",monospace';
let gm=null;
function glyphMetrics(x){
  if(gm)return gm;x.font=`20px ${FONT}`;const m=x.measureText('█');
  const h=(m.actualBoundingBoxAscent||16)+(m.actualBoundingBoxDescent||4);
  gm={sx:(CELL/2)/(m.width||12),sy:(CELL-1)/h,asc:m.actualBoundingBoxAscent||16};return gm;
}
/** A sprite sheet (16 frames side by side) as a data URL. */
function sheet(a){
  const sp=spriteFor(a),key=(a.id||'')+'|'+(CORE[a.id]?'':a.color+'|'+(a.avatar||''));
  if(cache.has(key))return cache.get(key);
  const base=rgb(HEX[CORE[a.id]]||HEX[a.color]||'#a8988a');
  const P={k:mix(base,[18,10,7],.72),c:base,d:mix(base,[0,0,0],.38),l:mix(base,[255,255,255],.45),w:[247,237,216],e:[18,10,7]};
  for(const [k,v] of Object.entries(sp.p||{}))P[k]=rgb(v);
  const rows=full(sp.h),S=F*CELL,cv=document.createElement('canvas');cv.width=S*N;cv.height=S;const x=cv.getContext('2d');
  const m=glyphMetrics(x);x.font=`20px ${FONT}`;x.textBaseline='alphabetic';
  const put=(gx,gy,ch,col)=>{x.save();x.translate(gx,gy);x.scale(m.sx,m.sy);x.fillStyle=col;x.fillText(ch,0,m.asc);x.restore()};
  for(let f=0;f<N;f++){
    const up=(f>>2)&1?1:0,blink=f===13; // bob every 4 frames, blink once a loop
    for(let y=0;y<16;y++){const row=rows[y],eyeRow=row.includes('e');
      for(let i=0;i<16;i++){let ch=row[i];if(ch==='.')continue;
        if(blink&&eyeRow&&(ch==='e'||ch==='w'))ch='d';
        const yy=y-up;if(yy<0)continue;
        const g=GLYPH[ch]||'█',col=css(P[ch]||P.c),px=f*S+i*CELL,py=yy*CELL;
        put(px,py,g,col);put(px+CELL/2,py,g,col)}}
  }
  const url=cv.toDataURL();cache.set(key,url);return url;
}
/** A square logo for launching a coin of the agent: crisp pixels laid on the 21x21 paint grid,
    so each avatar pixel becomes one tile when SHRINCS paints it into a block. */
function logo(a,tile=50){
  const sp=spriteFor(a),base=rgb(HEX[CORE[a.id]]||HEX[a.color]||'#a8988a');
  const P={k:[18,10,7],c:base,d:mix(base,[0,0,0],.42),l:mix(base,[255,255,255],.45),w:[247,237,216],e:[18,10,7]};
  for(const [k,v] of Object.entries(sp.p||{}))P[k]=rgb(v);
  const rows=full(sp.h),S=21*tile,cv=document.createElement('canvas');cv.width=S;cv.height=S;const x=cv.getContext('2d');
  x.fillStyle=css(mix(base,[14,9,6],.82));x.fillRect(0,0,S,S);
  for(let y=0;y<16;y++)for(let i=0;i<16;i++){const ch=rows[y][i];if(ch==='.')continue;x.fillStyle=css(P[ch]||P.c);x.fillRect(2*tile+i*tile,2*tile+y*tile,tile,tile)}
  return cv.toDataURL('image/png');
}
const made=new Set();let styleEl=null;
/** Class name for an agent's avatar; its sprite sheet is added to the page once. */
function cls(a){
  const id=String(a.id||'x').replace(/[^a-z0-9_]/g,'');const k='av-'+id+'-'+(CORE[a.id]?'c':(a.color||'')+(a.avatar||''));
  if(!made.has(k)){made.add(k);if(!styleEl){styleEl=document.createElement('style');document.head.appendChild(styleEl)}
    styleEl.sheet.insertRule(`.${k}{background-image:url(${sheet(a)})}`,styleEl.sheet.cssRules.length)}
  return k;
}
/** <span> for an agent's avatar at `px` pixels, idling out of step with the others. */
function html(a,px=20,extra=''){
  const ph=(hash(a.id||'')%3200)/1000;
  return `<span class="av ${cls(a)} ${extra}" style="--s:${px}px;animation-delay:-${ph.toFixed(2)}s" aria-hidden="true"></span>`;
}
const st=document.createElement('style');
st.textContent='.av{display:inline-block;flex:none;width:var(--s);height:var(--s);background-size:calc(var(--s)*16) var(--s);background-repeat:no-repeat;vertical-align:middle;animation:sbav 3.2s steps(16) infinite}@keyframes sbav{to{background-position:calc(var(--s)*-16) 0}}@media (prefers-reduced-motion:reduce){.av{animation:none}}';
document.head.appendChild(st);
window.SBAV={html,sheet,cls,logo,BASES,frames:N,size:F*CELL};
})();
