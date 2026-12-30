"""Subset the OFL Noto Sans SC variable chunks for the built-in UI strings only."""
from pathlib import Path
import re,base64,json,sys
from fontTools import subset
from fontTools.ttLib import TTFont
from io import BytesIO
base=Path('app/src')
paths=sorted(base.glob('*.ts*'))+list(Path('native').glob('*.h'))+[Path('app/index.html')]
sheet='--assembly' in sys.argv
if sheet:paths+=sorted(Path('app/assembly').glob('*.ts*'))+[Path('app/assembly/index.html')]
text=''.join(p.read_text(encoding='utf8') for p in paths)
wanted={ord(c) for c in text if '\u3000'<=c<='\u9fff' or '\uff00'<=c<='\uffef'}
fontdir=Path('app/node_modules/@fontsource-variable/noto-sans-sc')
css=(fontdir/'index.css').read_text()
dest=Path('app/assembly/han.css') if sheet else base/'han.css'
blocks=[]
size=0
for face in css.split('@font-face {')[1:]:
    region=re.search('unicode-range: ([^;]+);',face)[1]
    src=re.search(r'url\(\./([^)]+)\)',face)[1]
    current=set()
    for glyph in region.split(','):
        bits=glyph.removeprefix('U+').split('-')
        a,b=int(bits[0],16),int(bits[-1],16)
        current.update(v for v in wanted if a<=v<=b)
    if not current: continue
    font=TTFont(fontdir/src, recalcTimestamp=False)
    current.intersection_update(font.getBestCmap().keys())
    if not current:continue
    wanted.difference_update(current)
    conf=subset.Options()
    conf.layout_features=[]
    conf.name_IDs=[0,1,2,3,4,5,6,13,14]
    sub=subset.Subsetter(options=conf)
    sub.populate(unicodes=current);sub.subset(font)
    newname='Relay Interface SC '+str(len(blocks))
    for k,v in [(1,newname),(3,newname),(4,newname),(6,newname.replace(' ',''))]:
        font['name'].setName(v,k,3,1,0x409)
    blob=BytesIO()
    font.flavor='woff2';font.save(blob)
    content=blob.getvalue();size+=len(content)
    codes=','.join('U+%04X'%i for i in sorted(current))
    blocks.append('@font-face{font-family:RelaySC;font-weight:100 900;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,'+base64.b64encode(content).decode('ascii')+') format("woff2");unicode-range:'+codes+'}')
dest.write_text('/* OFL-1.1. Subsets of Noto Sans SC Variable. See notices. */\n'+'\n'.join(blocks)+'\n',encoding='utf8')
print(len(blocks),'shards',size,'bytes','missing',''.join(chr(i) for i in sorted(wanted)))
