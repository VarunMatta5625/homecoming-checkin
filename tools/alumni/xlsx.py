# Minimal .xlsx row reader (standard library only).
import zipfile,re
from xml.etree.ElementTree import iterparse
NS='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
def col(ref):
    n=0
    for ch in ref:
        if not ch.isalpha(): break
        n=n*26+ord(ch)-64
    return n-1
def rows(path):
    z=zipfile.ZipFile(path); shared=[]
    if 'xl/sharedStrings.xml' in z.namelist():
        for _,e in iterparse(z.open('xl/sharedStrings.xml')):
            if e.tag==NS+'si': shared.append(''.join(t.text or '' for t in e.iter(NS+'t'))); e.clear()
    sheet=sorted(n for n in z.namelist() if re.match(r'xl/worksheets/sheet\d+\.xml$',n))[0]
    for _,e in iterparse(z.open(sheet)):
        if e.tag!=NS+'row': continue
        r={}
        for i,c in enumerate(e.findall(NS+'c')):
            t=c.get('t'); v=c.find(NS+'v'); ref=c.get('r'); k=col(ref) if ref else i
            if t=='inlineStr': s=''.join(x.text or '' for x in c.iter(NS+'t'))
            elif v is None: s=''
            elif t=='s': s=shared[int(v.text)]
            else: s=v.text or ''
            r[k]=s.strip()
        e.clear()
        if any(r.values()): yield [r.get(i,'') for i in range(max(r)+1)]
