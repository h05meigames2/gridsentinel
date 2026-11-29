# GridSentinel

**An autonomous grid-trading agent whose risk limits are enforced on-chain by a smart contract — not by promises in the agent's code.**

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 1: AI Agent Trading**, live on **HSK Chain testnet (chain ID 133)**.

---

## The problem

AI trading agents are usually trusted because their *code* says they will behave: position limits, stop-losses and kill-switches live in the same software that places the trades. If the agent is buggy, compromised, or simply misconfigured, nothing stands between it and the user's funds. "The bot promised not to" is not a risk control.

## The solution

GridSentinel splits the system into two layers with different trust assumptions:

- **The agent** (off-chain, Node.js) is smart but *untrusted*. It runs a volatility-adaptive grid strategy and decides what it *wants* to trade.
- **The RiskVault** (on-chain, Solidity) is dumb but *incorruptible*. It holds all the funds, and the agent can only trade through it. Every order is checked against hard limits **inside the transaction**: max trade size (25% of portfolio), a daily loss limit (10%) that auto-pauses the vault and locks it until the owner resumes, and a manual owner pause/resume. A trade that breaks a rule doesn't get "logged and flagged" — it **reverts**.

The agent literally cannot overspend, because it never holds the money.

## Architecture

```
                ┌────────────────────────────────────────────┐
                │              RiskVault (on-chain)           │
                │  holds mUSD + mHSK · enforces per-trade cap │
                │  daily loss limit → auto-pause · owner      │
                │  pause/resume · onlyAgent gate              │
                └───────▲───────────────────────┬────────────┘
              buyHSK /  │                       │ portfolioValue(),
              sellHSK   │                       │ balances, halt state
                ┌───────┴───────────┐   swaps   ┌▼───────────────┐
                │  Trading Agent    ├──────────►│  MiniAMM       │
                │  EMA anchor ·     │  (vault)  │  x·y=k pool    │
                │  realized vol →   │           │  mUSD / mHSK   │
                │  adaptive grid    │           │  0.3% fee      │
                └───────▲───────────┘           └▲───────────────┘
                        │ state / commands       │ market swaps
                ┌───────┴───────────┐   ┌────────┴──────────────┐
                │  Dashboard + chat │   │  Market drift (demo   │
                │  command panel    │   │  simulator, separate  │
                │  (ui/server.js)   │   │  actor, direct to AMM)│
                └───────────────────┘   └───────────────────────┘
```

**Components**

| Part | File | What it does |
|---|---|---|
| `MockToken` | `contracts/src/MockToken.sol` | Minimal ERC-20 (mUSD, mHSK), per-call mint cap |
| `MiniAMM` | `contracts/src/MiniAMM.sol` | Constant-product AMM (Uniswap-V2 style, 0.3% fee), liquidity + both swap directions, invariant-checked |
| `RiskVault` | `contracts/src/RiskVault.sol` | Custodies agent funds; enforces trade-size cap, daily-loss auto-pause, owner pause/resume, agent-only access |
| Agent | `agent/agent.js` | Every 20 s: reads spot price → EMA anchor + realized volatility → adapts grid spacing (1.2–6%) and trade size → executes through the vault only; every decision logged as JSONL with its reason |
| Drift | `agent/drift.js` | Demo market simulator: trend-mode swaps directly on the AMM so the pool price actually moves (clearly tagged `actor:"drift"` in logs, never touches the vault) |
| UI | `ui/server.js` | Live dashboard + conversational command panel (`status`, `posisi`, `pnl`, `risiko <pct>`, `grid <pct>`, `pause`, `resume`, `beli <mUSD>`, `jual <mHSK>`) — commands execute real on-chain actions |

All components share one project wallet, so every transaction is serialized through a file lock (`lib/chain.js → withTxLock`) with a fresh pending nonce — zero nonce collisions across all recorded sessions.

## Deployed contracts — HSK Chain testnet (133)

RPC: `https://testnet.hsk.xyz` · Explorer: https://testnet-explorer.hskchain.net

| Contract | Address |
|---|---|
| MockToken **mUSD** | `0x96605940a78251D3D2b8a309c7Fae5cD406622a0` |
| MockToken **mHSK** | `0x6b65314A66Ad44bb32Ab39f7EAAe16D2f5daC1Eb` |
| **MiniAMM** (pool) | `0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de` |
| **RiskVault** | `0xE53D43F063D3F7321D9690752499204037765bE5` |
| Owner / agent wallet | `0xF3f3F56756F36Ba8f57beD1A58Ca44e516cB3621` |

Seeded with 100,000 mUSD + 100,000 mHSK of pool liquidity and 50,000 mUSD of vault capital. Full deployment receipts: `docs/DEPLOY.md` and `contracts/broadcast/Deploy.s.sol/133/run-latest.json`.

