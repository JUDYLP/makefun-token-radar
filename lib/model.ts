// Token Radar model, version radar-2: one sealed snapshot in, one ranked board out.
//
// What changed from a flat TVL multiple: the base multiple is calibrated from the snapshot itself.
// The snapshot carries 400+ protocols whose token already trades, each with a market cap and a TVL.
// Their market-cap-to-TVL ratios are the market's own answer to "what is a dollar of TVL worth in
// this category", so the model reads the median ratio per category from the live set (shrunk toward
// the global median when a category has few live comparables) and applies it to the pre-token set.
// No protocol name is ever special-cased and no constant is a hand-picked price: every figure on the
// board can be recomputed from the snapshot's own rows, and the dashboard shows the calibration.
//
//   implied = round( tvl_usd x category_multiple x growth_mult x maturity_mult x reach_mult )
//
//   growth_mult   = 1 + clamp(change_7d, -50, 100) / 100 x 0.35   (unreported growth: neutral 1)
//   maturity_mult = 0.7 + 0.3 x min(age_days, 1095) / 1095        (unknown age: 365 days)
//   reach_mult    = 1 + 0.02 x min(chains - 1, 10)                (distribution is adoption)
//
// The board ranks every protocol that records no token and is not a wrapped, staked, bridged or
// exchange product of a token that already trades: the snapshot's watchlist in full (the floor),
// plus every other pre-token protocol the same product rule keeps, at any TVL the snapshot carries
// (the early radar). Products of live tokens and the live tokens themselves are set aside in their
// own views, with the reason stated, never mixed into the ranking.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's stated constants: the dashboard prints them and the detail view recomputes with them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_extra_chains: number;
  shrink_k: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  reach_per_chain: 0.02,
  reach_max_extra_chains: 10,
  shrink_k: 6,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** How many set-aside products the Not-a-launch view carries, by TVL. */
export const SET_ASIDE_ROWS = 24;

/** One category's calibrated multiple: the live comparables behind it and the shrunk value used. */
export interface CalibrationRow {
  category: string;
  comparables: number;
  median_ratio: number;
  multiple: number;
}

/** The whole calibration: the global live median and one row per category that has comparables. */
export interface Calibration {
  global_median: number;
  live_count: number;
  categories: CalibrationRow[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    comparables: number;
    growth_pct: number | null;
    growth_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row: the board row's figures plus its farm plan, verbatim. */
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
  watchlist: boolean;
  implied_value_usd: number;
  category_multiple: number;
  comparables: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A pre-token record that is a product of a token that already trades: not a launch, and says why. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** Everything the dashboard needs: the board, the set-aside views, and the calibration behind it. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  calibration: Calibration;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  set_aside_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a non-empty list, computed on a sorted copy so the result never depends on input order. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The calibration: for every category with live-token comparables in the snapshot, the median
 * market-cap-to-TVL ratio, shrunk toward the global live median by shrink_k pseudo-counts so a
 * category with two comparables cannot swing the board. Deterministic: medians and counts only.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): Calibration {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  // Winsorised ratios: one live protocol with a huge market cap on a sliver of TVL is a fact about
  // that protocol, not about its category, so each ratio is clamped to [0.01, 5] before any median.
  const ratioOf = (p: SnapshotProtocol): number => Math.min(5, Math.max(0.01, p.mcap_usd! / p.tvl_usd));
  const globalMedian = live.length > 0 ? median(live.map(ratioOf)) : 0.2;
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratioOf(p)]);
    else list.push(ratioOf(p));
  }
  const categories: CalibrationRow[] = [...byCategory.entries()]
    .map(([category, ratios]) => {
      const med = median(ratios);
      return {
        category,
        comparables: ratios.length,
        median_ratio: round4(med),
        multiple: round4((ratios.length * med + model.shrink_k * globalMedian) / (ratios.length + model.shrink_k)),
      };
    })
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return { global_median: round4(globalMedian), live_count: live.length, categories };
}

