import json,re
from html.parser import HTMLParser
d=json.load(open('templates.json'))
ALLOWED={"{{ .ConfirmationURL }}","{{ .Token }}","{{ .Email }}","{{ .NewEmail }}","{{ .SiteURL }}"}
need={"confirmation":["{{ .ConfirmationURL }}"],"recovery":["{{ .ConfirmationURL }}"],"email_change":["{{ .ConfirmationURL }}","{{ .Email }}","{{ .NewEmail }}"],"invite":["{{ .ConfirmationURL }}"],"magic_link":["{{ .ConfirmationURL }}"],"reauthentication":["{{ .Token }}"],"password_changed_notification":["{{ .Email }}"]}
class P(HTMLParser):
    VOID={"meta","img","br","hr","link","input"}
    def __init__(s): super().__init__(); s.stack=[]; s.err=[]; s.imgs=[]
    def handle_starttag(s,t,a):
        if t=="img": s.imgs.append(dict(a))
        if t not in s.VOID: s.stack.append(t)
    def handle_endtag(s,t):
        if t in s.VOID: return
        if s.stack and s.stack[-1]==t: s.stack.pop()
        else: s.err.append(f"</{t}> (abierto: {s.stack[-1] if s.stack else None})")
allok=True
for k,v in d.items():
    h=v["html"]; vars_=set(re.findall(r"\{\{[^}]*\}\}",h))|set(re.findall(r"\{\{[^}]*\}\}",v["subject"]))
    p=P(); p.feed(re.sub(r"<!--.*?-->","",h,flags=re.S))
    probs=[]
    if vars_-ALLOWED: probs.append(f"variables no oficiales {vars_-ALLOWED}")
    probs += ["falta "+n for n in need[k] if n not in h]
    if re.search(r"<script|<form|<input|javascript:|\son\w+=",h,re.I): probs.append("contenido prohibido")
    if p.err or p.stack: probs.append(f"HTML: {p.err[:2]} abiertos={p.stack}")
    if any(not i.get("alt") for i in p.imgs): probs.append("img sin alt")
    if any(not i.get("src","").startswith("https://") for i in p.imgs): probs.append("img no https")
    bad=[x for x in re.findall(r'href="([^"]+)"',h) if not (x.startswith("{{ .") or x.startswith("https://"))]
    if bad: probs.append(f"href raros {bad}")
    kb=len(h.encode())/1024
    if kb>100: probs.append("supera 100 KB (Gmail recorta a 102 KB)")
    allok &= not probs
    print(f"{'OK ' if not probs else 'ERR'} {k:30s} {kb:5.1f} KB  imágenes={len(p.imgs)}  enlaces de acción={h.count('href=\"{{ .ConfirmationURL }}\"')}  asunto: {v['subject']}  {probs if probs else ''}")
print("TODO OK" if allok else "HAY ERRORES")
