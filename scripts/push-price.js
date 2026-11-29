// GridSentinel — dorongan harga pasar satu kali (simulasi pasar eksternal).
// Melakukan SATU swap langsung ke MiniAMM (BUKAN lewat RiskVault), sama seperti
// langkah drift, untuk menggerakkan harga spot sebesar kira-kira +pct yang
// diminta. Dipakai pada uji ulang sell-cap: menaikkan harga melewati level
// jual grid agen saat saldo mHSK vault kecil, agar agen menjual ~seluruh
// saldo dan jalur cap 99,9% benar-benar teruji.
// Pakai: node scripts/push-price.js <amountMusd>
const {
  getProvider, getWallet, getContracts, withTxLock, logEvent, num, parse, revertReason,
} = require('../lib/chain');

async function main() {
  const amount = Number(process.argv[2]);
  if (!amount || amount <= 0) throw new Error('argumen: <amountMusd>');

  const provider = getProvider();
  const wallet = getWallet(provider);
  const { amm, mUSD } = getContracts(wallet);
  const ammAddr = await amm.getAddress();

  const bal = num(await mUSD.balanceOf(wallet.address));
  const allowance = num(await mUSD.allowance(wallet.address, ammAddr));
  console.log(`[push] saldo mUSD wallet ${bal.toFixed(2)}, allowance ke AMM ${allowance.toFixed(2)}`);
  if (bal < amount) throw new Error('saldo mUSD wallet tidak cukup untuk push');
  if (allowance < amount) {
    const rc = await withTxLock(provider, wallet, async (nonce) => {
      const tx = await mUSD.approve(ammAddr, parse(10000000), { nonce });
      return tx.wait();
    });
    console.log(`[push] approve mUSD — tx ${rc.hash}`);
  }

  const priceBefore = num(await amm.spotPriceBInA());
  const rc = await withTxLock(provider, wallet, async (nonce) => {
    const tx = await amm.swapAForB(parse(amount.toFixed(2)), { nonce });
    return tx.wait();
  });
  const priceAfter = num(await amm.spotPriceBInA());
  logEvent({
    actor: 'drift', type: 'drift', manual: 'push-price',
    direction: 'mUSD->mHSK (harga naik)', amountIn: amount, inputToken: 'mUSD',
    priceBefore: +priceBefore.toFixed(6), priceAfter: +priceAfter.toFixed(6),
    movePct: +(((priceAfter / priceBefore) - 1) * 100).toFixed(2), txHash: rc.hash,
  });
  console.log(`[push] swap ${amount} mUSD: ${priceBefore.toFixed(4)} -> ${priceAfter.toFixed(4)} (${(((priceAfter / priceBefore) - 1) * 100).toFixed(2)}%) — tx ${rc.hash} status ${rc.status}`);
}

main().catch((e) => { console.error('[push] gagal:', revertReason(e)); process.exit(1); });
