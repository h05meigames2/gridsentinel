# GridSentinel — Status T1 (Kontrak + Deploy Testnet) — 30 Nov 2026

## Kontrak (di `contracts/src/`, Foundry, solc 0.8.24, tanpa dependensi eksternal)

- **MockToken.sol** — ERC20 minimal (name/symbol/18 desimal). Mint publik dibatasi `MAX_MINT_PER_CALL = 1.000.000` token per panggilan. Dua instance ter-deploy: mUSD + mHSK.
- **MiniAMM.sol** — AMM constant-product (x·y=k), fee 0,3% (997/1000 ala Uniswap V2). `addLiquidity`/`removeLiquidity` (share LP proporsional), `swapAForB`/`swapBForA`, `getAmountOut`, `spotPriceBInA` (harga mHSK dalam mUSD, skala 1e18), proteksi reentrancy + cek invariant k.
- **RiskVault.sol** — memegang dana agen (mUSD + mHSK); agen hanya bisa swap lewat vault ke MiniAMM. Penegakan on-chain:
  - (a) ukuran trade maks per transaksi: default 25% nilai portofolio (`maxTradeBps`, diatur owner via `setLimits`);
  - (b) batas rugi harian: default 10% (`maxDailyLossBps`). Snapshot nilai awal hari (lazy, flag `daySet`); `enforceRisk()` mengunci `autoPaused` secara persisten; pemeriksaan di dalam trade menolak langsung saat terlanggar; `_postTrade` mengunci auto-pause bila trade menjatuhkan nilai melewati batas; semua trade ditolak sampai owner `resume()` (resume mengambil ulang snapshot dari nilai saat itu);
  - (c) `pause()`/`resume()` manual owner;
  - (d) `onlyAgent` — hanya alamat agen tertunjuk yang bisa `buyHSK`/`sellHSK`.
  - Nilai portofolio = saldo mUSD + saldo mHSK × harga spot AMM.

## Hasil forge test — HIJAU 8/8

```
Ran 8 tests for test/GridSentinel.t.sol:GridSentinelTest
[PASS] testSwapBothDirections        — swap AMM dua arah jalan
[PASS] testMintCapEnforced           — mint di atas cap ditolak
[PASS] testVaultRoundtripWithinLimits— beli+jual via vault dalam batas jalan
[PASS] testVaultRejectsOversizedTrade— trade 3.000 > batas 2.500 DITOLAK; 2.500 diterima
[PASS] testNonAgentRejected          — alamat selain agen DITOLAK (buy & sell)
[PASS] testOwnerPauseBlocksAgent     — pause manual memblokir, resume membuka
[PASS] testAutoPauseOnDailyLoss      — harga dihancurkan whale (-89%): lossBreached true,
                                       trade DITOLAK, enforceRisk mengunci autoPaused,
                                       sell tetap ditolak, owner resume -> trade jalan lagi
[PASS] testDailySnapshotResetsNextDay— snapshot hari berganti setelah warp 1 hari
Suite result: ok. 8 passed; 0 failed; 0 skipped
```

Bug yang ditemukan + diperbaiki selama fase ini: snapshot hari tidak pernah diambil bila `dayIndex` awal (0) sama dengan hari berjalan (kasus nyata: timestamp kecil) — diperbaiki dengan flag eksplisit `daySet` di RiskVault.

## Skrip deploy — SIAP dan SUDAH DIJALANKAN ke testnet

- `contracts/script/Deploy.s.sol` + runner `scripts/deploy-testnet.sh`.
- Private key dibaca dari `../.wallet.json` (field `private_key`) via cheatcode readFile/parseJson — tidak pernah dicetak. Catatan teknis: `parseJson` Foundry mengonversi string hex `0x…` menjadi bytes32, jadi decode harus sebagai bytes32 (decode string = revert; dibuktikan di proyek scratch /tmp dengan kunci dummy publik anvil).
- Isi deploy: 2 token + AMM + vault, seed pool 100.000 mUSD + 100.000 mHSK, modal vault 50.000 mUSD, agen = wallet proyek (owner bisa ganti via `setAgent`). Hasil ditulis ke `DEPLOY.md`.

## Hasil deploy testnet (chain ID 133) — bukti

| Kontrak | Alamat | Tx CREATE |
|---|---|---|
| MockToken mUSD | 0x96605940a78251D3D2b8a309c7Fae5cD406622a0 | 0x70845e241d2728bff97b42699b3a89de130b471a8587408c03e9fd1b87cffeec |
| MockToken mHSK | 0x6b65314A66Ad44bb32Ab39f7EAAe16D2f5daC1Eb | 0x7468c69fa31b10633fff64ebc67bd8a9f1c6a6fe72c3de63dad4acc9f2f42062 |
| MiniAMM | 0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de | 0xb1ded3f3809c8c5c24ae5d89e410459631a2361168531542b97cb0cdab81e277 |
| RiskVault | 0xE53D43F063D3F7321D9690752499204037765bE5 | 0x26bb331b14534f5892688f6696aec14b1b8ab701f3cfa788b351ea013783ce49 |

Verifikasi on-chain pasca-deploy (cast call): reserve pool 100.000/100.000 ✓; saldo vault 50.000 mUSD, `portfolioValue()` = 50.000 mUSD ✓; `agent()` = 0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621 ✓.

## Saldo wallet proyek

- Awal fase: 0,1 HSK (saldo riil terverifikasi via RPC — bukan 1 HSK).
- Biaya deploy total: ±0,0042 HSK (13 transaksi; estimasi awal 0,011 tidak terpakai penuh).
- **Saldo akhir: 0,095805530560671258 HSK** — cadangan gas untuk tahap agen (T2) aman.

## Berikutnya (di luar fase ini)

- T2: agen trading (Node.js) memanggil `buyHSK`/`sellHSK` di RiskVault 0xE53D43F063D3F7321D9690752499204037765bE5 dengan wallet proyek yang sama.
