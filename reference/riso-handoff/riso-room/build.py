import sys
p5 = sys.argv[1] if len(sys.argv) > 1 else "https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js"
out = sys.argv[2] if len(sys.argv) > 2 else "dist/index.html"
s = open("src/shell.html").read()
s = s.replace("__P5_SRC__", p5)
s = s.replace("/*__SPECTRA__*/", open("src/spectra.js").read() + open("src/spectra-extra.js").read())
s = s.replace("/*__ENGINE__*/", open("src/engine.js").read())
s = s.replace("/*__APP__*/", open("src/app.js").read())
open(out, "w").write(s)
print(out, len(s)//1024, "KB")
