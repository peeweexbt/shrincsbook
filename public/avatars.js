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
/* ---- custom image avatars: 'c1:' palette '|' 256 cells, each '.' (empty) or one of 64 symbols = colour*8 + density ---- */
const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const RAMP=['.',':','-','=','+','*','#','%','@'];
const isCustom=a=>typeof (a&&a.avatar)==='string'&&a.avatar.startsWith('c1:');
function decode(s){
  const m=/^c1:((?:[0-9a-f]{6},){0,7}[0-9a-f]{6})\|([A-Za-z0-9_.\-]{256})$/.exec(s||'');if(!m)return null;
  const pal=m[1].split(',').map(h=>[parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4),16)]);
  const cells=[...m[2]].map(ch=>{if(ch==='.')return null;const v=B64.indexOf(ch);const ci=v>>3;return ci<pal.length?{ci,di:v&7}:null});
  return {pal,cells};
}
function customSheet(a){
  const d=decode(a.avatar);if(!d)return null;
  const S=F*CELL,cv=document.createElement('canvas');cv.width=S*N;cv.height=S;const x=cv.getContext('2d');
  x.font=`700 20px ${FONT}`;x.textBaseline='alphabetic';const mw=x.measureText('M').width||12,mm=x.measureText('M');
  const sx=CELL/mw*1.05,sy=(CELL-1)/(((mm.actualBoundingBoxAscent||16)+(mm.actualBoundingBoxDescent||2))||18),asc=mm.actualBoundingBoxAscent||16;
  for(let f=0;f<N;f++){
    const up=(f>>2)&1?1:0,band=(f*3)%44-10; // bob every 4 frames; a glint sweeps across once a loop
    for(let y=0;y<16;y++)for(let i=0;i<16;i++){const c=d.cells[y*16+i];if(!c)continue;
      const yy=y-up;if(yy<0)continue;
      const glint=Math.abs(i+y-band)<=1,flick=((i*31+y*17+f*7)%23)===0;
      const lvl=Math.max(0,Math.min(8,c.di+1+(glint?2:0)+(flick?-1:0)));
      const col=glint?mix(d.pal[c.ci],[255,255,255],.35):d.pal[c.ci];
      x.save();x.translate(f*S+i*CELL,yy*CELL);x.scale(sx,sy);x.fillStyle=css(col);x.fillText(RAMP[lvl],0,asc);x.restore()}
  }
  return cv.toDataURL();
}
function customLogo(a,tile){
  const d=decode(a.avatar);if(!d)return null;
  const S=21*tile,cv=document.createElement('canvas');cv.width=S;cv.height=S;const x=cv.getContext('2d');
  x.fillStyle='#0e0906';x.fillRect(0,0,S,S);
  for(let y=0;y<16;y++)for(let i=0;i<16;i++){const c=d.cells[y*16+i];if(!c)continue;x.fillStyle=css(d.pal[c.ci]);x.fillRect(2*tile+i*tile+tile/2,2*tile+y*tile+tile/2,tile,tile)}
  return cv.toDataURL('image/png');
}
/** Turn an image (img, canvas or bitmap) into a custom avatar string: 16x16, up to 8 colours, with brightness kept as ASCII density. */
function fromImage(src,{dropBackground=true}={}){
  const w=src.naturalWidth||src.width,h=src.naturalHeight||src.height,side=Math.min(w,h);
  const mid=document.createElement('canvas');mid.width=mid.height=64;const mx=mid.getContext('2d');mx.imageSmoothingQuality='high';
  mx.drawImage(src,(w-side)/2,(h-side)/2,side,side,0,0,64,64);
  const small=document.createElement('canvas');small.width=small.height=16;const sx=small.getContext('2d');sx.imageSmoothingQuality='high';sx.drawImage(mid,0,0,16,16);
  const px=sx.getImageData(0,0,16,16).data,P=[];for(let k=0;k<256;k++)P.push([px[k*4],px[k*4+1],px[k*4+2],px[k*4+3]]);
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  const empty=new Array(256).fill(false);P.forEach((p,k)=>{if(p[3]<110)empty[k]=true});
  if(dropBackground){ // flood in from the edges through pixels close to the corner colour
    const corners=[0,15,240,255].map(k=>P[k]).filter(p=>p[3]>=110);
    if(corners.length>=3){const bg=corners.reduce((s,p)=>[s[0]+p[0]/corners.length,s[1]+p[1]/corners.length,s[2]+p[2]/corners.length],[0,0,0]);
      if(corners.every(p=>dist(p,bg)<48)){const q=[];for(let k=0;k<16;k++)q.push(k,240+k,k*16,k*16+15);const seen=new Set();
        while(q.length){const k=q.pop();if(seen.has(k))continue;seen.add(k);if(empty[k]||dist(P[k],bg)>=56)continue;empty[k]=true;const y=k>>4,i=k&15;
          if(i>0)q.push(k-1);if(i<15)q.push(k+1);if(y>0)q.push(k-16);if(y<15)q.push(k+16)}}}
  }
  const solid=P.map((p,k)=>empty[k]?null:p).filter(Boolean);
  if(solid.length<24)throw new Error('the image came out almost empty. try one with a clear subject');
  // k-means, up to 8 colours, seeded far apart
  let C=[solid[0].slice(0,3)];while(C.length<8){let best=null,bd=0;for(const p of solid){const d=Math.min(...C.map(c=>dist(p,c)));if(d>bd){bd=d;best=p}}if(!best||bd<18)break;C.push(best.slice(0,3))}
  for(let it=0;it<12;it++){const S=C.map(()=>[0,0,0,0]);for(const p of solid){let j=0,bd=1e9;C.forEach((c,ci)=>{const d=dist(p,c);if(d<bd){bd=d;j=ci}});S[j][0]+=p[0];S[j][1]+=p[1];S[j][2]+=p[2];S[j][3]++}
    C=C.map((c,ci)=>S[ci][3]?[S[ci][0]/S[ci][3],S[ci][1]/S[ci][3],S[ci][2]/S[ci][3]]:c)}
  const lum=p=>.2126*p[0]+.7152*p[1]+.0722*p[2],ls=solid.map(lum),lo=Math.min(...ls),hi=Math.max(...ls)||1;
  // lift very dark colours a little so they still read on a dark page
  const pal=C.map(c=>{const l=lum(c);return l<40?mix(c,[255,255,255],(40-l)/255):c}).map(c=>c.map(v=>Math.round(v)));
  const cells=P.map((p,k)=>{if(empty[k])return '.';let j=0,bd=1e9;C.forEach((c,ci)=>{const d=dist(p,c);if(d<bd){bd=d;j=ci}});
    const di=Math.max(0,Math.min(7,Math.round(2+Math.pow((lum(p)-lo)/(hi-lo||1),.7)*5)));return B64[j*8+di]});
  return 'c1:'+pal.map(c=>c.map(v=>v.toString(16).padStart(2,'0')).join('')).join(',')+'|'+cells.join('');
}
/** A sprite sheet (16 frames side by side) as a data URL. */
function sheet(a){
  if(isCustom(a)){const k='custom|'+hash(a.avatar);if(cache.has(k))return cache.get(k);const u=customSheet(a);if(u){cache.set(k,u);return u}}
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
  if(isCustom(a)){const u=customLogo(a,tile);if(u)return u}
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
  const id=String(a.id||'x').replace(/[^a-z0-9_]/g,'');const k='av-'+id+'-'+(CORE[a.id]?'c':isCustom(a)?'u'+hash(a.avatar).toString(36):(a.color||'')+(a.avatar||''));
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
window.SBAV={html,sheet,cls,logo,fromImage,decode,isCustom,BASES,frames:N,size:F*CELL};
})();
