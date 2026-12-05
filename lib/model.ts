// Token Radar — the valuation model.
//
// What this file does: it reads one sealed snapshot of the protocol universe
// (DefiLlama, fetched 2026-11-14), fits a valuation model on the protocols
// whose token already trades, and uses that fitted model to price the
// protocols that record no token yet. Nothing here names a protocol in
// advance: the same fitted function scores every row, and the ranking is
// whatever the fit says.
//
// The fit (ordinary least squares, log-log):
//   ln(mcap_usd) ~ b0 + b1*ln(tvl_usd) + b2*growth + b3*ln(1+age_days)
//                 + b4*ln(1+chains)
// fitted on the 128 protocols in the snapshot that record a token and a
// positive market cap. Then a shrunk category adjustment: each category's
// mean residual, pulled toward zero by n/(n+8), for categories with at
// least 3 fitted protocols. Growth is the 7-day TVL change, clamped to
// ±15 points: one week is a noisy window, and the clamp keeps a single
// week's swing from deciding a rank. Age is days since DefiLlama began
// tracking the protocol; unknown ages count as 365 days.
//
// On this snapshot the fit is:
//   ln(mcap) = 8.01 + 0.498*ln(tvl) - 2.68*growth - 0.164*ln(1+age)
//              + 0.158*ln(1+chains),   R^2 = 0.20, residual SD ~2.0
// That R^2 is honest about what the model is: a ranking device built from
// the snapshot's own figures, not a price prediction. The implied value of
// a pre-token protocol is exp(fitted ln mcap + category adjustment) — the
// market cap its token would carry if the protocol's record stayed as it
// is. It is this entry's claim, never a promise that a token is issued.
//
// The board ranks every pre-token protocol the watchlist rule would keep:
// no token recorded, not a centralised exchange, not a wrapped, staked or
// bridged product of a token that already trades, not a versioned pool.
// The rest of the no-token set is set aside with its reason, and the
// token-bearing protocols are shown apart with the market's own values.

/** One protocol entry: exactly the ten fields the sealed input carries. */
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

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** The fitted model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-fit-1';

/** The growth clamp, in percentage points: one week's swing, bounded. */
export const GROWTH_CLAMP = 15;

/** Age in days assumed when DefiLlama reports no listing date. */
export const UNKNOWN_AGE_DAYS = 365;

/** A category needs this many fitted protocols before its adjustment counts. */
export const CATEGORY_MIN_COUNT = 3;

/** The shrinkage pull toward zero for a category's mean residual. */
export const CATEGORY_SHRINKAGE = 8;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The 7-day TVL change in percentage points, clamped to the model's window; null becomes 0. */
export function clampedGrowth(change7d: number | null): number {
  const raw = finite(change7d, 0);
  return Math.min(GROWTH_CLAMP, Math.max(-GROWTH_CLAMP, raw));
}

/** A name ending in a release marker is a versioned pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name carrying a whole word for a wrapped or staked product. */
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

/** Categories that are not a protocol awaiting its own launch. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** An exchange's name at the start of a protocol's name. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is set aside instead of ranked, or null when it ranks. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return p.category === 'CEX'
      ? 'A centralised exchange: its business is not a protocol awaiting a launch.'
      : `A ${p.category} product: a wrapped, staked or bridged form of value whose token already trades.`;
  }
  if (VERSIONED.test(p.name)) return 'A versioned pool (V2, 2.0 and the like): one release of a protocol, not a launch of its own.';
  if (WRAPPED_WORD.test(p.name)) return 'Named as a wrapped or staked product: value from a token that already trades.';
  for (const prefix of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(prefix)) return `An exchange product (${prefix}): not a protocol awaiting a launch.`;
  }
  return null;
}

/** Whether a protocol is one the board ranks: pre-token and not set aside. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && setAsideReason(p) === null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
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

/** The five fitted features of one protocol, in the fit's order. */
export function features(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  return [
    1,
    Math.log(p.tvl_usd),
    clampedGrowth(p.change_7d) / 100,
    Math.log1p(age),
    Math.log1p(p.chains.length),
  ];
}

/** Solve a small linear system by Gaussian elimination with partial pivoting. */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) throw new SnapshotError('the valuation fit is singular');
    if (pivot !== col) {
      const tmp = m[col]!;
      m[col] = m[pivot]!;
      m[pivot] = tmp;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= factor * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Ordinary least squares on the rows and targets: coefficients, in feature order. */
export function ordinaryLeastSquares(rows: number[][], targets: number[]): number[] {
  const k = rows[0]!.length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    for (let i = 0; i < k; i++) {
      xty[i]! += row[i]! * targets[r]!;
      for (let j = 0; j < k; j++) xtx[i]![j]! += row[i]! * row[j]!;
    }
  }
  return solveLinear(xtx, xty);
}

