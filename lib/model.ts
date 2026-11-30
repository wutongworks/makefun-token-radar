// Token Radar valuation model (peer-median-v3): live category peer-multiple calibration
// with momentum, multi-chain breadth, maturity adjustments, confidence tiers, and category playbooks.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  ratio_floor: number;
  ratio_cap: number;
  shrinkage_k: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  chain_log_weight: number;
  chain_log_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  ratio_floor: 0.02,
  ratio_cap: 2.5,
  shrinkage_k: 10,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  chain_log_weight: 0.08,
  chain_log_cap: 4,
  maturity_floor: 0.72,
  maturity_range: 0.38,
  maturity_days: 730,
  unknown_age_days: 180,
};

export const MODEL_VERSION = 'peer-median-v3';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 36;

export type ConfidenceTier = 'High' | 'Medium' | 'Low';
export type PeerSource = 'category-peer' | 'global-fallback';

export interface CategoryMultiple {
  category: string;
  sample_count: number;
  raw_median: number;
  effective_multiple: number;
  p25: number;
  p75: number;
  source: PeerSource;
}

export interface ConfidenceBreakdown {
  peer_depth: number;
  tvl_scale: number;
  listing_history: number;
  signal_completeness: number;
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  is_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  confidence: ConfidenceTier;
  confidence_score: number;
  confidence_breakdown: ConfidenceBreakdown;
  model: {
    peer_multiple: number;
    peer_raw_median: number;
    peer_sample_count: number;
    peer_source: PeerSource;
    growth_pct: number;
    momentum_multiplier: number;
    chain_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  is_watchlist: boolean;
  implied_value_usd: number;
  confidence: ConfidenceTier;
  confidence_score: number;
  confidence_breakdown: ConfidenceBreakdown;
  peer_multiple: number;
  peer_raw_median: number;
  peer_sample_count: number;
  peer_source: PeerSource;
  momentum_multiplier: number;
  chain_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_to_tvl: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  live_comp_count: number;
  global_median_multiple: number;
  global_p25_multiple: number;
  global_p75_multiple: number;
  confidence_counts: { High: number; Medium: number; Low: number };
  category_multiples: CategoryMultiple[];
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! * (1 - (pos - lo)) + sorted[hi]! * (pos - lo);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

export interface PeerCalibration {
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  compCount: number;
  byCategory: Map<string, CategoryMultiple>;
  list: CategoryMultiple[];
}

/**
 * Derive mcap/TVL multiples directly from the snapshot's live-token protocols, grouped by category
 * and shrunk toward the market-wide median for small peer groups.
 */
export function computeCategoryMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): PeerCalibration {
  const allRatios: number[] = [];
  const grouped = new Map<string, number[]>();

  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.category === 'CEX') continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const clipped = clamp(p.mcap_usd / p.tvl_usd, model.ratio_floor, model.ratio_cap);
    allRatios.push(clipped);
    const cat = p.category ?? 'Uncategorized';
    const arr = grouped.get(cat);
    if (arr) arr.push(clipped);
    else grouped.set(cat, [clipped]);
  }

  allRatios.sort((a, b) => a - b);
  const globalMedian = round4(allRatios.length > 0 ? quantile(allRatios, 0.5) : 0.25);
  const globalP25 = round4(allRatios.length > 0 ? quantile(allRatios, 0.25) : 0.1);
  const globalP75 = round4(allRatios.length > 0 ? quantile(allRatios, 0.75) : 0.6);

  const byCategory = new Map<string, CategoryMultiple>();
  const allCategories = new Set<string>([...grouped.keys()]);
  for (const p of snapshot.protocols) {
    if (p.category) allCategories.add(p.category);
  }

  for (const cat of allCategories) {
    const samples = (grouped.get(cat) ?? []).slice().sort((a, b) => a - b);
    const n = samples.length;
    if (n === 0) {
      byCategory.set(cat, {
        category: cat,
        sample_count: 0,
        raw_median: globalMedian,
        effective_multiple: globalMedian,
        p25: globalP25,
        p75: globalP75,
        source: 'global-fallback',
      });
    } else {
      const rawMed = round4(quantile(samples, 0.5));
      const weight = n / (n + model.shrinkage_k);
      const eff = round4(weight * rawMed + (1 - weight) * globalMedian);
      byCategory.set(cat, {
        category: cat,
        sample_count: n,
        raw_median: rawMed,
        effective_multiple: eff,
        p25: round4(quantile(samples, 0.25)),
        p75: round4(quantile(samples, 0.75)),
        source: 'category-peer',
      });
    }
  }

  const list = [...byCategory.values()].sort(
    (a, b) => b.sample_count - a.sample_count || b.effective_multiple - a.effective_multiple || (a.category < b.category ? -1 : 1),
  );
  return { globalMedian, globalP25, globalP75, compCount: allRatios.length, byCategory, list };
}

