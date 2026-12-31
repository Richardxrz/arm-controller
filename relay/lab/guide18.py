"""把包内说明排成可离线阅读的网页。只读取本包的静态文件。"""
from pathlib import Path
import os,re,html,sys,json
from urllib.parse import unquote
root=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
version=json.loads((root/'project/app/package.json').read_text(encoding='utf-8'))['version']
documents=['验证/工作台复核.md','负载公式与校核.md','电机负载说明.md','使用说明.md','键鼠与模型库.md','Mac 构建.md','验证/复核结果.md','电机模型/安装说明.md']
def h(s):return html.escape(str(s))
def put(name,text):
 (root/name).write_text(text,encoding='utf8',newline='\n')
css="""
*{box-sizing:border-box}
:root{color-scheme:light;--line:#e8dee3;--base:#2b2630;--muted:#665e6a;--rose:#972959;--pink:#f9e8ef;--bg:#fbf9fb}
body{margin:0;color:var(--base);font:16px/1.78 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;background:radial-gradient(ellipse 90vw 59vh at 86% -19%,#fae2ec,transparent),var(--bg);overflow-wrap:anywhere}
a{color:var(--rose);text-decoration:underline;text-decoration-color:#dcb8c9;text-underline-offset:4px}
a:hover{text-decoration-color:currentColor}
:focus-visible{outline:3px solid #b84178;outline-offset:4px}
header{display:flex;align-items:center;justify-content:space-between;gap:14px;border-bottom:1px solid var(--line);padding:19px 0;flex-wrap:wrap}
header a{text-decoration:none;color:inherit}header strong{font:italic 800 27px Arial;letter-spacing:-1.3px;margin-right:12px}
small,footer,figcaption{color:var(--muted);font-size:14px}
nav{display:flex;align-items:center;gap:23px;flex-wrap:wrap}
nav a{font-weight:550;color:#524955;font-size:15px;text-decoration:none}
nav a:hover{color:var(--rose);text-decoration:underline}
nav a.cta,a.cta{display:inline-block;text-decoration:none;background:#2c2630;border-radius:28px;padding:10px 21px;font-weight:600;color:white;font-size:15px}
a.cta:hover{background:#85234e}
main,footer,header{width:min(1192px,90%);margin:auto}
article{max-width:980px;margin:40px auto 80px}
p,li{color:#514853}
b,strong{color:var(--base)}
h1,h2,h3{line-height:1.32;letter-spacing:-.035em;text-wrap:balance}
h1{font-size:clamp(30px,3.1vw,44px);margin:18px 0}
h2{font-size:25px;margin:41px 0 14px;border-top:1px solid var(--line);padding-top:25px}
h3{font-size:19px;margin:25px 0 12px}
li{margin:8px 0}ul,ol{padding-left:24px}
.scroll{margin:23px 0;border-radius:16px;overflow-x:auto;border:1px solid var(--line)}
table{border-collapse:collapse;width:100%;text-align:left;font-size:15px;line-height:1.62;background:#ffffffcc}
thead{background:#f3edf1}
th,td{padding:12px 15px;vertical-align:top;min-width:95px}
th{white-space:nowrap;font-size:14px}
td{border-top:1px solid #efe7eb}td:first-child{min-width:137px}
td.num{white-space:nowrap;text-align:right}
pre,code{font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:15px}
code{background:#f3ecf0;border-radius:5px;padding:2px 5px}
pre{line-height:1.88;overflow:auto;background:#302938;color:#fcf6fb;padding:22px 26px;margin:18px 0;border-radius:17px}
footer{padding:23px 0 50px;margin-top:45px;border-top:1px solid var(--line);display:flex;gap:22px;flex-wrap:wrap;justify-content:space-between}
.lead{display:grid;grid-template-columns:minmax(240px, .74fr) minmax(0,1.26fr);align-items:center;gap:42px;margin:42px 0 10px}
.lead h1{margin:10px 0;font-size:clamp(31px,3.25vw,45px);letter-spacing:-.045em}
.lead p{margin:1em 0 1.5em}
.kicker{color:var(--rose);font-size:14px;font-weight:650;letter-spacing:.075em}
figure{min-width:0;margin:0}
#viewer{border-radius:23px;overflow:hidden;box-shadow:0 10px 32px #61273f12;background:#f1e9ee;display:block;aspect-ratio:8/5}
#viewer img{display:block;width:100%;height:100%;object-fit:contain}
.tabs{display:flex;gap:4px;flex-wrap:wrap;margin:14px 0 0;justify-content:center}
button{color:#584e59;font:inherit;font-size:14px;font-weight:600;border:1px solid transparent;background:transparent;padding:6px 15px;border-radius:22px;cursor:pointer}
button[aria-pressed=true]{color:#85214b;background:var(--pink);border-color:#edd2df}
button:hover{border-color:#d6bac9}
.buttons{display:flex;align-items:center;gap:19px;flex-wrap:wrap}
.shelf{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:30px;padding:28px 0;border-top:1px solid var(--line);margin-top:38px}
.shelf h2{font-size:21px;border:0;padding:0;margin:0 0 15px}
.shelf p{font-size:15px;margin:8px 0 13px}
.shelf a{font-weight:600;font-size:15px}
.subnav{display:flex;gap:12px 23px;flex-wrap:wrap;margin-top:8px;padding:20px 0;border-top:1px solid var(--line)}
.subnav a{font-size:15px}
.note{font-size:14px;margin:5px 0;color:var(--muted)}
@media(max-width:865px){.lead{grid-template-columns:1fr;gap:22px;margin-top:26px}.shelf{grid-template-columns:1fr;gap:20px;margin-top:22px}nav{gap:13px}header small{display:none}header a.cta{padding:7px 14px}header{padding:14px 0}.lead h1{margin:7px 0}.lead p{margin:10px 0 16px}}
@media(max-width:500px){body{font-size:15px}header,main,footer{width:92%}nav{gap:12px}nav a{font-size:13px}header strong{font-size:23px;margin-right:0}header .cta{display:none!important}button{padding:6px 8px;font-size:13px}pre{font-size:13px;padding:16px}h2{font-size:22px}.shelf{gap:20px}td{font-size:14px}th,td{padding:10px}.tabs{gap:1px}article{margin-top:26px}}
@media print{header,footer,nav,.tabs,.buttons,.subnav{display:none}main{width:100%}body,td{font-size:10pt;background:white;color:black}article{margin:0}table,pre{font-size:9pt}tr,pre{break-inside:avoid}h1,h2,h3{break-after:avoid}a{color:inherit;text-decoration:none}pre{color:black;background:#fafafa;border:1px solid #ccc;white-space:pre-wrap}th,td{padding:6px;min-width:0!important}.scroll{border-radius:0;overflow:visible}h2{font-size:16pt}}
"""
def shell(title,body,base=''):
 return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>{h(title)} · Relay {h(version)}</title><style>{css}</style></head>
