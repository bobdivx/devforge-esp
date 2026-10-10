#!/usr/bin/env python3
import re

with open('/workspace/firmware/dfesp/dfesp.ino', 'r', encoding='utf-8', errors='replace') as f:
    content = f.read()

# Remplacer pageHtml() complètement
old_page_start = 'String pageHtml() {'
old_page_end_marker = '\nString diagHtml() {'

start_idx = content.find(old_page_start)
end_idx = content.find(old_page_end_marker, start_idx)

if start_idx == -1 or end_idx == -1:
    print("ERREUR: Impossible de trouver pageHtml()")
    exit(1)

# Nouveau pageHtml compact
new_page = '''String pageHtml() {
  String html = F("<!doctype html><html lang=fr><head><meta charset=utf-8>");
  html += F("<meta name=viewport content=\\"width=device-width,initial-scale=1,viewport-fit=cover\\">");
  html += F("<title>Configuration DevForgeESP</title><style>");
  html += F(":root{--ink:#0f172a;--line:#d5dee8;--teal:#0d6e63;--soft:#d9f3ee;--card:#fff;--bg:#eef3f7}");
  html += F("*{box-sizing:border-box;margin:0}body{min-height:100dvh;font:16px/1.4 system-ui,sans-serif;");
  html += F("color:var(--ink);background:radial-gradient(900px 420px at 10% -10%,rgba(13,110,99,.14),transparent),var(--bg);padding:1rem}");
  html += F(".w{max-width:28rem;margin:0 auto}.t{font-size:1.8rem;font-weight:800;margin-bottom:.25rem}");
  html += F(".s{margin-bottom:1rem;color:#475569;font-size:.9rem}");
  html += F(".c{background:var(--card);border:1px solid var(--line);border-radius:1.2rem;padding:1.2rem;margin-bottom:1rem;");
  html += F("box-shadow:0 10px 30px rgba(15,23,42,.06)}h2{font-size:1.1rem;font-weight:700;margin-bottom:.85rem}");
  html += F("label{display:block;font-size:.85rem;font-weight:600;margin:.75rem 0 .35rem}");
  html += F("input{width:100%;min-height:2.75rem;border:1px solid var(--line);border-radius:.875rem;padding:.65rem .85rem;");
  html += F("font-size:1rem;background:#fff}input:focus{outline:2px solid rgba(13,110,99,.35);border-color:var(--teal)}");
  html += F("button{width:100%;min-height:2.75rem;border:0;border-radius:.875rem;background:var(--teal);");
  html += F("color:#ecfdf8;font-size:1rem;font-weight:700;cursor:pointer;margin-top:.85rem}");
  html += F("button:disabled{opacity:.5}.g{background:#f1f5f9;color:var(--ink);font-weight:600}");
  html += F(".n{display:flex;align-items:center;gap:.65rem;padding:.7rem .85rem;border:1px solid var(--line);");
  html += F("border-radius:.875rem;cursor:pointer;margin-bottom:.5rem;background:#fff}");
  html += F(".n:hover,.n.a{border-color:var(--teal);background:var(--soft)}");
  html += F(".si{font-size:1.2rem}.lo{font-size:.95rem;color:#64748b}.na{flex:1;font-weight:600;font-size:.95rem}");
  html += F(".rs{font-size:.8rem;color:#64748b}.pw{display:flex;gap:.5rem}.pw input{flex:1}.pw button{width:auto;padding:0 1rem}");
  html += F(".st{padding:.75rem;border-radius:.875rem;margin-top:.85rem;font-size:.88rem;text-align:center}");
  html += F(".st.i{background:#dbeafe;color:#1e40af}.st.o{background:#dcfce7;color:#15803d}.st.e{background:#fee2e2;color:#b91c1c}");
  html += F(".h{margin-top:.75rem;font-size:.8rem;color:#64748b;line-height:1.4}");
  html += F(".sp{display:inline-block;width:1rem;height:1rem;border:2px solid #fff;border-top-color:transparent;");
  html += F("border-radius:50%;animation:s .6s linear infinite}@keyframes s{to{transform:rotate(360deg)}}");
  html += F("</style></head><body><div class=w><p class=t>DevForgeESP</p>");
  html += F("<p class=s>Connectez cette sonde au Wi-Fi pour la piloter depuis DevForge ESP.</p>");
  
  html += F("<div class=c><h2>Réseaux Wi-Fi</h2><div id=nets></div>");
  html += F("<button onclick=scan()>⟳ Rafraîchir</button>");
  html += F("<label style=\\"margin-top:1rem\\">Réseau caché</label>");
  html += F("<input id=man placeholder=\\"Nom du réseau\\" maxlength=64></div>");
  
  html += F("<div class=c><h2>Configuration</h2>");
  html += F("<label>Nom de la sonde</label>");
  html += F("<input id=nom maxlength=40 placeholder=\\"Chambre froide\\" value=\\"");
  html += esc(probeName);
  html += F("\\"><label>Emplacement</label>");
  html += F("<input id=lieu maxlength=40 placeholder=\\"Cuisine — Réserve\\" value=\\"");
  html += esc(probeZone);
  html += F("\\"><label>Mot de passe Wi-Fi</label>");
  html += F("<div class=pw><input id=pw type=password maxlength=64 placeholder=\\"Mot de passe\\">");
  html += F("<button type=button class=g onclick=\\"let p=document.getElementById('pw');");
  html += F("p.type=p.type=='password'?'text':'password';this.textContent=p.type=='password'?'Voir':'✓'\\">Voir</button></div>");
  html += F("<button onclick=conn()>Se connecter</button><div id=st></div>");
  html += F("<p class=h>ID <b>");
  html += deviceId.length() ? esc(deviceId) : String("attribué au premier flash");
  html += F("</b> · <a href=/diag style=\\"color:var(--teal)\\">Diagnostic Dallas</a></p></div>");
  
  html += F("<script>let sel='';function net(s,r,sec){let d=document.createElement('div');d.className='n';");
  html += F("d.onclick=()=>{document.querySelectorAll('.n').forEach(n=>n.classList.remove('a'));");
  html += F("d.classList.add('a');sel=s;document.getElementById('man').value=s};");
  html += F("let sig=r>-50?'▂▄▆█':r>-60?'▂▄▆☐':r>-70?'▂▄☐☐':'▂☐☐☐';");
  html += F("d.innerHTML='<span class=si>'+sig+'</span><span class=na>'+s+'</span>'+");
  html += F("'<span class=rs>'+r+' dBm</span>'+(sec?'<span class=lo>🔒</span>':'');return d}");
  html += F("function scan(){let c=document.getElementById('nets');c.innerHTML='<p style=\\"text-align:center;color:#64748b\\">Scan…</p>';");
  html += F("fetch('/api/scan').then(r=>r.json()).then(list=>{c.innerHTML='';");
  html += F("list.sort((a,b)=>b.rssi-a.rssi).forEach(w=>c.appendChild(net(w.ssid,w.rssi,w.secure)))})}");
  html += F("function conn(){let s=document.getElementById('man').value||sel,p=document.getElementById('pw').value,");
  html += F("n=document.getElementById('nom').value,l=document.getElementById('lieu').value,st=document.getElementById('st');");
  html += F("if(!s){st.className='st e';st.textContent='Choisissez un réseau';return}");
  html += F("st.className='st i';st.innerHTML='<span class=sp></span> Connexion…';");
  html += F("fetch('/connect',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},");
  html += F("body:'ssid='+encodeURIComponent(s)+'&pass='+encodeURIComponent(p)+'&name='+encodeURIComponent(n)+'&place='+encodeURIComponent(l)})");
  html += F(".then(r=>r.json()).then(d=>{if(d.ok){st.className='st o';");
  html += F("st.innerHTML='✓ Connecté ! IP '+d.ip+'<br><a href=\\"https://devforge-esp.jeser.app/flotte\\" style=\\"color:#15803d;font-weight:700\\">→ Ouvrir la console</a>'}");
  html += F("else{st.className='st e';st.textContent='✗ '+d.error}}).catch(()=>{st.className='st e';st.textContent='Erreur réseau'})}");
  html += F("scan();</script></div></body></html>");
  return html;
}

'''

# Remplacer
new_content = content[:start_idx] + new_page + content[end_idx:]

# Sauvegarder
with open('/workspace/firmware/dfesp/dfesp.ino', 'w', encoding='utf-8') as f:
    f.write(new_content)

print("✓ pageHtml() remplacé")