function scoreConfidence(
  p: SnapshotProtocol,
  age: number | null,
  peerSampleCount: number,
): { tier: ConfidenceTier; score: number; breakdown: ConfidenceBreakdown } {
  const peer_depth = peerSampleCount >= 6 ? 35 : peerSampleCount >= 3 ? 26 : peerSampleCount >= 1 ? 14 : 6;
  const tvl_scale = p.tvl_usd >= 250_000_000 ? 25 : p.tvl_usd >= 50_000_000 ? 20 : p.tvl_usd >= 15_000_000 ? 13 : 7;
  const listing_history = age !== null && age >= 180 ? 25 : age !== null && age >= 60 ? 18 : age !== null ? 12 : 5;
  const signal_completeness = (p.change_7d !== null ? 10 : 0) + (p.chains.length >= 2 ? 5 : 0);
  const rawScore = peer_depth + tvl_scale + listing_history + signal_completeness;
  // Require at least 2 live category peers to earn High confidence; single-peer categories cap at 74.
  const score = peerSampleCount < 2 ? Math.min(rawScore, 74) : rawScore;
  const tier: ConfidenceTier = score >= 75 ? 'High' : score >= 52 ? 'Medium' : 'Low';
  return { tier, score, breakdown: { peer_depth, tvl_scale, listing_history, signal_completeness } };
}

export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  calibration: PeerCalibration,
  model: ModelConstants = MODEL,
) {
  const cat = protocol.category ?? 'Uncategorized';
  const peer = calibration.byCategory.get(cat) ?? {
    category: cat,
    sample_count: 0,
    raw_median: calibration.globalMedian,
    effective_multiple: calibration.globalMedian,
    p25: calibration.globalP25,
    p75: calibration.globalP75,
    source: 'global-fallback' as const,
  };
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const momentumMult = 1 + (growthPct / 100) * model.growth_weight;
  const chainCount = Math.max(1, protocol.chains.length);
  const chainMult = 1 + Math.min(Math.log2(chainCount), model.chain_log_cap) * model.chain_log_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;

  const rawValue = protocol.tvl_usd * peer.effective_multiple * momentumMult * chainMult * maturityMult;
  const implied = Math.max(1, Math.round(rawValue));
  const conf = scoreConfidence(protocol, age, peer.sample_count);

  return {
    implied,
    growthPct,
    momentumMult: round4(momentumMult),
    chainMult: round4(chainMult),
    maturityMult: round4(maturityMult),
    age,
    peer,
    conf,
  };
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; calibration: PeerCalibration } {
  const calibration = computeCategoryMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const wlSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({
    p,
    val: impliedValue(p, snapshot.as_of, calibration, model),
  }));
  scored.sort((a, b) => b.val.implied - a.val.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    is_watchlist: wlSet.has(s.p.slug),
    age_days: s.val.age,
    implied_value_usd: s.val.implied,
    confidence: s.val.conf.tier,
    confidence_score: s.val.conf.score,
    confidence_breakdown: s.val.conf.breakdown,
    model: {
      peer_multiple: s.val.peer.effective_multiple,
      peer_raw_median: s.val.peer.raw_median,
      peer_sample_count: s.val.peer.sample_count,
      peer_source: s.val.peer.source,
      growth_pct: s.val.growthPct,
      momentum_multiplier: s.val.momentumMult,
      chain_multiplier: s.val.chainMult,
      maturity_multiplier: s.val.maturityMult,
      age_days: s.val.age,
    },
    farm_steps: farmSteps(s.p, s.val.age).map(stepText),
  }));

  return { board, calibration };
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Monitor your position weekly.`;
  return s;
}

function gasLabel(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return '$8-$18 Ethereum L1 gas';
  if (c === 'bitcoin') return '$4-$12 BTC network fee';
  if (c === 'solana' || c === 'sui' || c === 'aptos' || c === 'tron' || c === 'ton') return 'under $0.15 network gas';
  return '$0.25-$1.50 L2/alt-L1 gas';
}

function capitalBand(tvl: number): number {
  if (tvl >= 1_000_000_000) return 350;
  if (tvl >= 250_000_000) return 200;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 150) return 60;
  if (age < 365) return 45;
  return 30;
}

function momentumClause(p: SnapshotProtocol, name: string): FarmStep {
  if (p.change_7d !== null && p.change_7d > 15) {
    return {
      text: `Split entries into 2 tranches 7 days apart on ${name} because 7d TVL jumped +${p.change_7d.toFixed(1)}%, reducing peak dilution risk.`,
      cost: '1 extra tx fee (~$0.50-$6)',
      time: '10 minutes per tranche',
    };
  }
  if (p.change_7d !== null && p.change_7d < -10) {
    return {
      text: `Verify exit liquidity and withdrawal queue depth on ${name} weekly while 7d TVL is ${p.change_7d.toFixed(1)}%.`,
      cost: '$0 read-only check',
      time: '5 minutes weekly',
    };
  }
  return {
    text: `Audit ${name}'s epoch cadence and points multiplier changes every 14 days so idle capital is reallocated promptly.`,
    cost: '$0 read-only dashboard check',
    time: '5 minutes biweekly',
  };
}