<body><header><a href="{base}先读我.html"><strong>Relay</strong><small>{h(version)}　/　机械臂工作台</small></a>
<nav><a href="{base}使用说明.html">使用说明</a><a href="{base}负载公式与校核.html">计算公式</a><a href="{base}验证/工作台复核.html">验证记录</a><a class="cta" href="{base}Relay.html">打开工作台 ↗</a></nav></header>
<main>{body}</main>
<footer><span>Relay {h(version)}　·　离线模型预览与估算　·　未连接实机</span><a href="{base}先读我.html">返回图文入口 ↑</a></footer></body></html>"""
def render_doc(path):
 base='../' if '/' in path else ''
 def link(m):
  url=m[2]
  if not url.startswith(('https://','http://')):
   key=(root/path).parent/unquote(url)
   if key.resolve().relative_to(root).as_posix() in documents:url=url[:-3]+'.html'
  return f'<a href="{url}">{m[1]}</a>'
 def inline(s):
  s=h(s)
  s=re.sub(r'\[([^]]+)\]\(([^)]+)\)',link,s)
  s=re.sub(r'`([^`]+)`',r'<code>\1</code>',s)
  return re.sub(r'\*\*(.+?)\*\*',r'<b>\1</b>',s)
 lines=(root/path).read_text(encoding='utf-8-sig').splitlines()
 stack=['<article>']
 i=0
 while i<len(lines):
  row=lines[i].rstrip()
  i+=1
  if not row.strip():continue
  if row.startswith('```'):
   block=[]
   while i<len(lines) and not lines[i].startswith('```'):
    block.append(lines[i]);i+=1
   i+=1
   stack.append('<pre>'+h('\n'.join(block))+'</pre>')
  elif row.startswith('|'):
   cols=lambda v:[s.strip() for s in v.strip().strip('|').split('|')]
   head=cols(row);align=cols(lines[i]);i+=1
   table='<div class="scroll"><table><thead><tr>'+''.join('<th scope="col">'+inline(s)+'</th>' for s in head)+'</tr></thead><tbody>'
   while i<len(lines) and lines[i].startswith('|'):
    cells=cols(lines[i]);i+=1
    assert len(cells)==len(head),(path,cells)
    table+='<tr>'+''.join(('<td class="num">' if align[j].endswith(':') else '<td>')+inline(t)+'</td>' for j,t in enumerate(cells))+'</tr>'
   stack.append(table+'</tbody></table></div>')
  elif row.startswith('#'):
   n=row.index(' ')
   stack.append(f'<h{n}>'+inline(row[n+1:])+f'</h{n}>')
  elif re.match(r'^(-|\d+\.) ',row):
   tag='ul' if row.startswith('-') else 'ol'
   stack.append('<'+tag+'>');i-=1
   pattern=r'^- ' if tag=='ul' else r'^\d+\. '
   while i<len(lines) and re.match(pattern,lines[i]):
    stack.append('<li>'+inline(re.sub(pattern,'',lines[i]))+'</li>');i+=1
   stack.append('</'+tag+'>')
  else:stack.append('<p>'+inline(row)+'</p>')
 stack.append('</article>')
 put(path[:-3]+'.html',shell(lines[0][2:],'\n'.join(stack),base))
for doc in documents:render_doc(doc)
gallery=[
 ('工作台外观','工作台','浅青灰背景与钛银材质'),
 ('主题与玻璃','主题库','浅色柔光和玻璃高光设置'),
 ('快捷搜索','搜索','使用快捷键搜索工作台命令'),
 ('输入映射方案','映射','本机输入方案和关节预览'),
 ('项目存档','存档','项目导出及本机存档')]
buttons=''.join(f'<button aria-pressed="{str(i==0).lower()}" data-img="检查图/{h(file)}.jpg" data-alt="{h(alt)}">{h(name)}</button>' for i,(file,name,alt) in enumerate(gallery))
intro="""<section class="lead"><div>
<div class="kicker">RELAY　/　工作台指南</div>
<h1>从主题库开始</h1>
<p>在工作台右上角切换外观。用「液态玻璃」调整工具条的透明度，让高光跟随鼠标。按 <b>Ctrl K</b> 或 <b>⌘ K</b> 查找关节、视角与命令。</p>
<div class="buttons"><a class="cta" href="Relay.html">打开工作台　↗</a><a href="检查图/六套主题.jpg">对比六套主题</a></div>
</div>
<figure><a id="viewer" href="检查图/工作台外观.jpg" aria-label="查看当前检查图原图"><img src="检查图/工作台外观.jpg" alt="柔光背景下的机械臂工作台"></a>
<div class="tabs" role="group" aria-label="切换检查图">"""+buttons+"""</div></figure></section>
<div class="shelf">
<div><h2>调节玻璃和底色</h2><p>先试「松林雾」和「钛银」。保留材质后切换底色，用按住对比和收起面板检查轮廓。小组件的交互高光可以单独关闭。</p><a href="使用说明.html">查看外观和快捷操作 →</a></div>
<div><h2>检查输入</h2><p>选择一个关节查看实际输入和波形。为不同演示保存多套按键方案，点「应用映射」后再回到工作台。</p><a href="键鼠与模型库.html">查看按键和模型库 →</a></div>
<div><h2>在另一台电脑继续</h2><p>按 Ctrl S 或 ⌘ S，导出 .relay 文件。新电脑使用相同版本，预览片段和输入来源后确认切换。外部模型请另行保留。</p><a href="验证/工作台复核.html">查看本版复核 →</a></div>
</div>
<div class="subnav"><a href="电机负载说明.html">负载说明</a><a href="检查图/腕部关节与打印接口.jpg">历史装配图</a><a href="键鼠与模型库.html">键鼠与模型库</a><a href="电机模型/装配检视.html">电机检视</a><a href="电机模型/安装说明.html">电机型号</a><a href="负载示例/零件质量图册.html">质量图册</a><a href="动力学校核/关节扭矩分项.csv">六轴参考表</a><a href="负载示例/07-上部打印接口.json">默认参数</a><a href="Mac 构建.html">Mac 打开方式</a></div>
<p class="note">安装版可从开始菜单打开 Relay。ZIP 请先解压，Windows 便携版打开 Windows 文件夹里的 Relay.exe，Mac 打开 Relay.html。本机存档只保留最近三份。界面使用本地模拟输入，未连接真实设备。</p>
<script>
const view=document.getElementById('viewer'),image=view.querySelector('img'),all=document.querySelectorAll('[data-img]')
for (const b of all) b.addEventListener('click',()=>{
 for (const other of all)other.setAttribute('aria-pressed',String(b===other))
 view.href=image.src=b.dataset.img
 image.alt=b.dataset.alt
})
</script>"""
put('先读我.html',shell('图文入口',intro))