/** The fitted valuation model: coefficients, category adjustments and fit quality. */
export interface FittedModel {
  coefficients: number[];
  categoryAdjustments: Record<string, number>;
  trainCount: number;
  rSquared: number;
  residualSd: number;
}

/** Fit the valuation model on the protocols whose token already trades. */
export function fitModel(snapshot: Snapshot): FittedModel {
  const train = snapshot.protocols.filter(
    (p) => p.gecko_id !== null && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  if (train.length < 20) throw new SnapshotError(`only ${train.length} token-bearing protocols to fit on`);
  const rows = train.map((p) => features(p, snapshot.as_of));
  const targets = train.map((p) => Math.log(p.mcap_usd!));
  const coefficients = ordinaryLeastSquares(rows, targets);
  const fitted = rows.map((row) => row.reduce((sum, x, i) => sum + x * coefficients[i]!, 0));
  const residuals = targets.map((y, i) => y - fitted[i]!);
  const mean = targets.reduce((a, b) => a + b, 0) / targets.length;
  const ssTot = targets.reduce((a, y) => a + (y - mean) ** 2, 0);
  const ssRes = residuals.reduce((a, r) => a + r * r, 0);
  const rSquared = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  const residualSd = Math.sqrt(ssRes / Math.max(1, train.length - coefficients.length));
  // Each category's mean residual, shrunk toward zero; small categories get no adjustment.
  const byCategory = new Map<string, number[]>();
  for (let i = 0; i < train.length; i++) {
    const category = train[i]!.category;
    if (category === null) continue;
    const list = byCategory.get(category) ?? [];
    list.push(residuals[i]!);
    byCategory.set(category, list);
  }
  const categoryAdjustments: Record<string, number> = {};
  for (const [category, list] of byCategory) {
    if (list.length < CATEGORY_MIN_COUNT) continue;
    const meanResidual = list.reduce((a, b) => a + b, 0) / list.length;
    categoryAdjustments[category] = meanResidual * (list.length / (list.length + CATEGORY_SHRINKAGE));
  }
  return { coefficients, categoryAdjustments, trainCount: train.length, rSquared, residualSd };
}

/** One fitted feature's contribution to a protocol's log implied value. */
export interface ModelBreakdown {
  intercept: number;
  tvlTerm: number;
  growthTerm: number;
  ageTerm: number;
  chainsTerm: number;
  categoryAdjustment: number;
  logImplied: number;
}

/** A protocol's implied value under the fitted model, with its breakdown. */
export function impliedValue(p: SnapshotProtocol, asOf: string, model: FittedModel): { implied: number; breakdown: ModelBreakdown } {
  const x = features(p, asOf);
  const b = model.coefficients;
  const categoryAdjustment = p.category !== null ? (model.categoryAdjustments[p.category] ?? 0) : 0;
  const breakdown: ModelBreakdown = {
    intercept: b[0]!,
    tvlTerm: b[1]! * x[1]!,
    growthTerm: b[2]! * x[2]!,
    ageTerm: b[3]! * x[3]!,
    chainsTerm: b[4]! * x[4]!,
    categoryAdjustment,
    logImplied: 0,
  };
  breakdown.logImplied =
    breakdown.intercept + breakdown.tvlTerm + breakdown.growthTerm + breakdown.ageTerm + breakdown.chainsTerm + categoryAdjustment;
  return { implied: Math.max(1, Math.round(Math.exp(breakdown.logImplied))), breakdown };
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
    intercept: number;
    tvl_term: number;
    growth_term: number;
    age_term: number;
    chains_term: number;
    category_adjustment: number;
    log_implied: number;
  };
  farm_steps: string[];
}

/** A board row's compact form for data.js, farm steps included. */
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
  implied_value_usd: number;
  watchlist: boolean;
  model: BoardRow['model'];
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A pre-token protocol set aside from the board, with the reason why. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  reason: string;
}

/** The fit's headline figures, as the dashboard states them. */
export interface FitReport {
  coefficients: number[];
  train_count: number;
  r_squared: number;
  residual_sd: number;
  category_adjustments: Record<string, number>;
}