**Verify it yourself** (read-only, no wallet needed):

```bash
npm install
node scripts/probe-state.js   # vault balances, portfolio value, spot price, halt status
```

Or with Foundry's `cast`:

```bash
cast call 0xE53D43F063D3F7321D9690752499204037765bE5 "portfolioValue()(uint256)" --rpc-url https://testnet.hsk.xyz
cast call 0x4421e0F2e8af482F519C5e507897bE3ab6Ba13de "spotPriceBInA()(uint256)" --rpc-url https://testnet.hsk.xyz
```

## End-to-end test results (live on testnet)

**Session 1 — full system test** (drift + agent + UI together, ~9 minutes, 30 Nov 2026; details in `docs/STATUS-T2T3T4.md`):

- **16** agent decision cycles, **5** filled trades (2 buys, 3 sells)
- **Deliberate vault rejection:** a `beli 30000` command from the UI panel (60% of portfolio vs. the 25% on-chain cap) was rejected by the vault itself: `RiskVault: trade size exceeds limit`
- **Pause/resume from the chat panel**, proven on-chain (`paused=true → halted=true`, then resumed and trading continued)
- Session PnL: 50,000 → **50,677.23 mUSD (+1.35%)**
- Contract unit tests: **8/8 passing** (`forge test`) — including oversized-trade rejection, non-agent rejection, owner pause, and auto-pause on a simulated −89% price crash

**Session 2 — sell-cap regression test** (30 Nov 2026; details in `docs/STATUS-PACKAGING.md`):

An early run exposed a rounding bug: when the agent sold ~its entire mHSK position, float rounding pushed the amount a hair above the vault balance and the trade reverted (`MockToken: balance too low`). The fix caps every sell at **99.9% of the vault's actual balance**. Retested live:

- Price pushed +2.42% through sell level 1 (tx `0xfa7e84f1…8718157`) with the vault holding 3,352.196 mHSK
- Agent sold **3,348.8438 mHSK = exactly 99.90% of the balance** — tx [`0xb8ab6f19…f59c31`](https://testnet-explorer.hskchain.net/tx/0xb8ab6f1994143c8e2931b1c28fb4802a68bf50390082eb330861841b8ef59c31), receipt status 1
- Whole session: **13 cycles, 7 trades, 13 drift steps, 0 errors**

## Run it locally

**Prerequisites:** Node.js 18+, Foundry (for contracts), a testnet wallet.

1. **Get test HSK** from the faucet: https://faucet.hsk.xyz (≈0.1 HSK is plenty — full deployment + long sessions cost ~0.006 HSK total).
2. **Create your wallet file** (never commit it — it is gitignored):
   ```bash
   cp .wallet.example.json .wallet.json   # then replace with YOUR testnet key + address
   ```
3. **Deploy the contracts** (or skip and point `lib/chain.js` at the live addresses above):
   ```bash
   cd contracts && forge test              # 8/8 unit tests
   cd .. && ./scripts/deploy-testnet.sh    # deploys + seeds pool & vault, writes docs/DEPLOY.md
   ```
4. **Install and run:**
   ```bash
   npm install
   node ui/server.js        # dashboard + command panel → http://127.0.0.1:8791
   node agent/drift.js      # (demo) external market simulation
   node agent/agent.js      # the trading agent
   ```
5. **Drive it from the panel:** try `status`, then `beli 30000` and watch the vault reject it, `pause`, `resume`, `risiko 10` to tighten the on-chain trade cap to 10%.

Runtime parameters (intervals, grid spacing, trade size, drift band) live in `config.json`.

## Repository structure

```
contracts/   Solidity: MockToken, MiniAMM, RiskVault, Foundry tests, deploy script + receipts
agent/       agent.js (volatility-adaptive grid trader), drift.js (market simulator)
ui/          server.js — dashboard + conversational command panel (zero-dependency Node http)
lib/         chain.js (provider/wallet/contracts, tx lock, logging) + contract ABIs
scripts/     deploy-testnet.sh, probe-state.js (read-only state check), push-price.js (demo helper)
docs/        DEPLOY.md + phase status reports with tx-hash evidence
```

## Security notes

- Testnet only. mUSD/mHSK are mock tokens with no value; the wallet in `.wallet.example.json` is a public address — **no private key exists anywhere in this repository** (audited before publishing: exact-key scan + staged-file review; `.wallet.json` and `.env` are gitignored).
- The one key that matters for the demo system never leaves the operator's machine; the vault's `onlyAgent` gate and owner-only `setLimits`/`pause`/`resume` are enforced on-chain regardless.

## License

MIT — see `LICENSE`.
