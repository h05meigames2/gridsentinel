# GridSentinel - DEPLOY (HSK Chain Testnet)

- Chain ID: 133
- Deployer / owner / agen: 0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621
- RPC: https://testnet.hsk.xyz
- Explorer: https://testnet-explorer.hskchain.net

## Alamat kontrak

- MockToken mUSD: 0x96605940a78251D3D2b8a309c7Fae5cD406622a0
- MockToken mHSK: 0x6b65314A66Ad44bb32Ab39f7EAAe16D2f5daC1Eb
- MiniAMM (pool mUSD/mHSK): 0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de
- RiskVault: 0xE53D43F063D3F7321D9690752499204037765bE5

## Seed awal

- Likuiditas pool: 100.000 mUSD + 100.000 mHSK (harga awal 1 mHSK = 1 mUSD)
- Modal vault: 50.000 mUSD
- Batas vault default: max trade 25% portofolio per transaksi, batas rugi harian 10%
- Hash tx deploy: lihat `contracts/broadcast/Deploy.s.sol/133/run-latest.json`

## Tx hash deploy (CREATE)

- MockToken mUSD: `0x70845e241d2728bff97b42699b3a89de130b471a8587408c03e9fd1b87cffeec`
- MockToken mHSK: `0x7468c69fa31b10633fff64ebc67bd8a9f1c6a6fe72c3de63dad4acc9f2f42062`
- MiniAMM: `0xb1ded3f3809c8c5c24ae5d89e410459631a2361168531542b97cb0cdab81e277`
- RiskVault: `0x26bb331b14534f5892688f6696aec14b1b8ab701f3cfa788b351ea013783ce49`

## Verifikasi on-chain (setelah deploy)

- Reserve pool: 100.000 mUSD / 100.000 mHSK ✓
- Saldo vault: 50.000 mUSD, portfolioValue = 50.000 mUSD ✓
- Agen tertunjuk: 0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621 (= wallet proyek) ✓
- Biaya deploy total ±0,0042 HSK; saldo wallet akhir 0,0958 HSK (cadangan gas tahap agen aman)
