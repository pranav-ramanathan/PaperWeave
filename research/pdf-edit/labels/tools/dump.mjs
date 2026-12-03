import fs from 'node:fs';
const root='/Users/pranavr/Developer/Projects/PaperWeave/node_modules/.pnpm/pdfjs-dist@6.5.438/node_modules/pdfjs-dist/';
const pdfjs = await import(root+'legacy/build/pdf.mjs');
export async function items(pdf){
  const doc = await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(pdf)),useSystemFonts:true,standardFontDataUrl:root+'standard_fonts/'}).promise;
  const pages=[];
  for(let n=1;n<=doc.numPages;n++){const p=await doc.getPage(n);const tc=await p.getTextContent();
    pages.push({page:n,h:p.view[3],items:tc.items.filter(i=>i.str!=='').map(i=>({s:i.str,x:i.transform[4],y:i.transform[5],w:i.width,h:i.height}))});}
  return pages;
}
if(process.argv[1].endsWith('dump.mjs')&&process.argv[2]){const ps=await items(process.argv[2]);for(const p of ps){console.log('--- page',p.page);p.items.forEach((i,k)=>console.log(k,i.x.toFixed(1),i.y.toFixed(1),i.w.toFixed(1),JSON.stringify(i.s)));}}