/** Everything the dashboard needs: the board, the live set, the set-aside set, and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  growth_clamp: number;
  fit: FitReport;
  watchlist_size: number;
  board_size: number;
  set_aside_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
}

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and leave the position open so it counts in the next snapshot.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Swap $25 of USDC for another asset on ${name} on ${chain}, then add $${capital} of liquidity to its largest pool.`;
  if (c.includes('yield') && !c.includes('aggregator')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL vault on ${chain} and hold the receipt tokens.`;
  if (c.includes('aggregator') || c.includes('curator') || c.includes('allocator') || c.includes('asset management')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and hold the vault shares for the full period.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds inside the destination app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund your account with $${capital} on ${name} and place one position in an active market.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the same wallet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and keep it for the full period.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the full period.`;
  if (c.includes('payments')) return `Send two payments of $25 each through ${name} on ${chain} to wallets you control.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and leave the position open so it counts in the next snapshot.`;
}

/** The category's second qualifying action: a different feature of the same protocol. */
function secondActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Use ${name}'s router on ${chain} once more in a different week, with a different token pair than the first swap.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $20 against your ${name} position on ${chain} and repay it in the same week, so the borrow side is used too.`;
  if (c.includes('bridge')) return `Bridge a second, smaller amount back through ${name} a week later, so the record shows two-way use.`;
  if (c.includes('yield') || c.includes('aggregator') || c.includes('curator') || c.includes('allocator') || c.includes('asset management')) return `Move a quarter of the position into a second ${name} vault on ${chain} and leave both vaults open.`;
  if (c.includes('staking') || c.includes('restak')) return `Add a second, smaller stake through ${name} on ${chain} after the first week, from the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the first position on ${name} and open one more in the opposite direction, keeping the margin in place.`;
  if (c.includes('rwa')) return `Top up the ${name} position on ${chain} once, after the first week, from the same wallet.`;
  if (c.includes('prediction')) return `Settle the first market on ${name}, then place one more position in a different market.`;
  if (c.includes('payments')) return `Receive one payment through ${name} on ${chain} as well, so the wallet both sends and receives.`;
  return `Use one more feature of ${name} on ${chain} — a vote, a second deposit, or a claim — from the same wallet.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category, chains, TVL,
 * age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  return [
    {
      text: `Open a fresh wallet that holds only the funds you plan to farm with, and write its seed phrase on paper, never in a screenshot or a chat.`,
      cost: 'nothing to set up, under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, chain),
      cost: 'about $2 of gas',
      time: '10 minutes',
    },
    {
      text: `Repeat one qualifying action each week — a deposit, a swap, a vote or a claim — so the wallet stays active across snapshots.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, so the activity is counted in more than one snapshot instead of one.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page from the link the protocol itself publishes, and claim only there. Never pay anyone to claim for you.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
  ];
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: FittedModel): BoardRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => isRankable(p));
  const scored = chosen.map((p) => {
    const { implied, breakdown } = impliedValue(p, snapshot.as_of, model);
    const age = ageDays(snapshot.as_of, p.listed_at);
    return { p, implied, breakdown, age };
  });
  // Rank by implied value, then by TVL, then by slug: a fixed order, no ties left standing.
  scored.sort(
    (a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  // Values must not rise as rank ascends: a duplicate is lowered by a dollar at a time.
  let ceiling = Number.POSITIVE_INFINITY;
  return scored.map((s, i) => {
    const implied = Math.min(s.implied, ceiling - 1);
    ceiling = implied;
    return {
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
      watchlist: watchlist.has(s.p.slug),
      age_days: s.age,
      implied_value_usd: Math.max(1, implied),
      model: {
        intercept: round4(s.breakdown.intercept),
        tvl_term: round4(s.breakdown.tvlTerm),
        growth_term: round4(s.breakdown.growthTerm),
        age_term: round4(s.breakdown.ageTerm),
        chains_term: round4(s.breakdown.chainsTerm),
        category_adjustment: round4(s.breakdown.categoryAdjustment),
        log_implied: round4(s.breakdown.logImplied),
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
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
      change_7d: p.change_7d,
    }));
}

/** The pre-token protocols set aside from the board, by TVL, with each reason. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      reason: setAsideReason(p) ?? 'Set aside.',
    }));
}

/** Everything the dashboard renders, from the snapshot and the fitted model. */
export function buildRadar(snapshot: Snapshot, model: FittedModel): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    growth_clamp: GROWTH_CLAMP,
    fit: {
      coefficients: model.coefficients.map(round4),
      train_count: model.trainCount,
      r_squared: round4(model.rSquared),
      residual_sd: round4(model.residualSd),
      category_adjustments: Object.fromEntries(
        Object.entries(model.categoryAdjustments).map(([k, v]) => [k, round4(v)]),
      ),
    },
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    set_aside_size: setAside.length,
    live_size: live.length,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      watchlist: r.watchlist,
      model: r.model,
      farm_steps: r.farm_steps,
    })),
    live,
    set_aside: setAside,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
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
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