/** The multiple one protocol is scored with, and how many live comparables stand behind it. */
function multipleFor(p: SnapshotProtocol, calibration: Calibration): { multiple: number; comparables: number } {
  const row = calibration.categories.find((c) => c.category === (p.category ?? 'Other'));
  if (row !== undefined) return { multiple: row.multiple, comparables: row.comparables };
  return { multiple: calibration.global_median, comparables: 0 };
}

/** The multipliers and the implied value one protocol gets under `model` and `calibration`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  calibration: Calibration,
): { implied: number; growthPct: number | null; growthMult: number; maturityMult: number; reachMult: number; age: number | null; multiple: number; comparables: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const { multiple, comparables } = multipleFor(protocol, calibration);
  const growthPct = protocol.change_7d === null ? null : Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthMult = growthPct === null ? 1 : 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.reach_max_extra_chains);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult * reachMult));
  return { implied, growthPct, growthMult, maturityMult, reachMult, age, multiple, comparables };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are products of another protocol's token, per the watchlist's own rule. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Names that begin with an exchange's name: the product of that exchange, not a launch of its own. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is a product of a token that already trades, or null when it is not one. */
export function productReason(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'a centralised exchange: its record is a business, not a protocol waiting on a launch';
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `a ${p.category.toLowerCase()} product of another protocol whose token already trades`;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'a wrapped or staked product of a token that already trades';
  if (EXCHANGE_PREFIX.test(p.name)) return "an exchange's own product, named for the exchange whose token already trades";
  if (VERSIONED.test(p.name)) return 'a later version of a protocol that already issued its token';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and not a product of a live token. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && productReason(p) === null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibration = calibrate(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it is ranked, whatever the product rule says of it.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other pre-token protocol that is not a product of a live token, at any
  // TVL the snapshot carries. The radar exists to find launches early, so there is no TVL cap here:
  // the whole pre-token field the rule keeps is the board.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => ({ p, ...impliedValue(p, snapshot.as_of, model, calibration) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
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
    token_status: 'pre-token' as const,
    watchlist: watchlist.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.multiple,
      comparables: s.comparables,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      reach_multiplier: round4(s.reachMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A rough gas figure for one transaction on a chain, from the chain's own fee class. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $8 of gas at a quiet time';
  if (c === 'solana') return 'under $0.05 of fees';
  if (c === 'bitcoin' || c === 'bsc' || c === 'binance') return 'about $1 of fees';
  if (['arbitrum', 'base', 'optimism', 'zksync era', 'linea', 'scroll', 'mantle', 'mode', 'blast', 'taiko'].includes(c)) return 'under $0.50 of gas';
  return 'about $1 of gas';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  if (p.tvl_usd >= 25_000_000) return 75;
  return 50;
}

/** How many weeks to repeat the qualifying action, from the protocol's age. */
function holdWeeksFor(age: number | null): number {
  if (age === null) return 5;
  if (age < 180) return 8;
  if (age < 365) return 6;
  return 4;
}

/** The category's core action and its second qualifying action, in words a farmer can follow. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { core: string; second: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      core: `Supply $${capital} of USDC to ${name} on ${chain} as collateral and keep the position open.`,
      second: `Borrow a small amount (under 30% of the collateral) against it once, then repay, so the wallet shows both sides of the market.`,
    };
  }
  if (c.includes('dex') || c.includes('leveraged farm')) {
    return {
      core: `Provide $${capital} split between the two sides of ${name}'s main pool on ${chain} and keep the LP position open.`,
      second: `Make one small swap a week through ${name}'s own interface rather than an aggregator, so the volume is credited to your wallet.`,
    };
  }
  if (c.includes('yield') || c.includes('allocator') || c.includes('curator') || c.includes('risk')) {
    return {
      core: `Deposit $${capital} into one of ${name}'s vaults on ${chain} and keep the vault shares in the wallet.`,
      second: `Move a small part of the deposit to a second vault once, so the wallet has history in more than one strategy.`,
    };
  }
  if (c.includes('bridge')) {
    return {
      core: `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in an app on that chain.`,
      second: `Bridge a smaller amount back a week later rather than the same day, so both directions count as real use.`,
    };
  }
  if (c.includes('staking') || c.includes('restak')) {
    return {
      core: `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token in the wallet.`,
      second: `Claim or compound the staking rewards once, so the wallet shows a full staking cycle.`,
    };
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return {
      core: `Deposit $${capital} of USDC as margin on ${name} and open one small position you can explain.`,
      second: `Close the position and open one on the other side a week later, keeping total volume modest and real.`,
    };
  }
  if (c.includes('prediction')) {
    return {
      core: `Fund $${capital} and place one position in a liquid market on ${name}.`,
      second: `Settle or sell that position at its end rather than abandoning it, so the wallet shows a completed cycle.`,
    };
  }
  if (c.includes('stable')) {
    return {
      core: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the wallet.`,
      second: `Use the stable asset once inside the protocol's own app (a swap or a deposit) rather than only holding it.`,
    };
  }
  if (c.includes('rwa')) {
    return {
      core: `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it past one distribution date.`,
      second: `Redeem a small part once, so the wallet shows both the mint and the redemption path.`,
    };
  }
  if (c.includes('insurance')) {
    return {
      core: `Buy $${capital} of cover from ${name} on ${chain} for a position you actually hold.`,
      second: `Renew or extend the cover once before it lapses, so the wallet shows continuing use.`,
    };
  }
  if (c.includes('launchpad') || c.includes('ido')) {
    return {
      core: `Stake or deposit $${capital} in ${name}'s allocation pool on ${chain} and keep it through one sale snapshot.`,
      second: `Take part in one sale at the smallest tier rather than watching from the sideline.`,
    };
  }
  return {
    core: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`,
    second: `Repeat the deposit once in a later week rather than splitting it into many tiny deposits on one day.`,
  };
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, first chain, TVL, age), never from a hand-written list
 * of names: the same function writes every row's plan, in board.json and in the dashboard alike.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const weeks = holdWeeksFor(age);
  const gas = gasFor(chain);
  const { core, second } = actionsFor(p, capital, chain);
  return [
    {
      text: `Set up a fresh wallet for ${p.name} that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'nothing to create, and never reuse a wallet that holds savings',
      time: '10 minutes',
    },
    {
      text: `Fund the wallet on ${chain}: move the farm capital plus a little extra for fees onto that chain first.`,
      cost: gas,
      time: '15 minutes',
    },
    {
      text: core,
      cost: `$${capital} of capital, plus ${gas}`,
      time: '20 minutes to set up',
    },
    {
      text: second,
      cost: `${gas} for the extra transaction`,
      time: '10 minutes, in a later week',
    },
    {
      text: `Repeat one qualifying action a week for ${weeks} weeks, so the activity spans more than one eligibility snapshot.`,
      cost: `${gas} a week`,
      time: `10 minutes a week for ${weeks} weeks`,
    },
    {
      text: `Check ${p.name}'s own points or rewards page from the link the protocol itself publishes, and claim only from there.`,
      cost: 'no fee to check, and never pay anyone to claim for you',
      time: '10 minutes a week',
    },
    {
      text: `Log the wallet, dates and transaction hashes, and set the exit: withdraw after the claim window you were farming for closes.`,
      cost: `nothing but the log; withdrawing costs ${gas}`,
      time: '15 minutes to log, 10 minutes to exit',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The pre-token products of live tokens, by TVL, for the dashboard's Not-a-launch view. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  const watchlist = new Set(snapshot.watchlist);
  return snapshot.protocols
    .filter((p) => isPreToken(p) && productReason(p) !== null && !watchlist.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, SET_ASIDE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: productReason(p)! }));
}

/** A board row's form for data.js: the figures the page shows and the farm plan board.json carries. */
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
    watchlist: row.watchlist,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    comparables: row.model.comparables,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    reach_multiplier: row.model.reach_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    calibration: calibrate(snapshot, model),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    set_aside_size: setAside.length,
    rows: board.map(radarRow),
    live,
    set_aside: setAside,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
