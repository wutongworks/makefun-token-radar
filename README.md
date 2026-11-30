# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wutongworks/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wutongworks/makefun-token-radar/reward.svg)](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token DeFi valuation radar and offline quant dashboard built for [make.fun token-radar-01](https://make.fun/c/token-radar-01).

- **Live Peer-Multiple Valuation (`lib/model.ts`, `peer-median-v2`)**: Computes category `mcap_usd / tvl_usd` medians on the fly from the snapshot's live-token non-CEX protocols (winsorized to `[0.02x, 2.5x]` with Bayesian `k=5` shrinkage toward the market median), then adjusts for 7-day TVL momentum, multi-chain breadth, and listing maturity, assigning a 4-factor confidence tier (`High` / `Medium` / `Low`) to every row.
- **Offline Quant Dashboard (`dashboard/`)**: Zero-network static terminal UI with category peer-multiple filter chips, multi-column sorting, search/confidence/scope/category filters, a live peers comparison view, methodology breakdown, and a per-protocol detail drawer with valuation waterfall verification.
- **Category Farm Playbooks**: Generates 5–6 concrete, category-tailored farming steps per protocol with chain-calibrated gas/capital costs, hold windows, and momentum risk rules.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
