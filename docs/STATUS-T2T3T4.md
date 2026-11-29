# GridSentinel — Status T2 + T3 + T4 (Agen, Antarmuka, Uji End-to-End) — 30 Nov 2026

Semua tahap SELESAI dan terverifikasi live di HSK Chain testnet (chain 133).
Log mentah sesi: `logs/agent-log.jsonl` (50 event), `logs/agent.out`, `logs/drift.out` + `logs/drift2.out`, `logs/ui.out`.

---

## T2 — Agen trading (`agent/agent.js`, Node.js + ethers v6)

- Tiap siklus (interval 20 dtk, dari `config.json`): baca harga spot MiniAMM → riwayat harga → **EMA** (periode 8) + **volatilitas terealisasi** (simpangan baku log-return 10 sampel terakhir).
- **Grid adaptif**: jangkar = EMA; jarak grid = basis 2% diskalakan volatilitas (vol naik → jarak melebar 1,2–6% + faktor ukuran mengecil 0,4–1,0); 3 level beli + 3 level jual multiplikatif dari jangkar; grid di-jangkar ulang saat EMA bergeser > ½ jarak.
- Eksekusi HANYA lewat RiskVault (`buyHSK`/`sellHSK`), ukuran ≤20% portofolio (di bawah batas on-chain 25%). Keputusan lengkap (harga, EMA, vol, jarak, level, aksi, alasan) → JSONL di `logs/agent-log.jsonl`.
- **Market drift** (`agent/drift.js`, terpisah & tertandai `actor:"drift"`): harga pool hanya bergerak bila ada swap, jadi skrip ini mensimulasikan pasar eksternal — swap acak-walk LANGSUNG ke MiniAMM (bukan vault) dalam mode tren 2–4 langkah dengan bias mean-reversion ke pita 0,85–1,18. Dana drift = mock token yang di-mint sendiri (wallet awalnya 0 token): mint mUSD tx `0x71f6264a764019b730a8929301be865596f2dacc085de93d67a7e28da2756df0`, mint mHSK tx `0xd51c8a3b4062c48e63e2887f53221bb63aa84888421dff41233565bb560e64a6`, approve keduanya ke AMM.
- Karena agen + drift + UI memakai wallet yang sama, semua tx diserialkan via file-lock bersama (`lib/chain.js → withTxLock`, nonce pending segar) — nol tabrakan nonce selama sesi.

## T3 — Antarmuka (`ui/server.js`, Node http murni, port 8791)

- Halaman dashboard ter-render dengan data LIVE on-chain (terverifikasi via `curl /` + `/api/state`): harga, portofolio vault, PnL sesi, posisi mUSD/mHSK, status vault (aktif/pause/auto-pause/loss-breached), batas risiko, konfigurasi grid, dan tabel aktivitas gabungan (agen/drift/UI dibedakan warna).
- Panel perintah gaya percakapan → aksi nyata: `status`, `posisi`, `pnl`, `risiko <persen>` (setLimits on-chain), `grid <persen>` (tulis config agen, berlaku siklus berikutnya), `pause`, `resume`, `beli <mUSD>`, `jual <mHSK>`, `bantuan`.
- **Bukti pause/resume dari panel** (lihat T4): pause tx `0xcdea74c6e1a125c70aa2e7a21522b60157872dbb1ee9c8364fbc5b9121c2df8a` → `/api/state` membuktikan `paused=true, halted=true`; resume tx `0x7d4bbeed7c4892595ef1b0188c553a37746f89a69e5e6ee76b17370066da762b` → `halted=false`, trading jalan lagi (agen membeli lagi sesudahnya).

## T4 — Uji end-to-end (sesi gabungan drift + agen + UI)

Satu sesi kontinu ±9 menit, 30 Nov 2026 ±00:50–00:59 WIB (17:50–17:59 UTC):

| Metrik | Hasil | Syarat |
|---|---|---|
| Siklus keputusan agen | **16** | ≥10 ✓ |
| Trade agen terisi | **5** (2 beli, 3 jual) | ≥2 ✓ |
| Langkah drift pasar | 16 | — |
| Penolakan vault disengaja | **1** ✓ | ≥1 ✓ |
| Perintah panel dieksekusi | 4 (status, beli-oversize, pause, resume) | pause+resume ✓ |

**Trade agen terisi (tx hash):**
- BELI level 1 — 3.537,88 mUSD — `0xe99b89a88fecc7ba053e804d5bf71a293934f58734808645aa61f587dff8a008`
- JUAL level 1 — 2.685,39 mHSK — `0x77c41bf1badeae0fd2e6f7774142e46ca5eb1b4a5ce83b4c15f6f1cb2d68a5cd`
- JUAL level 1 — 800,08 mHSK — `0x5f6a1db859577f5b87adb9a21de9c597fcadf2ef325cc348daf46cfe012b5051`
- BELI level 1 — 3.290,65 mUSD — `0x814fa1e03293c88740642f16119190db76dad08c8a785bfda4d4051c0b7933df`
- JUAL level 1 — 2.879,84 mHSK — `0xf75225c1a9991572876ac797f3a82c1601596a6a3bdc93aa6aa1684f99e0239a`

**Penolakan vault disengaja (dari panel UI):** perintah `beli 30000` (60% portofolio, batas on-chain 25%) → vault menolak, tampil di UI + log:
`DITOLAK/GAGAL: RiskVault: trade size exceeds limit` — penegakan risiko on-chain bekerja persis seperti dirancang.

**Hasil sesi:** portofolio 50.000 → **50.677,23 mUSD (PnL +677,23 / +1,35%)**; posisi akhir vault 50.267,55 mUSD + 375,75 mHSK; harga akhir 1,0903. Gas sesi: ±0,002 HSK untuk ±45 tx (saldo wallet akhir 0,09376 HSK — aman).

**Catatan jujur:**
- Satu percobaan jual agen gagal (`MockToken: balance too low`, siklus 15): menjual ~seluruh saldo mHSK + pembulatan jumlah melewati saldo. Sudah diperbaiki di kode (ukuran jual di-cap 99,9% saldo); perbaikan belum diuji ulang live — sesi yang tercatat memakai kode sebelum perbaikan.
- Jendela pause manual (±15 dtk) jatuh di antara dua siklus agen (interval 20 dtk), jadi tidak ada siklus agen yang tercatat berstatus halted; status halted terbukti dari pembacaan on-chain `/api/state` selama pause, dan pemblokiran trade saat pause sudah terbukti di forge test T1 (`testOwnerPauseBlocksAgent`).
- Drift versi pertama (arah acak tiap langkah) hanya berosilasi di atas jangkar dan tidak memicu beli; diganti mode tren 2–4 langkah (`drift2.out`) — setelah itu grid terpicu dua arah.

## Cara menjalankan lagi

```
cd ~/workspace/hsk-hackathon/track1
node ui/server.js        # http://127.0.0.1:8791
node agent/drift.js      # simulasi pasar (opsional, untuk demo)
node agent/agent.js      # agen trading
```
Parameter agen/drift/UI: `config.json` (interval, jarak grid, ukuran, pita drift, port).
