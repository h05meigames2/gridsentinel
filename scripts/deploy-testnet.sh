#!/usr/bin/env bash
# Deploy GridSentinel ke HSK Chain testnet (chain ID 133).
# Private key dibaca skrip Foundry dari ../.wallet.json — tidak pernah dicetak.
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
cd "$(dirname "$0")/../contracts"
forge script script/Deploy.s.sol:Deploy \
  --rpc-url https://testnet.hsk.xyz \
  --broadcast -vvv
