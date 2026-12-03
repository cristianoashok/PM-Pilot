import sys,re,os,hashlib,base64
import pathlib; P=str(pathlib.Path(__file__).resolve().parent.parent/'patches')+'/'
js='\n'.join(open(P+n).read() for n in ['v2p124.js','v2p125.js'] if os.path.exists(P+n)); css='\n'.join(open(P+n).read() for n in ['v2p124.css','v2p125.css'] if os.path.exists(P+n))
for f in sys.argv[1:]:
    s=open(f).read()
    s=re.sub(r'\n<!--p124-->.*?<!--/p124-->\n','\n',s,flags=re.S)
    blk='\n<!--p124--><style id="p124css">\n'+css+'\n</style><script id="p124js">\n'+js+'\n</script><!--/p124-->\n'
    i=s.rfind('</body>'); s=s[:i]+blk+s[i:]
    m=re.search(r'(<meta http-equiv="Content-Security-Policy" content="[^"]*?script-src )([^;"]*)',s)
    if m:
        scripts=[x for x in re.findall(r'<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)</script>',s,flags=re.I) if x.strip()]
        hs=["'sha256-"+base64.b64encode(hashlib.sha256(x.encode('utf8')).digest()).decode()+"'" for x in scripts]
        s=s[:m.start(2)]+"'self' 'wasm-unsafe-eval' "+' '.join(hs)+s[m.end(2):]
    open(f,'w').write(s); print('patched',f,len(s),'csp' if m else 'no-csp')
