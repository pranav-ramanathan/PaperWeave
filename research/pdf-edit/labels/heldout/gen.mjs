// Hand-label generator for held-out papers. Mechanical lookups only: word -> word box (pdftotext -bbox),
// hand-written source text -> byte offsets. No parse(), no synctex, no resolver.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const [,, REPO, BUILDS, OUT] = process.argv;
const R = String.raw;
const dec=t=>t.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');
function words(pdf){const html=execFileSync('pdftotext',['-bbox',pdf,'-'],{encoding:'utf8'});const pages=[];let cur;
 for(const l of html.split('\n')){let m=l.match(/<page width="([\d.]+)" height="([\d.]+)"/);if(m){cur={H:+m[2],w:[]};pages.push(cur);continue;}
  m=l.match(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*)<\/word>/);if(m)cur.w.push({x0:+m[1],x1:+m[3],y:cur.H-(+m[2]+ +m[4])/2,t:dec(m[5])});}
 return pages;}
// click: [page, word, nth] (centre of that word box) or [page, {x,y}, text] (glyph box centre taken from the pdfjs dump)
const specs = {
 'real-acm': { pieces: [
  ['prose','main.tex',R`Shared notebooks lose track of who has seen which change.`,[[1,'track',0]]],
  ['prose','main.tex',"We add a small\nreceipt to every cell and show that readers notice edits sooner.",[[1,'receipt',0,'small','to'],[1,'sooner.',0]]],
  ['prose','main.tex',"Teams share notebooks for analysis, and a change made late in the evening is\noften missed \\cite{prieto20}.",[[1,'analysis,',0],[1,'evening',0]]],
  ['prose','main.tex',R`Figure~\ref{fig:teaser} shows our remedy.`,[[1,'remedy.',0]]],
  ['prose','main.tex',R`A receipt records the reader and the version.`,[[1,'records',0]]],
  ['prose','main.tex',"We keep it under\n40~bytes\\footnote{Measured on the final prototype.} per cell, and show it\nas a small dot.",[[1,'keep',0],[1,'dot.',0]]],
  ['prose','main.tex',R`A grey dot means nobody has read the cell.`,[[1,'nobody',0]]],
  ['prose','main.tex',R`A filled dot means every collaborator has.`,[[1,'collaborator',0]]],
  ['prose','main.tex',R`Twelve people used the notebooks for two weeks.`,[[1,'people',0]]],
  ['prose','main.tex',"Edits were noticed after a median\nof 9 minutes instead of 40.",[[1,'noticed',0],[1,'minutes',0]]],
  ['prose','main.tex',R`Measured on the final prototype.`,[[1,'prototype.',0]]],
  ['cite','main.tex',R`\cite{prieto20}`,[[1,'[1].',0]]],
  ['ref','main.tex',R`\ref{fig:teaser}`,[[1,'1',1,'Figure','shows']]],
  ['heading','main.tex',R`\section{Introduction}`,[[1,'INTRODUCTION',0]]],
  ['heading','main.tex',R`\section{Design}`,[[1,'DESIGN',0]]],
  ['heading','main.tex',R`\section{Study}`,[[1,'STUDY',0]]],
  ['caption','main.tex',R`\caption{Each cell shows who has read its latest version.}`,[[1,'latest',0],[1,'shows',0,'cell','who']]],
 ], refuse: [
  [1,'ABSTRACT',0,'generated abstract heading'],[1,'CONCEPTS',0,'generated CCS heading'],[1,'REFERENCES',0,'generated bibliography heading'],
  [1,'Prieto',0,'bibliography entry (refs.bib)'],[1,{x:320.8,y:570.2},'2','generated section number'],[1,'1:',0,'generated caption label'],
 ]},
 'real-natbib': { pieces: [
  ['prose','main.tex',"We compare three ways of reading a tide gauge that sits in a narrow inlet, and\nshow that a simple smoothing rule matches the harbour master's tables.",[[1,'compare',0],[1,'matches',0]]],
  ['prose','main.tex',"Our gauge records the water level every \\SI{6}{\\minute}, which gives\n\\num{240} readings a day.",[[1,'records',0],[1,'readings',0]]],
  ['prose','main.tex',"The earlier survey \\citep[see][p.~3]{harbour94} used\nhourly values; later work \\citealp{inlet07,quay12} kept that habit.",[[1,'survey',0],[1,'habit.',0]]],
  ['prose','main.tex',R`The three stations are listed below.`,[[1,'listed',0]]],
  ['prose','main.tex',R`A pier gauge, read by hand until 1998.`,[[1,'pier',0]]],
  ['prose','main.tex',R`A pressure sensor, new this year.`,[[1,'pressure',0]]],
  ['prose','main.tex',"The\npage is mirrored; see the archive in \\cref{sec:method}.",[[1,'mirrored;',0]]],
  ['prose','sections/method.tex',R`Fit \cref{eq:level} by least squares.`,[[2,'squares.',0]]],
  ['prose','sections/method.tex',R`Smooth the residual with a window of \num{5} readings.`,[[2,'residual',0]]],
  ['prose','sections/method.tex',"The fit follows \\citep{harbour94}; an alternative is described by\n\\citealp{inlet07}.",[[2,'alternative',0]]],
  ['prose','sections/method.tex',"Pressure sensors drift, so the south gauge is checked\nagainst the tables each month.",[[2,'drift,',0],[2,'tables',0]]],
  ['prose','main.tex',"\\Cref{fig:raw,fig:smooth} show the traces side by side, and \\cref{fig:both} gives\nthe pair.",[[2,'traces',0]]],
  ['prose','main.tex',R`A short smoothing window is enough.`,[[2,'window',1,'smoothing','is']]],
  ['prose','main.tex',R`The data are open, and the code is small.`,[[2,'open,',0],[2,'small.',0]]],
  ['math-inline','sections/method.tex',R`$h(t)$`,[[1,{x:214.4,y:244.8},'h']]],
  ['math-inline','main.tex',R`$x \text{ if $y$ holds}$`,[[2,{x:251.1,y:389.9},'x']]],
  ['math-display','sections/method.tex',"\\begin{equation}\\label{eq:level}\n  h(t) = a_0 + \\sum_{k=1}^{4} a_k \\cos(\\omega_k t + \\phi_k).\n\\end{equation}",[[1,{x:324.6,y:211.3},'cos('],[1,{x:231.2,y:211.3},'h']]],
  ['math-display','main.tex',"\\begin{equation}\\label{eq:rate}\n  \\Rate = \\frac{1}{T}\\int_0^T \\dot{h}(t)\\,dt .\n\\end{equation}",[[2,{x:266.0,y:346.1},'λ'],[2,{x:341.1,y:346.1},'dt.']]],
  ['cite','main.tex',R`\citep[see][p.~3]{harbour94}`,[[1,'1,',0]]],
  ['cite','main.tex',R`\citealp{inlet07,quay12}`,[[1,'2,',0]]],
  ['cite','sections/method.tex',R`\citep{harbour94}`,[[2,'[1];',0]]],
  ['cite','sections/method.tex',R`\citealp{inlet07}`,[[2,'3.',0,'by','Pressure']]],
  ['cite','main.tex',R`\citet{quay12}`,[[2,'Hallgren',0,'and','[2].']]],
  ['ref','main.tex',R`\cref{sec:method}`,[[1,'2.',0,'Section']]],
  ['ref','sections/method.tex',R`\cref{eq:level}`,[[2,'(1)',0,'Eq.','by']]],
  ['ref','main.tex',R`\Cref{fig:raw,fig:smooth}`,[[2,'1a',0]]],
  ['ref','main.tex',R`\cref{fig:both}`,[[2,'1',0,'Fig.','gives']]],
  ['ref','main.tex',R`\crefrange{eq:level}{eq:rate}`,[[2,'(2)',0,'to','and']]],
  ['heading','main.tex',R`\section{Introduction}`,[[1,'Introduction',0]]],
  ['heading','sections/method.tex',R`\section{Method}`,[[1,'Method',0]]],
  ['heading','main.tex',R`\section{Results}`,[[2,'Results',0]]],
  ['heading','main.tex',R`\section{Conclusion}`,[[2,'Conclusion',0]]],
  ['caption','main.tex',R`\caption{Raw readings.}`,[[2,'Raw',0]]],
  ['caption','main.tex',R`\caption{After smoothing.}`,[[2,'After',0]]],
  ['caption','main.tex',R`\caption{Two views of one week of readings.}`,[[2,'views',0]]],
 ], refuse: [
  [1,'Abstract',0,'generated abstract heading'],[1,{x:478.7,y:211.3},'(1)','generated equation number'],[1,{x:305.1,y:95.7},'1','page number'],
  [1,{x:129.8,y:263.5+5.7},'2','generated section number'],[2,'References',0,'generated bibliography heading'],[2,'Petra',0,'bibliography entry (refs.bib)'],
  [2,'(a)',0,'generated subcaption label'],
 ]},
};
for(const [paper,spec] of Object.entries(specs)){
 const pages=words(path.join(BUILDS,paper,'unmarked/main.pdf'));const points=[];
 const locate=(c)=>{const [page,w,a,b,c2]=c;if(typeof w==='object')return{page,x:w.x,y:w.y,clicked:a};
  const W=pages[page-1].w;const prev=typeof b==='string'&&b!==''?b:null,next=typeof c2==='string'?c2:null;
  let hits=W.map((x,i)=>i).filter(i=>W[i].t===w);
  if(prev||next){hits=hits.filter(i=>(!prev||W[i-1]?.t===prev)&&(!next||W[i+1]?.t===next));if(hits.length!==1)throw Error(`${paper}: ${prev} [${w}] ${next} matched ${hits.length} times on p${page}`);}
  else if(hits.length!==1)throw Error(`${paper}: ${w} matched ${hits.length} times on p${page}; give neighbours: `+hits.map(i=>`${W[i-1]?.t} [${w}] ${W[i+1]?.t}`).join(' | '));
  const i=hits[0];
  return{page,x:+((W[i].x0+W[i].x1)/2).toFixed(1),y:+W[i].y.toFixed(1),clicked:`${W[i-1]?.t??''} [${w}] ${W[i+1]?.t??''}`.trim()};};
 for(const [kind,file,src,clicks] of spec.pieces){const buf=fs.readFileSync(path.join(REPO,'fixtures',paper,file));const text=buf.toString('utf8');
  const at=text.indexOf(src);if(at<0)throw Error(`${paper}: src not found: ${src}`);if(text.indexOf(src,at+1)>=0)throw Error(`${paper}: src ambiguous: ${src}`);
  const from=Buffer.byteLength(text.slice(0,at)),to=from+Buffer.byteLength(src);
  for(const c of clicks){const l=locate(c);points.push({paper,page:l.page,x:l.x,y:l.y,expected:{file,from,to,kind},clicked:l.clicked});}}
 for(const [page,w,a,why,prev,next] of spec.refuse){const l=typeof w==='object'?locate([page,w,a]):locate([page,w,a,prev,next]);points.push({paper,page:l.page,x:l.x,y:l.y,expected:{refused:true},clicked:l.clicked,why: typeof w==='object'?why:why});}
 const counts={};for(const p of points){const k=p.expected.refused?'refused':p.expected.kind;counts[k]=(counts[k]||0)+1;}
 fs.writeFileSync(path.join(OUT,paper+'.json'),JSON.stringify({paper,root:`fixtures/${paper}/main.tex`,pdfBuild:'eval.ts unmarked build (paperweave-tex latexmk -pdf -synctex=1)',coordinates:'PDF points, origin bottom-left, 1-based page; offsets are UTF-8 byte offsets [from,to) into expected.file',counts,points},null,1)+'\n');
 console.log(paper,points.length,JSON.stringify(counts));for(const p of points)console.log('  ',p.expected.kind??'REFUSE',`p${p.page} (${p.x},${p.y})`,JSON.stringify(p.clicked));
}