/**
 * Category-specific farm playbooks: 10 distinct operational flows calibrated by chain, TVL scale,
 * protocol age, and 7-day TVL momentum.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const c = (p.category ?? '').toLowerCase();
  const primary = p.chains[0] ?? 'Ethereum';
  const secondary = p.chains[1] ?? null;
  const gas = gasLabel(primary);
  const cap = capitalBand(p.tvl_usd);
  const hold = holdDaysFor(age);
  const name = p.name;
  const multiChainNote = secondary
    ? `Route 30% of the allocation to ${name} on ${secondary} alongside the ${primary} base to capture multi-chain campaign multipliers.`
    : `Keep all ${name} activity anchored to one dedicated ${primary} wallet so time-weighted balances are never fragmented.`;

  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) {
    return [
      {
        text: `Inspect ${name}'s curated vault caps, collateral whitelist, and withdrawal timelocks on ${primary} before committing capital.`,
        cost: `$0 research + ${gas} approval`,
        time: '10 minutes',
      },
      {
        text: `Deposit $${cap} of USDC or blue-chip collateral into ${name}'s highest-TVL flagship vault on ${primary} and retain the vault receipt token.`,
        cost: `$${cap} principal + ${gas}`,
        time: '10 minutes',
      },
      {
        text: multiChainNote,
        cost: secondary ? `${gasLabel(secondary)} bridge/deposit` : '$0 consolidation check',
        time: secondary ? '12 minutes' : '3 minutes',
      },
      {
        text: `Rebalance or compound accrued vault yield once every 2 weeks rather than churning daily so net APY stays above fee drag.`,
        cost: `${gas} per biweekly rebalance`,
        time: '5 minutes biweekly',
      },
      {
        text: `Maintain the ${name} vault shares uninterrupted for ${hold} days across at least two epoch snapshots before scheduling a partial exit.`,
        cost: `$${cap} locked working capital`,
        time: `${hold} days hold`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    const borrowCap = Math.round(cap * 0.45);
    return [
      {
        text: `Supply $${cap} of USDC or ETH as base collateral into ${name}'s primary money market on ${primary}.`,
        cost: `$${cap} principal + ${gas}`,
        time: '10 minutes',
      },
      {
        text: `Borrow $${borrowCap} in stablecoins against your ${name} collateral (keeping LTV under 50% to avoid liquidation) to earn both supply and borrow weights.`,
        cost: `3%-6% net borrow APR + ${gas}`,
        time: '8 minutes',
      },
      {
        text: multiChainNote,
        cost: secondary ? `${gasLabel(secondary)} deployment` : '$0 single-chain discipline',
        time: '8 minutes',
      },
      {
        text: `Repay 10% and re-borrow weekly or claim accrued interest inside ${name} to register recurring active borrower timestamps.`,
        cost: `${gas} weekly interaction`,
        time: '5 minutes weekly',
      },
      {
        text: `Keep the collateral-debt loop open for ${hold} days with health factor above 1.8 before unwinding debt and withdrawing.`,
        cost: `$${cap} collateral held`,
        time: `${hold} days hold`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('dex') || c.includes('yield') || c.includes('farm')) {
    return [
      {
        text: `Execute 3-4 organic swaps ($25-$60 each) across ${name}'s top stable and native pools on ${primary} to establish trader volume history.`,
        cost: `0.05%-0.30% swap fee + ${gas}`,
        time: '10 minutes',
      },
      {
        text: `Provide $${cap} into a correlated pair (USDC/USDT or LST/ETH) on ${name} on ${primary} to minimize impermanent loss while accruing LP points.`,
        cost: `$${cap} LP + ${gas}`,
        time: '12 minutes',
      },
      {
        text: multiChainNote,
        cost: secondary ? `${gasLabel(secondary)} secondary pool` : '$0 single-pool focus',
        time: '10 minutes',
      },
      {
        text: `Recenter concentrated liquidity ranges or harvest pool fees every 10 days so your ${name} LP stays in active tick range.`,
        cost: `${gas} per range adjustment`,
        time: '8 minutes every 10 days',
      },
      {
        text: `Hold active LP exposure on ${name} for ${hold} days minimum so both volume and TVL-duration brackets are satisfied.`,
        cost: `$${cap} LP capital`,
        time: `${hold} days hold`,
      },
    ];
  }

  if (c.includes('staking') || c.includes('restak') || c.includes('btc')) {
    return [
      {
        text: `Mint or wrap $${cap} of the underlying staking asset on ${primary} and deposit it into ${name} to receive the liquid receipt token.`,
        cost: `$${cap} staked asset + ${gas}`,
        time: '10 minutes',
      },
      {
        text: `Deploy the ${name} liquid receipt token into a partner DeFi lending or LP pool on ${primary} to stack protocol points with DeFi composability bonus.`,
        cost: `${gas} vault deposit`,
        time: '10 minutes',
      },
      {
        text: multiChainNote,
        cost: secondary ? `0.05% bridge fee + ${gasLabel(secondary)}` : '$0 native restake',
        time: '10 minutes',
      },
      {
        text: `Hold the restaked receipt continuously for ${hold} days and verify unbonding cooldown windows before planning any exit.`,
        cost: `$${cap} staked capital`,
        time: `${hold} days + unbond period`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('rwa') || c.includes('stable') || c.includes('basis') || c.includes('cedefi')) {
    return [
      {
        text: `Confirm jurisdictional eligibility and mint or swap into $${cap} of ${name}'s yield-bearing dollar or treasury instrument on ${primary}.`,
        cost: `$${cap} principal + 0.05%-0.15% mint/swap`,
        time: '15 minutes',
      },
      {
        text: `Stake or lock the ${name} yield token in its native s-vault or Pendle-style maturity pool on ${primary} for boosted multiplier tiers.`,
        cost: `${gas}`,
        time: '8 minutes',
      },
      {
        text: multiChainNote,
        cost: secondary ? `${gasLabel(secondary)} cross-chain mint` : '$0 single-venue custody',
        time: '10 minutes',
      },
      {
        text: `Hold the yield-bearing balance untouched for ${hold} days so time-weighted dollar-days accumulate without reset penalties.`,
        cost: `$${cap} earning base yield`,
        time: `${hold} days hold`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('derivative') || c.includes('perp') || c.includes('option') || c.includes('interest rate')) {
    return [
      {
        text: `Deposit $${cap} of USDC margin into ${name} on ${primary} and enable one-click session keys if supported.`,
        cost: `$${cap} margin + ${gas}`,
        time: '8 minutes',
      },
      {
        text: `Trade delta-neutral or tight-stop limit orders across 2-3 liquid markets on ${name} to build $5,000+ cumulative maker/taker volume.`,
        cost: '0.02%-0.06% taker/maker fee (~$3)',
        time: '20 minutes weekly',
      },
      {
        text: `Allocate 30% of your $${cap} balance into ${name}'s protocol liquidity vault (HLP/JLP style) so passive OI fees offset trading costs.`,
        cost: `${gas} vault stake`,
        time: '6 minutes',
      },
      {
        text: `Keep active margin and weekly trade cadence running for ${hold} days across multiple funding epochs.`,
        cost: `$${cap} margin + ~$3 weekly fees`,
        time: `${hold} days active`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('bridge')) {
    const dest = secondary ?? 'Arbitrum';
    return [
      {
        text: `Bridge $${cap} in USDC or ETH from ${primary} to ${dest} through ${name}'s canonical router during low-fee hours.`,
        cost: `$1-$4 relayer fee + ${gas}`,
        time: '8 minutes',
      },
      {
        text: `Execute a return transfer or third-chain hop on ${name} at least once every 10 days so distinct source-destination pairs are recorded.`,
        cost: `$1-$3 per bridge hop`,
        time: '10 minutes every 10 days',
      },
      {
        text: `Hold a small $${Math.round(cap * 0.25)} LP or gas-refuel balance inside ${name} if the bridge offers liquidity mining pools.`,
        cost: `$${Math.round(cap * 0.25)} LP + ${gas}`,
        time: '8 minutes',
      },
      {
        text: `Maintain biweekly cross-chain cadence for ${hold} days to reach 6+ unique bridge transactions across ${p.chains.length || 2}+ chains.`,
        cost: '~$12 total bridge fees over window',
        time: `${hold} days cadence`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('chain') || c.includes('privacy') || c.includes('payment')) {
    return [
      {
        text: `Fund a fresh wallet with $${cap} on ${name} (${primary}) and record at least 3 native ecosystem transactions (transfer, swap, and app interaction).`,
        cost: `$${cap} working balance + ${gas}`,
        time: '15 minutes',
      },
      {
        text: `Leave a sticky $${Math.round(cap * 0.6)} balance in a core ${name} ecosystem DeFi pool or shielded account so your address passes TVL-weighted filters.`,
        cost: `${gas}`,
        time: '10 minutes',
      },
      {
        text: `Perform 2 unique contract interactions per week on ${name} across distinct days to avoid single-day sybil clustering.`,
        cost: `${gas} weekly`,
        time: '10 minutes weekly',
      },
      {
        text: `Sustain organic on-chain activity across ${hold} days until ${name}'s snapshot cutoff.`,
        cost: `$${cap} ecosystem balance`,
        time: `${hold} days active`,
      },
      momentumClause(p, name),
    ];
  }

  if (c.includes('prediction') || c.includes('governance') || c.includes('insurance') || c.includes('otc')) {
    return [
      {
        text: `Fund a ${primary} wallet with $${cap} and open 2-3 small, diversified positions or cover policies on ${name} across distinct expiry dates.`,
        cost: `$${cap} position capital + ${gas}`,
        time: '15 minutes',
      },
      {
        text: `Use limit orders or liquidity provisioning on ${name} rather than market sweeps to capture spread rebates and maker incentives.`,
        cost: '0.1%-0.5% spread + ' + gas,
        time: '10 minutes weekly',
      },
      {
        text: `Settle matured positions promptly and roll proceeds into fresh ${name} markets every 2 weeks over ${hold} days.`,
        cost: `${gas} per settlement`,
        time: `${hold} days active`,
      },
      {
        text: `Participate in any ${name} snapshot polls, dispute votes, or badge quests with the same active wallet.`,
        cost: '$0-$1 gas per signature',
        time: '5 minutes',
      },
      momentumClause(p, name),
    ];
  }

  return [
    {
      text: `Connect a clean ${primary} wallet and deploy $${cap} into ${name}'s core TVL-generating pool (${p.category ?? 'DeFi'}) while retaining full custody receipts.`,
      cost: `$${cap} principal + ${gas}`,
      time: '12 minutes',
    },
    {
      text: multiChainNote,
      cost: secondary ? `${gasLabel(secondary)} secondary leg` : '$0 single-chain focus',
      time: '10 minutes',
    },
    {
      text: `Trigger one meaningful state-changing action (deposit, claim, compound, or vote) on ${name} every 7-10 days.`,
      cost: `${gas} per weekly tx`,
      time: '8 minutes weekly',
    },
    {
      text: `Hold the ${name} position continuously for at least ${hold} days to qualify across multi-epoch snapshots.`,
      cost: `$${cap} active capital`,
      time: `${hold} days hold`,
    },
    momentumClause(p, name),
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_to_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
      change_7d: p.change_7d,
    }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    is_watchlist: row.is_watchlist,
    implied_value_usd: row.implied_value_usd,
    confidence: row.confidence,
    confidence_score: row.confidence_score,
    confidence_breakdown: row.confidence_breakdown,
    peer_multiple: row.model.peer_multiple,
    peer_raw_median: row.model.peer_raw_median,
    peer_sample_count: row.model.peer_sample_count,
    peer_source: row.model.peer_source,
    momentum_multiplier: row.model.momentum_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, calibration } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.is_watchlist).length;
  const confidence_counts = { High: 0, Medium: 0, Low: 0 };
  for (const r of board) confidence_counts[r.confidence]++;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    live_comp_count: calibration.compCount,
    global_median_multiple: calibration.globalMedian,
    global_p25_multiple: calibration.globalP25,
    global_p75_multiple: calibration.globalP75,
    confidence_counts,
    category_multiples: calibration.list,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
