// GridSentinel — ANTARMUKA (T3)
// Server web lokal ringan (Node http murni, tanpa framework). Menampilkan
// data live on-chain + log agen, dan panel perintah gaya percakapan yang
// diterjemahkan menjadi aksi nyata (panggilan kontrak / ubah config agen).
// Perintah: status | posisi | pnl | risiko <persen> | grid <persen> |
//           pause | resume | beli <mUSD> | jual <mHSK> | bantuan
const http = require('http');
const fs = require('fs');
const {
  SESSION_PATH, loadConfig, saveConfig, getProvider, getWallet, getContracts,
  withTxLock, logEvent, readLogTail, num, parse, revertReason,
} = require('../lib/chain');

const provider = getProvider();
const wallet = getWallet(provider);
const contracts = getContracts(wallet);
const { amm, vault, mUSD, mHSK } = contracts;

async function chainState() {
  const vaultAddr = await vault.getAddress();
  const [price, portfolio, usdBal, hskBal, paused, autoPaused, halted,
    maxTradeBps, maxDailyLossBps, dayStartValue, lossBreached, reserveA, reserveB] = await Promise.all([
    amm.spotPriceBInA(), vault.portfolioValue(),
    mUSD.balanceOf(vaultAddr), mHSK.balanceOf(vaultAddr),
    vault.paused(), vault.autoPaused(), vault.tradingHalted(),
    vault.maxTradeBps(), vault.maxDailyLossBps(), vault.dayStartValue(), vault.lossBreached(),
    amm.reserveA(), amm.reserveB(),
  ]);
  let session = null;
  try { session = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8')); } catch (_) {}
  const portfolioN = num(portfolio);
  const pnl = session ? portfolioN - session.startPortfolioUsd : null;
  return {
    price: num(price),
    portfolioUsd: portfolioN,
    vaultUsd: num(usdBal),
    vaultHsk: num(hskBal),
    vaultHskValueUsd: num(hskBal) * num(price),
    paused, autoPaused, halted, lossBreached,
    maxTradePct: Number(maxTradeBps) / 100,
    maxDailyLossPct: Number(maxDailyLossBps) / 100,
    dayStartValueUsd: num(dayStartValue),
    reserveUsd: num(reserveA), reserveHsk: num(reserveB),
    sessionStartUsd: session ? session.startPortfolioUsd : null,
    sessionStartTs: session ? session.startTs : null,
    pnlUsd: pnl,
    pnlPct: session && session.startPortfolioUsd ? (pnl / session.startPortfolioUsd) * 100 : null,
    config: loadConfig(),
    events: readLogTail(120),
  };
}

async function runCommand(raw) {
  const parts = String(raw || '').trim().split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const arg = parts[1] !== undefined ? Number(parts[1]) : null;
  const s = await chainState();
  let output;

  const sendVault = async (fn) => withTxLock(provider, wallet, async (nonce) => {
    const tx = await fn(nonce);
    return tx.wait();
  });

  try {
    switch (cmd) {
      case 'status':
        output = `Harga ${s.price.toFixed(4)} mUSD/mHSK | Portofolio ${s.portfolioUsd.toFixed(2)} mUSD | Vault ${s.halted ? 'BERHENTI' : 'AKTIF'} (pause manual=${s.paused}, auto-pause=${s.autoPaused}) | Batas trade ${s.maxTradePct}%/tx, batas rugi harian ${s.maxDailyLossPct}%`;
        break;
      case 'posisi':
        output = `Vault memegang ${s.vaultUsd.toFixed(2)} mUSD + ${s.vaultHsk.toFixed(4)} mHSK (senilai ${s.vaultHskValueUsd.toFixed(2)} mUSD). Total portofolio ${s.portfolioUsd.toFixed(2)} mUSD. Pool: ${s.reserveUsd.toFixed(0)} mUSD / ${s.reserveHsk.toFixed(0)} mHSK.`;
        break;
      case 'pnl':
        output = s.pnlUsd === null
          ? 'Sesi agen belum tercatat — PnL belum tersedia.'
          : `PnL sesi: ${s.pnlUsd >= 0 ? '+' : ''}${s.pnlUsd.toFixed(2)} mUSD (${s.pnlPct >= 0 ? '+' : ''}${s.pnlPct.toFixed(3)}%) sejak ${s.sessionStartTs} (awal ${s.sessionStartUsd.toFixed(2)} mUSD, sekarang ${s.portfolioUsd.toFixed(2)} mUSD).`;
        break;
      case 'pause': {
        const rc = await sendVault((nonce) => vault.pause({ nonce }));
        output = `Vault di-PAUSE oleh owner. Semua trade agen kini ditolak on-chain. tx ${rc.hash}`;
        break;
      }
      case 'resume': {
        const rc = await sendVault((nonce) => vault.resume({ nonce }));
        output = `Vault di-RESUME. Snapshot hari diambil ulang dari nilai saat ini; trading aktif lagi. tx ${rc.hash}`;
        break;
      }
      case 'risiko': {
        if (!(arg > 0 && arg <= 100)) { output = 'Format: risiko <persen 1-100> — batas ukuran satu trade sebagai % portofolio.'; break; }
        const curLoss = await vault.maxDailyLossBps();
        const rc = await sendVault((nonce) => vault.setLimits(Math.round(arg * 100), curLoss, { nonce }));
        output = `Batas ukuran trade diubah menjadi ${arg}% portofolio (batas rugi harian tetap ${Number(curLoss) / 100}%). tx ${rc.hash}`;
        break;
      }
      case 'grid': {
        if (!(arg > 0 && arg <= 20)) { output = 'Format: grid <persen 0-20> — jarak dasar grid dalam %. Agen membaca config ini setiap siklus.'; break; }
        const cfg = loadConfig();
        cfg.agent.baseGridSpacingPct = arg;
        saveConfig(cfg);
        output = `Jarak dasar grid diubah menjadi ${arg}%. Berlaku mulai siklus agen berikutnya (jarak efektif tetap diskalakan volatilitas).`;
        break;
      }
      case 'beli': {
        if (!(arg > 0)) { output = 'Format: beli <jumlah mUSD> — beli mHSK lewat RiskVault.'; break; }
        const rc = await sendVault((nonce) => vault.buyHSK(parse(arg), { nonce }));
        output = `BELI terisi: ${arg} mUSD -> mHSK lewat RiskVault. tx ${rc.hash}`;
        break;
      }
      case 'jual': {
        if (!(arg > 0)) { output = 'Format: jual <jumlah mHSK> — jual mHSK lewat RiskVault.'; break; }
        const rc = await sendVault((nonce) => vault.sellHSK(parse(arg), { nonce }));
        output = `JUAL terisi: ${arg} mHSK -> mUSD lewat RiskVault. tx ${rc.hash}`;
        break;
      }
      case 'bantuan':
      case 'help':
        output = 'Perintah: status | posisi | pnl | risiko <persen> | grid <persen> | pause | resume | beli <mUSD> | jual <mHSK>';
        break;
      default:
        output = `Perintah tidak dikenal: "${cmd}". Ketik "bantuan" untuk daftar perintah.`;
    }
    logEvent({ actor: 'ui', type: 'command', command: raw, ok: true, output });
    return { ok: true, output };
  } catch (e) {
    const reason = revertReason(e);
    output = `DITOLAK/GAGAL: ${reason}`;
    logEvent({ actor: 'ui', type: 'command', command: raw, ok: false, output });
    return { ok: false, output };
  }
}

const PAGE = `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><title>GridSentinel — Dashboard</title>
<style>
 body{font-family:ui-monospace,Menlo,Consolas,monospace;background:#0d1117;color:#e6edf3;margin:0;padding:20px}
 h1{font-size:20px;margin:0 0 4px} .sub{color:#8b949e;font-size:12px;margin-bottom:16px}
 .cards{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:16px}
 .card{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:12px 16px;min-width:170px}
 .card .k{color:#8b949e;font-size:11px;text-transform:uppercase} .card .v{font-size:20px;margin-top:4px}
 .ok{color:#3fb950}.bad{color:#f85149}.warn{color:#d29922}
 table{width:100%;border-collapse:collapse;background:#161b22;border:1px solid #30363d;border-radius:8px;font-size:12px}
 th,td{padding:6px 8px;border-bottom:1px solid #21262d;text-align:left;vertical-align:top}
 th{color:#8b949e} .panel{margin-top:16px;background:#161b22;border:1px solid #30363d;border-radius:8px;padding:14px}
 input[type=text]{width:70%;background:#0d1117;border:1px solid #30363d;color:#e6edf3;padding:9px;border-radius:6px;font-family:inherit}
 button{background:#238636;border:0;color:#fff;padding:9px 18px;border-radius:6px;cursor:pointer;font-family:inherit}
 #out{white-space:pre-wrap;margin-top:10px;font-size:13px;color:#aff5b4} #out.err{color:#ffa198}
 .tx{color:#58a6ff;font-size:11px}
</style></head><body>
<h1>GridSentinel — Agen Grid Trading Adaptif-Volatilitas</h1>
<div class="sub">HSK Chain Testnet (chain 133) · MiniAMM 0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de · RiskVault 0xE53D43F063D3F7321D9690752499204037765bE5 · data live on-chain + log agen</div>
<div class="cards" id="cards"></div>
<div class="panel"><b>Panel Perintah</b> — ketik: status · posisi · pnl · risiko &lt;%&gt; · grid &lt;%&gt; · pause · resume · beli &lt;mUSD&gt; · jual &lt;mHSK&gt;
 <div style="margin-top:10px"><input type="text" id="cmd" placeholder="mis. status / pause / beli 1000"><button onclick="sendCmd()">Kirim</button></div>
 <div id="out"></div></div>
<h3 style="margin-top:20px">Aktivitas terakhir (agen = hijau, drift pasar = kuning, perintah UI = biru)</h3>
<table><thead><tr><th>Waktu</th><th>Aktor</th><th>Jenis</th><th>Rincian</th><th>Tx</th></tr></thead><tbody id="rows"></tbody></table>
<script>
function f(n,d=2){return n===null||n===undefined?'—':Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})}
async function refresh(){
 const s=await (await fetch('/api/state')).json();
 const pnlCls=s.pnlUsd===null?'':(s.pnlUsd>=0?'ok':'bad');
 document.getElementById('cards').innerHTML=
  '<div class="card"><div class="k">Harga mHSK</div><div class="v">'+f(s.price,4)+' mUSD</div></div>'
 +'<div class="card"><div class="k">Portofolio Vault</div><div class="v">'+f(s.portfolioUsd)+' mUSD</div></div>'
 +'<div class="card"><div class="k">PnL Sesi</div><div class="v '+pnlCls+'">'+(s.pnlUsd===null?'—':(s.pnlUsd>=0?'+':'')+f(s.pnlUsd)+' mUSD')+'</div></div>'
 +'<div class="card"><div class="k">Posisi Vault</div><div class="v" style="font-size:14px">'+f(s.vaultUsd)+' mUSD<br>'+f(s.vaultHsk,2)+' mHSK</div></div>'
 +'<div class="card"><div class="k">Status Vault</div><div class="v '+(s.halted?'bad':'ok')+'">'+(s.halted?'BERHENTI':'AKTIF')+'</div><div style="font-size:11px;color:#8b949e">pause='+s.paused+' · auto-pause='+s.autoPaused+' · rugi harian terlanggar='+s.lossBreached+'</div></div>'
 +'<div class="card"><div class="k">Batas Risiko</div><div class="v" style="font-size:14px">trade maks '+s.maxTradePct+'%/tx<br>rugi harian maks '+s.maxDailyLossPct+'%</div></div>'
 +'<div class="card"><div class="k">Grid Agen</div><div class="v" style="font-size:14px">jarak dasar '+s.config.agent.baseGridSpacingPct+'%<br>ukuran '+f(s.config.agent.tradeSizeUsd,0)+' mUSD · interval '+(s.config.agent.intervalMs/1000)+'s</div></div>';
 const rows=s.events.slice().reverse().slice(0,40).map(e=>{
   let det='',cls='';
   if(e.type==='cycle'){det='harga '+f(e.price,4)+' · EMA '+f(e.ema,4)+' · vol '+f(e.vol*100,2)+'% · jarak '+f(e.spacingPct,2)+'% · aksi <b>'+e.action+'</b> — '+e.reason;cls='style="color:#3fb950"'}
   else if(e.type==='trade'){det='<b>'+e.side.toUpperCase()+'</b> level '+e.level+' @ '+f(e.price,4)+(e.usdAmount?' · '+f(e.usdAmount)+' mUSD':'')+(e.hskAmount?' · '+f(e.hskAmount,2)+' mHSK':'');cls='style="color:#3fb950"'}
   else if(e.type==='drift'){det=e.direction+' · '+f(e.amountIn,0)+' '+e.inputToken+' · '+f(e.priceBefore,4)+' → '+f(e.priceAfter,4)+' ('+(e.movePct>=0?'+':'')+f(e.movePct)+'%)';cls='style="color:#d29922"'}
   else if(e.type==='command'){det='"'+e.command+'" → '+e.output;cls='style="color:#58a6ff"'}
   else if(e.type==='error'){det='ERROR: '+e.error;cls='style="color:#f85149"'}
   else {det=e.msg||''}
   return '<tr><td>'+e.ts.slice(11,19)+'</td><td '+cls+'>'+e.actor+'</td><td>'+e.type+'</td><td>'+det+'</td><td class="tx">'+(e.txHash?e.txHash.slice(0,14)+'…':'')+'</td></tr>';
 }).join('');
 document.getElementById('rows').innerHTML=rows;
}
async function sendCmd(){
 const el=document.getElementById('cmd'); const v=el.value.trim(); if(!v)return;
 const out=document.getElementById('out'); out.className=''; out.textContent='menjalankan…';
 const r=await (await fetch('/api/command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({command:v})})).json();
 out.className=r.ok?'':'err'; out.textContent=r.output; el.value=''; refresh();
}
document.getElementById('cmd').addEventListener('keydown',e=>{if(e.key==='Enter')sendCmd()});
refresh(); setInterval(refresh,5000);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    } else if (req.url === '/api/state') {
      const s = await chainState();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(s));
    } else if (req.url === '/api/command' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        let command = '';
        try { command = JSON.parse(body).command || ''; } catch (_) {}
        const r = await runCommand(command);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
    } else {
      res.writeHead(404); res.end('not found');
    }
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: revertReason(e) }));
  }
});

const port = loadConfig().uiPort || 8791;
server.listen(port, '127.0.0.1', () => {
  console.log(`[ui] GridSentinel UI di http://127.0.0.1:${port}`);
  logEvent({ actor: 'ui', type: 'info', msg: `UI mulai di port ${port}` });
});
