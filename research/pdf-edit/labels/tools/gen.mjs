import fs from 'node:fs';
import path from 'node:path';
import { items as pdfItems } from './dump.mjs';
const REPO='/Users/pranavr/Developer/Projects/PaperWeave';
const S=process.env.SCR;
const OUT=REPO+'/research/pdf-edit/labels';
import { execFileSync } from 'node:child_process';
const specs = (await import('./specs.mjs')).default;
const dec=t=>t.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');
function loadWords(pdf){
  const html=execFileSync('pdftotext',['-bbox',pdf,'-'],{encoding:'utf8',maxBuffer:1<<26});
  const pages=[];let cur=null;
  for(const line of html.split('\n')){
    let m=line.match(/<page width="([\d.]+)" height="([\d.]+)"/); if(m){cur={H:+m[2],words:[]};pages.push(cur);continue;}
    m=line.match(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*)<\/word>/);
    if(m&&cur) cur.words.push({x0:+m[1],x1:+m[3],yc:cur.H-(+m[2]+ +m[4])/2,t:dec(m[5])});
  }
  return pages;
}
let warnings=[];

const only = process.argv[2];
let summary=[];
function refine(wp,find,ex,ey,at){
  const toks=find.split(/\s+/).filter(Boolean); const W=wp.words; let best=null;
  for(let i=0;i+toks.length<=W.length;i++){
    let ok=true;
    for(let j=0;j<toks.length;j++){const w=W[i+j].t,t=toks[j];
      const good = toks.length===1? w.includes(t) : j===0? w.endsWith(t) : j===toks.length-1? w.startsWith(t) : w===t;
      if(!good){ok=false;break;}}
    if(!ok) continue;
    const a=W[i],b=W[i+toks.length-1];
    const fa=toks.length===1?a.t.indexOf(toks[0]):a.t.length-toks[0].length;
    const xs=a.x0+(a.x1-a.x0)*fa/a.t.length;
    const lastLen=toks[toks.length-1].length;
    const xe=toks.length===1? a.x0+(a.x1-a.x0)*(fa+lastLen)/a.t.length : b.x0+(b.x1-b.x0)*lastLen/b.t.length;
    const x= at==='start'? xs+0.5*(xe-xs)/Math.max(find.length,1) : at==='end'? xe-0.5*(xe-xs)/Math.max(find.length,1) : (xs+xe)/2;
    const score=Math.abs(a.yc-ey)*10+Math.abs(xs-ex);
    if(best===null||score<best.score) best={score,x,dy:Math.abs(a.yc-ey)};
  }
  return best&&best.dy<8?best.x:null;
}
for (const [paper, spec] of Object.entries(specs)) {
  if (paper.includes('#')||(only && only!==paper)) continue;
  const dir = `${REPO}/fixtures/${paper}`;
  const pages = await pdfItems(`${S}/b/${paper}/main.pdf`);
  const wpages=loadWords(`${S}/b/${paper}/main.pdf`);
  const srcCache = {};
  const src = f => (srcCache[f] ??= fs.readFileSync(path.join(dir,f)));
  const points=[]; const log=[];
  for (const e of spec) {
    const pg = pages[e.page-1]; if(!pg) throw new Error('page '+e.page);
    // locate click
    let x,y,under;
    const dx=e.dx??0;
    if (e.item!==undefined) {
      const it=pg.items[e.item]; if(!it) throw new Error(paper+' bad item '+e.item);
      const at=e.at??'center';
      x = at==='start'? it.x+1 : at==='end'? it.x+it.w-1 : it.x+it.w/2;
      y = it.y+0.3*(it.h||9); under=it.s;
    } else {
      let cat='', map=[];
      pg.items.forEach((it,k)=>{ for(let c=0;c<it.s.length;c++) map.push([k,c]); cat+=it.s; });
      const idxs=[]; let p=-1; while((p=cat.indexOf(e.find,p+1))>=0) idxs.push(p);
      const n=e.nth??0;
      if(idxs.length===0) throw new Error(`${paper}: find not found ${JSON.stringify(e.find)} on p${e.page}`);
      if(idxs.length>1 && e.nth===undefined) throw new Error(`${paper}: ambiguous find ${JSON.stringify(e.find)} (${idxs.length})`);
      const s0=idxs[n], s1=s0+e.find.length-1;
      const xAt=(pos,frac)=>{const [k,c]=map[pos];const it=pg.items[k];return it.x+it.w*(c+frac)/it.s.length;};
      const at=e.at??'center';
      x = at==='start'? xAt(s0,0.5) : at==='end'? xAt(s1,0.5) : (xAt(s0,0)+xAt(s1,1))/2;
      const [k]=map[at==='end'?s1:s0]; const it=pg.items[k];
      y = it.y+0.3*(it.h||9); under=e.find;
      const refined=refine(wpages[e.page-1],e.find,x,y,at);
      if(refined===null) warnings.push(`${paper} p${e.page} ${JSON.stringify(e.find)}: no word-level match, kept interpolated x`); else x=refined;
    }
    x+=dx;
    // locate span
    const buf=src(e.file); const hay=buf.toString('latin1');
    const pat=Buffer.from(e.src,'utf8').toString('latin1').split(/\s+/).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
    const ms=[...hay.matchAll(new RegExp(pat,'g'))];
    if(ms.length===0) throw new Error(`${paper}: src not in ${e.file}: ${e.src.slice(0,50)}`);
    if(e.occ===undefined && ms.length>1) throw new Error(`${paper}: src ambiguous in ${e.file}: ${e.src.slice(0,50)}`);
    const m0=ms[e.occ??0]; if(!m0) throw new Error('occ');
    const from=m0.index,to=m0.index+m0[0].length;
    points.push({paper,page:e.page,x:+x.toFixed(1),y:+y.toFixed(1),expected:{file:e.file,from,to,kind:e.kind},clicked:under.trim()});
    log.push(`${e.kind.padEnd(12)} p${e.page} (${x.toFixed(1)},${y.toFixed(1)}) click=${JSON.stringify(under)} ${e.file}[${from},${to}) ${JSON.stringify(buf.subarray(from,to).toString('utf8'))}`);
  }
  for (const r of (specs[paper+'#refuse']||[])) {
    const pg=pages[r.page-1]; const it=r.item!==undefined?pg.items[r.item]:null;
    let x,y,under;
    if(it){x=it.x+it.w/2+(r.dx??0);y=it.y+0.3*(it.h||9);under=it.s;}
    else { // find
      let cat='',map=[];pg.items.forEach((it2,k)=>{for(let c=0;c<it2.s.length;c++)map.push([k,c]);cat+=it2.s;});
      const p=cat.indexOf(r.find); if(p<0||cat.indexOf(r.find,p+1)>=0&&r.nth===undefined) throw new Error('refuse find '+r.find);
      const [k,c]=map[p+Math.floor(r.find.length/2)];const it2=pg.items[k];x=it2.x+it2.w*(c+0.5)/it2.s.length;y=it2.y+0.3*(it2.h||9);under=r.find;}
    points.push({paper,page:r.page,x:+x.toFixed(1),y:+y.toFixed(1),expected:{refused:true},clicked:under.trim(),why:r.why});
    log.push(`REFUSED      p${r.page} (${x.toFixed(1)},${y.toFixed(1)}) click=${JSON.stringify(under)} why=${r.why}`);
  }
  const counts={}; for(const p of points){const k=p.expected.refused?'refused':p.expected.kind;counts[k]=(counts[k]||0)+1;}
  const out={paper,root:`fixtures/${paper}/main.tex`,pdfBuild:'paperweave-tex latexmk '+(paper==='real-xelatex'?'-xelatex':'-pdf')+' -interaction=nonstopmode main.tex',coordinates:'PDF points, origin bottom-left, 1-based page; offsets are UTF-8 byte offsets [from,to) into expected.file (path relative to the paper dir)',counts,points};
  fs.writeFileSync(`${OUT}/${paper}.json`,JSON.stringify(out,null,1)+'\n');
  fs.writeFileSync(`${S}/log-${paper}.txt`,log.join('\n')+'\n');
  summary.push(`${paper}: ${points.length} ${JSON.stringify(counts)}`);
}
console.log(summary.join('\n'));
console.log('WARN '+warnings.join('\nWARN '));
