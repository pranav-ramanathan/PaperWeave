// Read-only analysis for the s-gate report (docs/pdf-edit-spike.md). Writes nothing in the repo.
// usage: HELD_RESULTS=<dir> node analyze.ts <failures.txt> <rows.json>   (see rerun.sh)
import { readFileSync as read, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { markSource, readMarks } from '../../../../scripts/pdf-edit/markers.ts';
import { parseSyncTeX } from '../../../../packages/latex/src/synctex.ts';
import { resolvePoint } from '../../../../packages/latex/src/resolve.ts';
import { resolve as abs } from 'node:path';
const REPO=abs(import.meta.dirname,'../../../..'), HELD=process.env.HELD_RESULTS!, TUNE=REPO+'/research/pdf-edit/results';
if(!HELD)throw Error('set HELD_RESULTS to the results directory of the held-out eval run (see rerun.sh)');
const tuning=['article-basic','ams-multifile','ieee-multifile','real-biblatex-subfiles','real-elsevier','real-llncs','real-tikz','real-xelatex'], held=['real-acm','real-natbib'];
const twoCol=new Set(['ieee-multifile','real-acm']);
const kinds=['math','display','cite','ref','heading','caption','sentence','refusal'];
const alias:any={prose:'sentence','math-inline':'math','math-display':'display'};
const dirOf=(p:string)=>held.includes(p)?HELD:TUNE;
const walk=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):e.isFile()?[join(dir,e.name)]:[]);
const bytes=(s:string,n:number)=>Buffer.byteLength(s.slice(0,n));
const z=1.959963984540054;
const wil=(k:number,n:number)=>{if(!n)return[NaN,NaN];const p=k/n,d=1+z*z/n,m=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return[m-h,m+h]};
const pc=(x:number)=>Number.isFinite(x)?(100*x).toFixed(1)+'%':'–';
function row(rows:any[],field:string){const n=rows.length,c=rows.filter(r=>r[field]==='correct').length,w=rows.filter(r=>r[field]==='wrong').length,f=n-c-w;return{n,c,w,f,lo:wil(c,n)[0],wu:wil(w,n)[1]};}
function table(title:string,rows:any[],fields=['score','samePiece']){let s=`\n**${title}**\n\n| Kind | n | exact correct | exact wrong | exact refused | exact Wilson LB (correct) | exact Wilson UB (wrong) | same-piece correct | same-piece wrong | same-piece refused | same-piece Wilson LB (correct) | same-piece Wilson UB (wrong) |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n`;
 const line=(name:string,r:any[])=>{const a=row(r,fields[0]),b=row(r,fields[1]);const f=(v:any)=>v.n?`${v.c} (${pc(v.c/v.n)}) | ${v.w} (${pc(v.w/v.n)}) | ${v.f} (${pc(v.f/v.n)}) | ${pc(v.lo)} | ${pc(v.wu)}`:'– | – | – | – | –';return `| ${name} | ${a.n} | ${f(a)} | ${f(b)} |\n`;};
 for(const k of kinds)s+=line(k,rows.filter(r=>r.kind===k));
 s+=line('**math+cite+ref**',rows.filter(r=>['math','cite','ref'].includes(r.kind)));
 s+=line('**all constructs (non-sentence, non-refusal)**',rows.filter(r=>!['sentence','refusal'].includes(r.kind)));
 s+=line('**all**',rows);return s;}
