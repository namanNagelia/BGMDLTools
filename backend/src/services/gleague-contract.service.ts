/**
 * BBGM export v75 replaced each player's single `contract` with a `contracts`
 * history: `[{ start, amounts: [per-season $K], ... }]`, last entry live.
 *
 * The G-League code reads and writes the legacy `{ amount, exp }` shape
 * throughout, so rather than teach every rule about both formats we adapt at
 * the file boundary:
 *
 * - `normalizeContracts` runs right after an export is fetched and gives every
 *   v75 player a derived `contract`.
 * - `syncContractsForExport` runs right before an export is written back out.
 *   Any deal the G-League moves changed is written into `contracts`, and the
 *   derived `contract` is removed so the file stays a clean v75 export.
 *
 * Legacy files (a real `contract`, no `contracts`) pass through untouched.
 */
import type { BbgmLeague } from "./gleague.service.js";

type V75Contract = { start: number; amounts: number[]; [key: string]: unknown };
type Deal = { amount: number; exp: number };
type ContractPlayer = {
  contract?: Deal;
  contracts?: V75Contract[];
  [key: string]: unknown;
};

/** BBGM's PLAYOFFS phase; anything later is the offseason. */
const BBGM_PLAYOFFS_PHASE = 3;

/** The deal each v75 player had when the file was loaded, before any moves. */
const loaded = new WeakMap<object, Deal>();
/** Files `normalizeContracts` adapted; only these are synced on export. */
const normalized = new WeakSet<object>();

/** The live deal from a v75 history, as of `season`. */
export function dealFromContracts(contracts: V75Contract[], season: number): Deal | null {
  const last = contracts.at(-1);
  if (!last || !Array.isArray(last.amounts) || last.amounts.length === 0) return null;
  const idx = Math.min(Math.max(season - last.start, 0), last.amounts.length - 1);
  return { amount: last.amounts[idx], exp: last.start + last.amounts.length - 1 };
}

/** Give every v75 player a legacy `contract`. Mutates `league`. */
export function normalizeContracts(league: BbgmLeague): void {
  const season = league.gameAttributes.season as number;
  for (const raw of league.players) {
    const p = raw as ContractPlayer;
    if (p.contract || !Array.isArray(p.contracts)) continue;
    normalized.add(league);
    // No history at all (an undrafted prospect, say): an empty deal, so reads
    // don't crash. It is dropped again on export.
    const deal = dealFromContracts(p.contracts, season) ?? { amount: 0, exp: season };
    p.contract = { ...deal };
    loaded.set(p, deal);
  }
}

/**
 * Write changed deals back into v75 `contracts` and strip the derived
 * `contract`. Call on a file that went through `normalizeContracts`, right
 * before serializing it. Mutates `league`.
 */
export function syncContractsForExport(league: BbgmLeague): void {
  if (!normalized.has(league)) return;
  const season = league.gameAttributes.season as number;
  // A deal struck after the playoffs (draft, re-signing, FA) starts next season.
  const phase = Number(league.gameAttributes.phase ?? 0);
  const start = phase > BBGM_PLAYOFFS_PHASE ? season + 1 : season;
  for (const raw of league.players) {
    const p = raw as ContractPlayer;
    if (!Array.isArray(p.contracts) || !p.contract) continue;

    const before = loaded.get(p);
    const { amount, exp } = p.contract;
    delete p.contract;
    if (before && before.amount === amount && before.exp === exp) continue;

    const entry: V75Contract = {
      start,
      amounts: Array(Math.max(exp - start + 1, 1)).fill(amount),
    };
    // A record with no load-time deal is new to this file (a cross-league
    // copy): the history it carries belongs to the other league.
    // Otherwise earlier deals stay as history, cut off where the new one starts.
    const history = before
      ? p.contracts
          .filter((c) => c.start < start)
          .map((c) =>
            c.start + c.amounts.length > start ? { ...c, amounts: c.amounts.slice(0, start - c.start) } : c,
          )
      : [];
    p.contracts = [...history, entry];
  }
}
