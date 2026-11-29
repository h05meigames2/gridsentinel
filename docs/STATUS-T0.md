# GridSentinel — Status T0 (Setup) — 30 Nov 2026 ±00:47 WIB

## Selesai
- Toolchain VM terverifikasi: node v24.22.1, npm 10.9.4, **Foundry forge/cast/anvil 1.10.1** (`~/.foundry/bin`), Python 3.12.3. Dipakai: Foundry (tercepat).
- RPC testnet hidup: `https://testnet.hsk.xyz` → chain ID **133**, block 36.393.732 saat cek.
- Struktur proyek dibuat: `~/workspace/hsk-hackathon/track1/{contracts,agent,ui,logs,scripts}`.
- **Wallet proyek BARU** dibuat: `0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621`
  - File: `~/workspace/hsk-hackathon/track1/.wallet.json` (chmod 600). Private key TIDAK ditulis di file lain mana pun.
  - Saldo saat ini: **0 HSK testnet**.

## BLOCKER KERAS — Faucet wajib reCAPTCHA (butuh browser riil)
Faucet resmi `https://faucet.hsk.xyz` → redirect `https://faucet.hskchain.net/faucet` (SPA).
Klaim lewat API `https://faucet-api.hashkeychain.net` endpoint `POST /api/faucet/drip`.

Bukti (3 lapis):
1. Bundle JS faucet memuat `VITE_RECAPTCHA_SITE_KEY_V2` dan teks error "Please complete our reCAPTCHA to make this request"; UI menolak submit bila token captcha kosong.
2. Probe API langsung (skrip `scripts/faucet-try.mjs`, tanda tangan HMAC direplikasi persis dari bundle resmi; log di `logs/faucet-probe.txt`):
   - POST {token:"", address: wallet proyek} → **HTTP 400 `{"statusCode":400,"message":"Recaptcha token is required"}`**
3. Pencarian faucet alternatif chain 133: tidak ada yang terverifikasi (QuickNode tidak mendukung HSK; panduan thirdweb berumur ±800 hari untuk era chain lama).

## Cara membuka blokir (untuk parent/user — ±1 menit)
1. Buka https://faucet.hsk.xyz di browser riil (browser pengguna bisa dipakai).
2. Isi alamat: `0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621`
3. Selesaikan reCAPTCHA, klik claim (drip peserta lain: 0,1 HSK — cukup untuk deploy + seed pool + fund vault).
4. Setelah saldo masuk, pekerjaan lanjut otomatis ke T1 (kontrak + deploy).

## Yang TIDAK terblokir
- Penulisan kontrak + unit test lokal (forge test di EVM lokal) tidak butuh dana testnet — bisa jalan paralel sambil menunggu klaim faucet.
- Yang terblokir hanya: deploy testnet, seed pool, dan semua tahap on-chain sesudahnya (T1 deploy, T2, T4).
