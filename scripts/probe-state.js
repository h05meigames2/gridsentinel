// GridSentinel — probe state on-chain (READ-ONLY, tanpa transaksi).
// Menampilkan saldo wallet, saldo vault, nilai portofolio, harga spot,
// dan status halt vault. Aman dijalankan kapan saja.
const { getProvider, getWallet, getContracts, num } = require('../lib/chain');

async function main() {
  const provider = getProvider();
  const wallet = getWallet(provider);
  const { amm, vault, mUSD, mHSK } = getContracts(wallet);
  const vaultAddr = await vault.getAddress();

  const [gas, vUsd, vHsk, portfolio, price, halted, paused, autoPaused, rA, rB] = await Promise.all([
    provider.getBalance(wallet.address),
    mUSD.balanceOf(vaultAddr),
    mHSK.balanceOf(vaultAddr),
    vault.portfolioValue(),
    amm.spotPriceBInA(),
    vault.tradingHalted(),
    vault.paused(),
    vault.autoPaused(),
    amm.reserveA(),
    amm.reserveB(),
  ]);

  console.log(JSON.stringify({
    wallet: wallet.address,
    gasHSK: Number(gas) / 1e18,
    vaultUsd: num(vUsd),
    vaultHsk: num(vHsk),
    portfolioUsd: num(portfolio),
    spotPrice: num(price),
    reserveUsd: num(rA),
    reserveHsk: num(rB),
    halted, paused, autoPaused,
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
