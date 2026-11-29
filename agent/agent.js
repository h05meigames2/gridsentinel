// GridSentinel — AGEN TRADING (T2)
// Strategi: grid adaptif-volatilitas di atas MiniAMM, eksekusi HANYA lewat
// RiskVault (penegakan risiko on-chain). Harga tengah grid = EMA harga spot;
// jarak grid melebar + ukuran mengecil saat volatilitas naik, sebaliknya
// saat pasar tenang. Semua keputusan ditulis sebagai JSONL ke logs/.
const fs = require('fs');
const {
  SESSION_PATH, loadConfig, getProvider, getWallet, getContracts,
  withTxLock, logEvent, num, parse, revertReason, sleep,
} = require('../lib/chain');

const provider = getProvider();
const wallet = getWallet(provider);
const { amm, vault, mUSD, mHSK } = getContracts(wallet);

const state = {
  cycle: 0,
  history: [],        // harga spot (angka, mUSD per mHSK)
  ema: null,
  anchor: null,       // harga tengah grid aktif
  filled: new Set(),  // level yang sudah dieksekusi pada epoch grid ini
  startPortfolio: null,
};

function stddev(xs) {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

function computeVol(cfg) {
  const w = cfg.volWindow;
  if (state.history.length < 3) return 0;
  const slice = state.history.slice(-(w + 1));
  const rets = [];
  for (let i = 1; i < slice.length; i++) rets.push(Math.log(slice[i] / slice[i - 1]));
  return stddev(rets);
}

async function tick() {
  const cfg = loadConfig().agent;
  state.cycle += 1;

  const priceRaw = await amm.spotPriceBInA();
  const price = num(priceRaw);
  state.history.push(price);
  if (state.history.length > 300) state.history.shift();

  // EMA
  const alpha = 2 / (cfg.emaPeriod + 1);
  state.ema = state.ema === null ? price : alpha * price + (1 - alpha) * state.ema;

  // Volatilitas terealisasi -> jarak grid + faktor ukuran adaptif
  const vol = computeVol(cfg);
  let spacingPct = cfg.baseGridSpacingPct * (0.7 + vol * 12);
  spacingPct = Math.min(cfg.maxSpacingPct, Math.max(cfg.minSpacingPct, spacingPct));
  const spacing = spacingPct / 100;
  const sizeFactor = Math.min(1, Math.max(0.4, 1.25 - vol * 6));

  // (Re)jangkar grid: pertama kali, atau EMA bergeser > 1/2 jarak dari jangkar,
  // atau harga keluar dari seluruh rentang grid.
  const needReset =
    state.anchor === null ||
    Math.abs(state.ema / state.anchor - 1) > spacing / 2 ||
    price > state.anchor * (1 + spacing) ** cfg.gridLevels ||
    price < state.anchor * (1 - spacing) ** cfg.gridLevels;
  if (needReset) {
    state.anchor = state.ema;
    state.filled = new Set();
  }
  const anchor = state.anchor;
  const buyLevels = [], sellLevels = [];
  for (let i = 1; i <= cfg.gridLevels; i++) {
    buyLevels.push(anchor * (1 - spacing) ** i);
    sellLevels.push(anchor * (1 + spacing) ** i);
  }

  const [usdBal, hskBal, portfolio, halted, paused, autoPaused] = await Promise.all([
    mUSD.balanceOf(await vault.getAddress()),
    mHSK.balanceOf(await vault.getAddress()),
    vault.portfolioValue(),
    vault.tradingHalted(),
    vault.paused(),
    vault.autoPaused(),
  ]);
  const portfolioN = num(portfolio);
  const usdBalN = num(usdBal);
  const hskBalN = num(hskBal);
  const hskValue = hskBalN * price;

  let action = 'hold';
  let reason = 'harga di dalam grid, tidak ada level tersentuh';
  let trade = null;

  if (halted) {
    reason = `vault berhenti (paused=${paused}, autoPaused=${autoPaused}) — agen menunggu resume`;
  } else {
    // Sisi yang relevan ditentukan posisi harga terhadap jangkar.
    const tryBuy = () => {
      for (let i = 0; i < buyLevels.length; i++) {
        if (price <= buyLevels[i] && !state.filled.has('buy' + (i + 1))) return i;
      }
      return -1;
    };
    const trySell = () => {
      for (let i = 0; i < sellLevels.length; i++) {
        if (price >= sellLevels[i] && !state.filled.has('sell' + (i + 1))) return i;
      }
      return -1;
    };
    const bi = price <= anchor ? tryBuy() : -1;
    const si = price > anchor ? trySell() : -1;

    const maxUsd = portfolioN * cfg.maxTradeFractionOfPortfolio;
    if (bi >= 0) {
      const usdAmount = Math.min(cfg.tradeSizeUsd * sizeFactor, maxUsd, usdBalN);
      if (usdAmount >= 100) {
        action = 'buy';
        reason = `harga ${price.toFixed(4)} menyentuh level beli ${bi + 1} @ ${buyLevels[bi].toFixed(4)} (jangkar ${anchor.toFixed(4)}, vol ${(vol * 100).toFixed(2)}%)`;
        trade = { side: 'buy', level: bi + 1, usdAmount };
      } else {
        reason = `level beli tersentuh tapi saldo mUSD vault tidak cukup (${usdBalN.toFixed(2)})`;
      }
    } else if (si >= 0) {
      const targetUsd = Math.min(cfg.tradeSizeUsd * sizeFactor, maxUsd, hskValue);
      if (targetUsd >= 100 && hskBalN > 0) {
        action = 'sell';
        reason = `harga ${price.toFixed(4)} menyentuh level jual ${si + 1} @ ${sellLevels[si].toFixed(4)} (jangkar ${anchor.toFixed(4)}, vol ${(vol * 100).toFixed(2)}%)`;
        // Cap 99,9% dari saldo: pembulatan jumlah tidak boleh melewati saldo
        // vault (pernah revert "balance too low" saat menjual seluruh saldo).
        trade = { side: 'sell', level: si + 1, hskAmount: Math.min(targetUsd / price, hskBalN * 0.999) };
      } else {
        reason = 'level jual tersentuh tapi vault tidak memegang mHSK yang cukup';
      }
    }
  }

  logEvent({
    actor: 'agent', type: 'cycle', cycle: state.cycle,
    price: +price.toFixed(6), ema: +state.ema.toFixed(6), vol: +vol.toFixed(5),
    spacingPct: +spacingPct.toFixed(3), sizeFactor: +sizeFactor.toFixed(3),
    anchor: +anchor.toFixed(6),
    buyLevels: buyLevels.map((x) => +x.toFixed(4)),
    sellLevels: sellLevels.map((x) => +x.toFixed(4)),
    portfolioUsd: +portfolioN.toFixed(2), vaultUsd: +usdBalN.toFixed(2), vaultHsk: +hskBalN.toFixed(2),
    halted, action, reason,
  });
  console.log(`[agent] siklus ${state.cycle} harga=${price.toFixed(4)} ema=${state.ema.toFixed(4)} vol=${(vol * 100).toFixed(2)}% jarak=${spacingPct.toFixed(2)}% aksi=${action} — ${reason}`);

  if (trade) {
    try {
      const rc = await withTxLock(provider, wallet, async (nonce) => {
        const tx = trade.side === 'buy'
          ? await vault.buyHSK(parse(trade.usdAmount.toFixed(2)), { nonce })
          : await vault.sellHSK(parse(trade.hskAmount.toFixed(6)), { nonce });
        return tx.wait();
      });
      state.filled.add((trade.side === 'buy' ? 'buy' : 'sell') + trade.level);
      logEvent({
        actor: 'agent', type: 'trade', cycle: state.cycle, side: trade.side, level: trade.level,
        usdAmount: trade.usdAmount ? +trade.usdAmount.toFixed(2) : undefined,
        hskAmount: trade.hskAmount ? +trade.hskAmount.toFixed(4) : undefined,
        price: +price.toFixed(6), txHash: rc.hash, status: 'filled',
      });
      console.log(`[agent] TRADE ${trade.side} level ${trade.level} terisi — tx ${rc.hash}`);
    } catch (e) {
      logEvent({ actor: 'agent', type: 'error', cycle: state.cycle, side: trade.side, error: revertReason(e) });
      console.log(`[agent] TRADE GAGAL: ${revertReason(e)}`);
    }
  }
}

async function main() {
  const portfolio = num(await vault.portfolioValue());
  const price = num(await amm.spotPriceBInA());
  state.startPortfolio = portfolio;
  fs.writeFileSync(SESSION_PATH, JSON.stringify({
    startTs: new Date().toISOString(), startPortfolioUsd: portfolio, startPrice: price,
    vault: await vault.getAddress(),
  }, null, 2));
  logEvent({ actor: 'agent', type: 'info', msg: 'agen GridSentinel mulai', startPortfolioUsd: portfolio, startPrice: price });
  console.log(`[agent] mulai — portofolio awal ${portfolio.toFixed(2)} mUSD, harga ${price}`);

  for (;;) {
    try { await tick(); } catch (e) {
      logEvent({ actor: 'agent', type: 'error', error: revertReason(e) });
      console.log(`[agent] error siklus: ${revertReason(e)}`);
    }
    await sleep(loadConfig().agent.intervalMs);
  }
}

main().catch((e) => { console.error('[agent] fatal:', e); process.exit(1); });
