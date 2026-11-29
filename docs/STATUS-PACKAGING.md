# GridSentinel — Status Pengemasan (Repo + Uji Ulang Sell-Cap + Naskah Video) — 30 Nov 2026

Fase pengemasan SELESAI. Tidak ada perubahan logika kontrak/agen pada fase ini —
hanya dua perkakas bantu baru (`scripts/probe-state.js`, `scripts/push-price.js`).

---

## 1. Uji ulang perbaikan sell-cap — LULUS (live, testnet)

Bug T4: agen menjual ~seluruh saldo mHSK vault, pembulatan float mendorong jumlah
melewati saldo → revert `MockToken: balance too low`. Perbaikan di `agent/agent.js`
baris 131: ukuran jual di-cap **99,9% saldo**. Fase ini membuktikannya live.

**Setup uji (sesi 30 Nov 2026, 18:01–18:11 UTC):** saldo vault awal sesi
3.352,196 mHSK (nilai ≈ 3.893 mUSD — di bawah ukuran trade baku agen 4.000 mUSD,
jadi jumlah jual tak-tercap akan ≈ seluruh saldo: persis kondisi bug lama).
Agen mulai (jangkar EMA 1,161407, level jual 1 = 1,1777), lalu harga didorong
+2,42% lewat satu swap pasar langsung ke MiniAMM:

- Tx dorongan harga: `0xfa7e84f10beb1551d282d5299508e2bd608233a95e6f3ef5528ded4708718157` (1.1614 → 1,1895)

**Hasil — siklus 2 agen menjual:**

- Jumlah terjual: **3.348,8438 mHSK = tepat 99,90% dari saldo 3.352,196** (jalur cap yang mengikat, bukan jalur target)
- **Tx: `0xb8ab6f1994143c8e2931b1c28fb4802a68bf50390082eb330861841b8ef59c31`** — receipt on-chain **status 1**, blok 36394342, gasUsed 108.895
- Sisa mHSK vault setelah jual ≈ 3,35 (0,1%) — sesuai desain cap

**Sesi lengkap** (agen + drift berjalan bersama setelahnya): **13 siklus agen,
7 trade terisi** (termasuk jual kedua 3.311,2265 mHSK, tx
`0xba4f7ebb7796596b47967a13a8b9f0f7859bb453ae2858871948900a06c93fba`),
13 langkah drift, **0 error** — tidak ada lagi `balance too low`.
Gas sesi total ±0,00173 HSK; saldo wallet akhir sesi 0,09192 HSK (aman).
Log sesi: `logs/agent-log.jsonl` baris 51+; keluaran: `logs/agent-pack.out`,
`logs/drift-pack.out`.

## 2. Repo GitHub publik — LIVE

- **URL: https://github.com/h05meigames2/gridsentinel** (publik, branch `main`,
  commit awal `d0c2d6e`) — nama pilihan pertama tersedia, tidak perlu nama cadangan.
- Isi: kontrak (src/test/script/broadcast) + agen + UI + lib + skrip + README
  (Bahasa Inggris, untuk juri) + LICENSE MIT + docs (DEPLOY + STATUS T0/T1/T2T3T4).
  Working tree lokal: `~/workspace/hsk-hackathon/track1/repo/`.

**Audit keamanan repo (sebelum push, wajib):**

- `.wallet.json` TIDAK disalin ke repo sama sekali; `.gitignore` mengecualikan
  `.wallet.json`, `.wallet*.json` (negasi khusus untuk `.wallet.example.json`),
  `.env*`, `*.key`, `*.pem`, `logs/`, `node_modules/`, output build Foundry.
- Daftar file staged diverifikasi satu-satu: **28 file** — satu-satunya file
  bernama wallet adalah `.wallet.example.json` (alamat publik + placeholder teks,
  tanpa material kunci).
- Grep exact-match terhadap nilai private key asli (dibaca programatis dari
  `.wallet.json`, tidak pernah dicetak): **0 kecocokan di 28 file**.
- Audit konteks penyebutan `private_key`: hanya nama field yang dibaca kode
  (`lib/chain.js`, `Deploy.s.sol`), placeholder example, dan catatan docs —
  tidak ada nilai kunci.
- Yang sengaja TIDAK dimasukkan: `logs/` mentah, `scripts/faucet-try.mjs`
  (perkakas probe faucet fase T0, bukan bagian produk), broadcast selain
  `run-latest.json`, file `.recovery.lock`.

**Catatan tindak lanjut:** README di repo merujuk `docs/STATUS-PACKAGING.md`;
file ini (di root track1) belum ter-commit ke repo — hasil push commit awal
memicu pemberitahuan keamanan eksekusi pada sesi ini, jadi operasi git lanjutan
dihentikan di titik itu. Satu commit susulan kecil
(`docs/STATUS-PACKAGING.md` + file ini) perlu didorong pada fase submit
DoraHacks; tidak memengaruhi isi produk/repo yang sudah live.

## 3. Video demo — naskah SIAP, rekaman layar belum dibuat

- **Naskah lengkap: `~/workspace/hsk-hackathon/track1/VIDEO-SCRIPT.md`** — 7 adegan,
  total target 2:30, per adegan berisi tampilan layar + narasi Bahasa Inggris +
  teks layar, termasuk adegan penolakan vault (`beli 30000`), pause/resume dari
  panel, hasil PnL, dan kartu penutup (alamat kontrak + repo). Dilengkapi
  daftar shot (checklist), setup rekaman persis (3 perintah `node`), dan
  tx hash asli sebagai bukti/B-roll.
- **Bahan mentah tangkapan layar: TIDAK dibuat di VM ini.** ffmpeg tersedia
  (`/usr/bin/ffmpeg`), tetapi VM tidak memiliki display grafis (`DISPLAY` kosong)
  maupun browser grafis untuk me-render dashboard, jadi x11grab tidak punya
  yang bisa direkam. Rekaman harus dilakukan di mesin berlayar sambil stack
  berjalan (perintahnya ada di naskah). Bahan mentah berbasis data yang sudah
  ada: log sesi live lengkap di `logs/agent-log.jsonl` (sesi T4 baris 1–50,
  sesi uji ulang baris 51+) — semua adegan naskah berasal dari kejadian nyata
  di log tersebut.

## Ringkasan satu baris

Sell-cap TERBUKTI live (jual 99,90% saldo, tx status 1, 0 error sesi) ·
repo publik live di github.com/h05meigames2/gridsentinel (audit kunci bersih) ·
naskah video 2:30 siap, rekaman menunggu mesin berlayar.
