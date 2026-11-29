// GridSentinel — pustaka bersama: akses chain, kontrak, kunci transaksi.
// Dipakai agent, drift, dan UI. Ketiganya memakai wallet proyek yang sama,
// jadi semua pengiriman tx WAJIB lewat withTxLock() agar nonce tidak tabrakan.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const LOG_PATH = path.join(ROOT, 'logs', 'agent-log.jsonl');
const SESSION_PATH = path.join(ROOT, 'logs', 'session.json');
const LOCK_PATH = path.join(ROOT, 'logs', '.tx.lock');

const ADDRESSES = {
  mUSD: '0x96605940a78251D3D2b8a309c7Fae5cD406622a0',
  mHSK: '0x6b65314A66Ad44bb32Ab39f7EAAe16D2f5daC1Eb',
  amm: '0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de',
  vault: '0xE53D43F063D3F7321D9690752499204037765bE5',
};

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');
}

function getProvider() {
  const cfg = loadConfig();
  return new ethers.JsonRpcProvider(cfg.rpcUrl, cfg.chainId);
}

function getWallet(provider) {
  const w = JSON.parse(fs.readFileSync(path.join(ROOT, '.wallet.json'), 'utf8'));
  return new ethers.Wallet(w.private_key, provider);
}

function abiOf(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'abis', name + '.json'), 'utf8'));
}

function getContracts(runner) {
  return {
    mUSD: new ethers.Contract(ADDRESSES.mUSD, abiOf('MockToken'), runner),
    mHSK: new ethers.Contract(ADDRESSES.mHSK, abiOf('MockToken'), runner),
    amm: new ethers.Contract(ADDRESSES.amm, abiOf('MiniAMM'), runner),
    vault: new ethers.Contract(ADDRESSES.vault, abiOf('RiskVault'), runner),
  };
}

// ---------------------------------------------------------- tx lock (file)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function acquireTxLock(timeoutMs = 60000) {
  const start = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(LOCK_PATH, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      return () => {
        try { fs.unlinkSync(LOCK_PATH); } catch (_) {}
      };
    } catch (e) {
      // Lock basi (>60 dtk, proses pemilik kemungkinan mati) -> rebut.
      try {
        const st = fs.statSync(LOCK_PATH);
        if (Date.now() - st.mtimeMs > 60000) { fs.unlinkSync(LOCK_PATH); continue; }
      } catch (_) { continue; }
      if (Date.now() - start > timeoutMs) throw new Error('tx lock timeout');
      await sleep(300);
    }
  }
}

/// Jalankan fn() sambil memegang lock; fn menerima nonce segar (pending).
async function withTxLock(provider, wallet, fn) {
  const release = await acquireTxLock();
  try {
    const nonce = await provider.getTransactionCount(wallet.address, 'pending');
    return await fn(nonce);
  } finally {
    release();
  }
}

// --------------------------------------------------------------- logging
function logEvent(obj) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...obj });
  try { fs.appendFileSync(LOG_PATH, line + '\n'); } catch (_) {}
  return line;
}

function readLogTail(n = 200) {
  try {
    const lines = fs.readFileSync(LOG_PATH, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-n).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  } catch (_) { return []; }
}

// --------------------------------------------------------------- helpers
const fmt = (bn, digits = 2) => {
  const n = Number(ethers.formatUnits(bn, 18));
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
const num = (bn) => Number(ethers.formatUnits(bn, 18));
const parse = (x) => ethers.parseUnits(String(x), 18);

function revertReason(e) {
  if (!e) return 'unknown error';
  return e.reason || e.shortMessage || (e.info && e.info.error && e.info.error.message) || e.message || String(e);
}

module.exports = {
  ROOT, CONFIG_PATH, LOG_PATH, SESSION_PATH, ADDRESSES,
  loadConfig, saveConfig, getProvider, getWallet, getContracts,
  withTxLock, logEvent, readLogTail, fmt, num, parse, revertReason, sleep,
};
