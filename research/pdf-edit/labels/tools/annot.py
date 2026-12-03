import json,sys,glob
from PIL import Image, ImageDraw
S=sys.argv[1]; paper=sys.argv[2]
d=json.load(open(f'/Users/pranavr/Developer/Projects/PaperWeave/research/pdf-edit/labels/{paper}.json'))
sc=100/72
pages={}
for i,p in enumerate(d['points']):
    pages.setdefault(p['page'],[]).append((i,p))
for pg,pts in pages.items():
    im=Image.open(f'{S}/png/{paper}-{pg}.png').convert('RGB'); dr=ImageDraw.Draw(im); H=im.size[1]
    for i,p in pts:
        x=p['x']*sc; y=H-p['y']*sc
        col=(0,90,255) if p['expected'].get('refused') else (230,0,0)
        dr.ellipse([x-4,y-4,x+4,y+4],outline=col,width=2); dr.text((x+5,y-12),str(i),fill=col)
    im.save(f'{S}/png/ann-{paper}-{pg}.png')