function score(expected:any, actual:any, source?:string, samePiece=false) { // copied verbatim from scripts/pdf-edit/eval.ts
 if(expected.refused) return 'refused' in actual?'correct':'wrong';
 if('refused' in actual)return 'refused';
 const exact=['file','kind','from','to'].every(k=>expected[k]===actual[k]);
 if(exact)return 'correct';
 if(!samePiece || expected.file!==actual.file || expected.kind!==actual.kind || source===undefined)return 'wrong';
 const buf=Buffer.from(source), slice=(from:number,to:number)=>buf.subarray(from,to).toString('utf8');
 if(expected.kind==='sentence') {
  const trim=(span:any)=>{const text=slice(span.from,span.to),leading=text.length-text.trimStart().length;return [span.from+Buffer.byteLength(text.slice(0,leading)),span.to-Buffer.byteLength(text.slice(text.trimEnd().length))];};
  return JSON.stringify(trim(expected))===JSON.stringify(trim(actual))?'correct':'wrong';
 }
 if(expected.kind==='heading'||expected.kind==='caption') {
  const text=slice(expected.from,expected.to);let start=-1,depth=0;
  for(let i=0;i<text.length;i++) {if(text[i]==='\\'){i++;continue;}if(text[i]==='{'){if(start<0)start=i;depth++;}else if(text[i]==='}'&&start>=0){depth--;if(depth===0){if(text.slice(i+1).trim())return 'wrong';return actual.from===expected.from+Buffer.byteLength(text.slice(0,start+1))&&actual.to===expected.from+Buffer.byteLength(text.slice(0,i))?'correct':'wrong';}}}
 }
 return 'wrong';
}
const pdfjs:any=await import(REPO+'/apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
async function pagesOf(pdf:string){const doc=await pdfjs.getDocument({data:new Uint8Array(read(pdf)),useSystemFonts:true,disableFontFace:true,verbosity:0}).promise,pages=[];for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n);pages.push({height:page.view[3]-page.view[1],width:page.view[2]-page.view[0],items:(await page.getTextContent()).items.filter((i:any)=>'str'in i)});}await doc.cleanup();return pages;}
const out:any={papers:{}};const all:any={tm:[],tl:[],hm:[],hl:[],tmU:[],hmU:[],tMM:[],hMM:[]};
for(const paper of [...tuning,...held]){
 const base=dirOf(paper),res=JSON.parse(read(join(base,paper+'.json'),'utf8')),isHeld=held.includes(paper);
 const fx=join(REPO,'fixtures',paper),ud=join(base,'builds',paper,'unmarked'),md=join(base,'builds',paper,'marked');
 const sources:any={};for(const f of walk(fx).filter(f=>f.endsWith('.tex')))sources[relative(fx,f)]=read(f,'utf8');
 const up=await pagesOf(join(ud,'main.pdf')),mp=await pagesOf(join(md,'main.pdf'));
 // strict layout diff: every text item, string and position
 let maxShift=0,strDiff=0,countDiff=up.length!==mp.length?1:0;
 for(let i=0;i<Math.min(up.length,mp.length);i++){const a=up[i].items.filter((x:any)=>x.str.trim()),b=mp[i].items.filter((x:any)=>x.str.trim());if(a.length!==b.length){countDiff++;continue;}a.forEach((x:any,k:number)=>{if(x.str!==b[k].str)strDiff++;maxShift=Math.max(maxShift,Math.abs(x.transform[4]-b[k].transform[4]),Math.abs(x.transform[5]-b[k].transform[5]),Math.abs(x.width-b[k].width));});}
 const info:any={layoutDiff:res.layoutDiff,strict:{pages:[up.length,mp.length],itemCountDiffPages:countDiff,stringDiffs:strDiff,maxShiftPt:+maxShift.toFixed(3)},timings:{unmarked:res.builds.unmarked.timings,marked:res.builds.marked.timings}};
 // marker points as scored by eval.ts (resolver run on the MARKED build)
 const mpts=res.markerPoints.map((r:any)=>({...r,paper})),lpts=res.labelPoints.map((r:any)=>({...r,paper}));
 (isHeld?all.hm:all.tm).push(...mpts);(isHeld?all.hl:all.tl).push(...lpts);
 info.markerNotEmitted=mpts.filter((r:any)=>!r.point).map((r:any)=>r.kind);info.markerPieces=new Set(mpts.map((r:any)=>JSON.stringify(r.expected))).size;
 // cross-check: same marker points, resolver run on the UNMARKED build (layout identical)
 const sync=parseSyncTeX(gunzipSync(read(join(ud,'main.synctex.gz'))).toString());
 const run=(point:any,expected:any)=>{const page=up[point.page-1];let actual:any=page?resolvePoint(sync,point.page,point.x,page.height-point.y,page.items,sources,{pageHeight:page.height}):{refused:true,why:'page absent'};if(!('refused'in actual)){const t=sources[actual.file];actual={...actual,from:bytes(t,actual.from),to:bytes(t,actual.to)};}return{paper,point,expected,actual,kind:expected.refused?'refusal':expected.kind,score:score(expected,actual),samePiece:score(expected,actual,sources[expected.file],true)};};
 const mu=mpts.filter((r:any)=>r.point).map((r:any)=>run(r.point,r.expected)).concat(mpts.filter((r:any)=>!r.point));
 (isHeld?all.hmU:all.tmU).push(...mu);
 // sanity: re-running the labels here must reproduce eval.ts
 const labelPath=isHeld?`${REPO}/research/pdf-edit/labels/heldout/${paper}.json`:`${REPO}/research/pdf-edit/labels/${paper}.json`;
 const labels=JSON.parse(read(labelPath,'utf8')).points;
 const again=labels.map((p:any)=>run(p,{...p.expected,kind:alias[p.expected.kind]??p.expected.kind}));
 info.labelRerunMatchesEval=again.every((r:any,i:number)=>r.score===lpts[i].score&&r.samePiece===lpts[i].samePiece);
 // naive marker-map resolver, scored on the hand labels
 const pieces:any[]=[];
 for(const [file,src] of Object.entries<string>(sources)){const mf=join(md,file);if(!existsSync(mf))continue;const m=markSource(src);const loc=[...m.marked.matchAll(/\\pwmark\{(\d+)\}\{[se]\}/g)].map(x=>+x[1]),glob=[...read(mf,'utf8').matchAll(/\\pwmark\{(\d+)\}\{[se]\}/g)].map(x=>+x[1]);if(loc.length!==glob.length)throw Error('marker count mismatch '+paper+' '+file);const map=new Map(loc.map((l,i)=>[l,glob[i]]));for(const p of m.pieces)pieces.push({id:map.get(p.id),kind:p.kind,file,from:bytes(src,p.from),to:bytes(src,p.to)});}
 const aux=walk(md).filter(f=>f.endsWith('.aux')).map(f=>read(f,'utf8')).join('\n');const marks=readMarks(aux,pieces);
 info.marks={pieces:pieces.length,located:marks.length,dupes:marks.filter(m=>m.dupes).length};
 const col=(page:number,x:number)=>twoCol.has(paper)&&x>=up[page-1].width/2?1:0;
 const cmp=(a:any,b:any)=>a.page-b.page||a.col-b.col||(Math.abs(a.y-b.y)<=0.5?0:b.y-a.y)||a.x-b.x;
 const mm=(pt:any)=>{const pg=up[pt.page-1];let best:any=null;for(const it of pg.items){if(!it.str.trim())continue;const x=it.transform[4],y=it.transform[5];if(pt.x<x-1||pt.x>x+it.width+1||y>pt.y+1.5||y<pt.y-10)continue;if(!best||Math.abs(y-pt.y)<Math.abs(best-pt.y))best=y;}
  if(best===null)return{refused:true,why:'no text at the point'};const c=col(pt.page,pt.x);let y=best,d=3.5;
  for(const m of marks)for(const e of [m.start,m.end])if(e.page===pt.page&&col(e.page,e.x)===c&&Math.abs(e.y-best)<=d){d=Math.abs(e.y-best);y=e.y;}
  const key={page:pt.page,col:c,y,x:pt.x};const inside=marks.filter(m=>cmp({...m.start,col:col(m.start.page,m.start.x)},key)<=0&&cmp(key,{...m.end,col:col(m.end.page,m.end.x)})<=0).map(m=>pieces.find(p=>p.id===m.id)).sort((a,b)=>(a.to-a.from)-(b.to-b.from));
  return inside.length?{file:inside[0].file,kind:inside[0].kind,from:inside[0].from,to:inside[0].to}:{refused:true,why:'outside every marked piece'};};
 const mmRows=labels.map((p:any)=>{const expected={...p.expected,kind:alias[p.expected.kind]??p.expected.kind},actual=mm(p);return{paper,point:p,expected,actual,kind:expected.refused?'refusal':expected.kind,score:score(expected,actual),samePiece:score(expected,actual,sources[expected.file],true)};});
 (isHeld?all.hMM:all.tMM).push(...mmRows);
 out.papers[paper]=info;
}
let md='';
md+=table('(a) Marker truth, tuning papers — resolver run on the marked build (as eval.ts scores it)',all.tm);
md+=table('(a2) Same marker points, tuning papers — resolver run on the unmarked build (cross-check)',all.tmU);
md+=table('(b) Hand labels, tuning papers (unmarked build)',all.tl);
md+=table('(c1) Held-out, marker truth (marked build)',all.hm);
md+=table('(c1b) Held-out, same marker points on the unmarked build (cross-check)',all.hmU);
md+=table('(c2) Held-out, hand labels (unmarked build)',all.hl);
md+=table('(d1) Naive marker-map lookup on tuning hand labels',all.tMM);
md+=table('(d2) Naive marker-map lookup on held-out hand labels',all.hMM);
md+=table('(e) All hand labels, 10 papers, SyncTeX resolver',[...all.tl,...all.hl]);
md+=table('(f) All hand labels, 10 papers, naive marker map',[...all.tMM,...all.hMM]);
console.log(md);console.log(JSON.stringify(out.papers,null,1));
const src=(paper:string,s:any)=>s.refused?'REFUSED:'+(s.why??''):JSON.stringify(read(join(REPO,'fixtures',paper,s.file)).subarray(s.from,s.to).toString()).slice(0,110)+` ${s.kind}@${s.file}[${s.from},${s.to})`;
const dump=(name:string,rows:any[])=>rows.filter(r=>r.samePiece!=='correct').map(r=>`${name} ${r.paper} [${r.kind}] exact=${r.score} same=${r.samePiece} ${r.point?`p${r.point.page} (${(+r.point.x).toFixed(1)},${(+r.point.y).toFixed(1)}) ${r.point.clicked??''}`:'(no marker position)'}\n    exp ${src(r.paper,r.expected)}\n    got ${r.actual?src(r.paper,r.actual):r.reason}`).join('\n');
writeFileSync(process.argv[2],[dump('TUNE-MARKER',all.tm),dump('TUNE-MARKER-UNMARKED',all.tmU),dump('TUNE-LABEL',all.tl),dump('HELD-MARKER-UNMARKED',all.hmU),dump('TUNE-MM',all.tMM),dump('HELD-MM',all.hMM)].join('\n\n'));
writeFileSync(process.argv[3],JSON.stringify(all));
