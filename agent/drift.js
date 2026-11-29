// GridSentinel — MARKET DRIFT (pendamping demo, TERVERIFIKASI terpisah)
// Harga pool MiniAMM hanya bergerak bila ada swap. Skrip ini mensimulasikan
// aktivitas pasar eksternal: swap acak-walk kecil LANGSUNG ke MiniAMM
// (BUKAN lewat RiskVault) dari wallet proyek, dengan bias mean-reversion ke
// targetPrice agar harga tidak lari merusak pool. Semua aksinya ditandai
// actor:"drift" di log — terpisah jelas dari trade agen (actor:"agent").
// Token: mock testnet yang di-mint skrip ini sendiri untuk wallet proyek.
const {
  loadConfig, getProvider, getWallet, getContracts,
  withTxLock, logEvent, num, parse, revertReason, sleep,
} = require('../lib/chain');

const provider = getProvider();
const wallet = getWallet(provider);
const { amm, mUSD, mHSK } = getContracts(wallet);

async function ensureFundsAndApprovals() {
  const ammAddr = await amm.getAddress();
  for (const [name, token] of [['mUSD', mUSD], ['mHSK', mHSK]]) {
    const bal = num(await token.balanceOf(wallet.address));
    if (bal < 50000) {
      const rc = await withTxLock(provider, wallet, async (nonce) => {
        const tx = await token.mint(wallet.address, parse(300000), { nonce });
        return tx.wait();
      });
      logEvent({ actor: 'drift', type: 'info', msg: `mint ${name} 300000 untuk dana drift`, txHash: rc.hash });
      console.log(`[drift] mint ${name} 300.000 — tx ${rc.hash}`);
    }
    const allowance = await token.allowance(wallet.address, ammAddr);
    if (num(allowance) < 100000) {
      const rc = await withTxLock(provider, wallet, async (nonce) => {
        const tx = await token.approve(ammAddr, parse(10000000), { nonce });
        return tx.wait();
      });
      logEvent({ actor: 'drift', type: 'info', msg: `approve ${name} ke MiniAMM`, txHash: rc.hash });
      console.log(`[drift] approve ${name} — tx ${rc.hash}`);
    }
  }
}

// Mode tren: arah dipertahankan 2–4 langkah berturut-turut agar harga
// benar-benar menembus level-level grid agen (satu langkah acak yang
// langsung berbalik hanya berosilasi di sekitar jangkar).
const trend = { dir: null, left: 0 };

async function driftStep() {
  const cfg = loadConfig().drift;
  const priceBefore = num(await amm.spotPriceBInA());

  // Arah: ikuti tren berjalan; di luar pita, paksa kembali ke target.
  let pushUp; // true = swap mUSD->mHSK (harga naik), false = mHSK->mUSD (harga turun)
  if (priceBefore > cfg.targetPrice * cfg.bandHigh) { pushUp = false; trend.dir = false; trend.left = 2; }
  else if (priceBefore < cfg.targetPrice * cfg.bandLow) { pushUp = true; trend.dir = true; trend.left = 2; }
  else if (trend.left > 0 && trend.dir !== null) { pushUp = trend.dir; trend.left -= 1; }
  else {
    pushUp = Math.random() < 0.5;
    trend.dir = pushUp;
    trend.left = 1 + Math.floor(Math.random() * 3); // total run 2–4 langkah
  }

  const amount = cfg.minSwapTokens + Math.random() * (cfg.maxSwapTokens - cfg.minSwapTokens);
  const rc = await withTxLock(provider, wallet, async (nonce) => {
    const tx = pushUp
      ? await amm.swapAForB(parse(amount.toFixed(2)), { nonce })
      : await amm.swapBForA(parse(amount.toFixed(2)), { nonce });
    return tx.wait();
  });
  const priceAfter = num(await amm.spotPriceBInA());
  logEvent({
    actor: 'drift', type: 'drift',
    direction: pushUp ? 'mUSD->mHSK (harga naik)' : 'mHSK->mUSD (harga turun)',
    amountIn: +amount.toFixed(2), inputToken: pushUp ? 'mUSD' : 'mHSK',
    priceBefore: +priceBefore.toFixed(6), priceAfter: +priceAfter.toFixed(6),
    movePct: +(((priceAfter / priceBefore) - 1) * 100).toFixed(2),
    txHash: rc.hash,
  });
  console.log(`[drift] ${pushUp ? 'NAIK' : 'TURUN'} ${amount.toFixed(0)} ${pushUp ? 'mUSD' : 'mHSK'}: ${priceBefore.toFixed(4)} -> ${priceAfter.toFixed(4)} — tx ${rc.hash}`);
}

async function main() {
  await ensureFundsAndApprovals();
  logEvent({ actor: 'drift', type: 'info', msg: 'market drift mulai (simulasi pasar eksternal untuk demo)' });
  console.log('[drift] mulai');
  for (;;) {
    try { await driftStep(); } catch (e) {
      logEvent({ actor: 'drift', type: 'error', error: revertReason(e) });
      console.log(`[drift] error: ${revertReason(e)}`);
    }
    const base = loadConfig().drift.intervalMs;
    await sleep(base * (0.75 + Math.random() * 0.5));
  }
}

main().catch((e) => { console.error('[drift] fatal:', e); process.exit(1); });
