# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wutongworks/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wutongworks/makefun-token-radar/reward.svg)](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token DeFi valuation radar and offline quant dashboard built for [make.fun token-radar-01](https://make.fun/c/token-radar-01).

- **Live Peer-Multiple Valuation (`lib/model.ts`, `peer-median-v3`)**: Computes category `mcap_usd / tvl_usd` medians on the fly from the snapshot's live-token non-CEX protocols (winsorized to `[0.02x, 2.5x]` with Bayesian `k=10` shrinkage toward the market median), then adjusts for 7-day TVL momentum, multi-chain breadth, and listing maturity, assigning a 4-factor confidence tier (`High` / `Medium` / `Low`) to every row.
- **Offline Quant Dashboard (`dashboard/`)**: Zero-network static terminal UI with category peer-multiple filter chips, multi-column sorting, search/confidence/scope/category filters, a live peers comparison view, methodology breakdown, and a per-protocol detail drawer with valuation waterfall verification.
- **Category Farm Playbooks**: Generates 5–6 concrete, category-tailored farming steps per protocol with chain-calibrated gas/capital costs, hold windows, and momentum risk rules.

## Model

`peer-median-v3` derives valuation multiples directly from the snapshot's 119 non-CEX live-token protocols (`mcap_usd > 0`, `tvl_usd > 0`), winsorizing each peer's `mcap_usd / tvl_usd` ratio to `[0.02x, 2.50x]` before computing category medians and the market-wide median. To keep thin peer groups from skewing rankings, each category multiple applies empirical-Bayes shrinkage with `k = 10`: `effective_multiple = (n / (n + 10)) * raw_median + (10 / (n + 10)) * global_median`, falling back to `global_median` when `n = 0`. Implied FDV then scales `tvl_usd * effective_multiple` by three bounded fundamental adjustments: 7-day TVL momentum (`1 + clamp(change_7d, -50, 100) / 100 * 0.35`), multi-chain breadth (`1 + min(log2(chains), 4) * 0.08`), and listing maturity (`0.72 + min(age_days, 730) / 730 * 0.38`, `180d` when unlisted). Every row carries a 0–100 confidence score across peer depth (35), TVL scale (25), listing history (25), and signal completeness (15), with single-peer categories (`n < 2`) capped at `74` (`Medium`) so only multi-peer protocols reach `High` (`>= 75`).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/c/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
