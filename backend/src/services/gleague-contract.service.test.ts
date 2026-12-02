import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import {
  dealFromContracts,
  normalizeContracts,
  syncContractsForExport,
} from "./gleague-contract.service.js";
import { buildAffiliateMap, buildAffiliateRosters, type BbgmLeague } from "./gleague.service.js";

const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8")) as BbgmLeague;

/** Rewrite a legacy fixture the way BBGM v75 exports it: `contracts`, no `contract`. */
function toV75(league: BbgmLeague): BbgmLeague {
  const season = league.gameAttributes.season as number;
  league.version = 75;
  for (const p of league.players as Array<Record<string, any>>) {
    const { amount, exp } = p.contract;
    const start = Math.min(season, exp);
    p.contracts = [{ type: "unknown", start, amounts: Array(exp - start + 1).fill(amount), payments: [] }];
    delete p.contract;
  }
  return league;
}

const player = (over: Record<string, unknown>) =>
  ({ pid: 1, tid: 0, firstName: "A", lastName: "B", ...over }) as never;

const league = (players: unknown[], phase = 0) =>
  ({ gameAttributes: { season: 2192, phase }, teams: [], players }) as unknown as BbgmLeague;

describe("dealFromContracts", () => {
  test("reads the live entry's amount for the season and its last year", () => {
    const deal = dealFromContracts(
      [
        { start: 2180, amounts: [500, 500] },
        { start: 2191, amounts: [1000, 1200, 1400] },
      ],
      2192,
    );
    expect(deal).toStrictEqual({ amount: 1200, exp: 2193 });
  });

  test("clamps to the first year when the deal starts next season", () => {
    expect(dealFromContracts([{ start: 2193, amounts: [3000, 3000] }], 2192)).toStrictEqual({
      amount: 3000,
      exp: 2194,
    });
  });

  test("is null with no history", () => {
    expect(dealFromContracts([], 2192)).toBeNull();
  });
});

describe("normalizeContracts", () => {
  test("a v75 G-League export builds affiliate rosters (the board 500)", () => {
    const main = toV75(load("main-postdraft.fixture.json"));
    const gl = toV75(load("gl.fixture.json"));
    const map = buildAffiliateMap(main, gl);

    expect(() => buildAffiliateRosters(gl, map)).toThrow(TypeError);

    normalizeContracts(gl);
    const rosters = buildAffiliateRosters(gl, map);
    const legacy = buildAffiliateRosters(load("gl.fixture.json"), map);
    expect(rosters.map((r) => r.payrollM)).toStrictEqual(legacy.map((r) => r.payrollM));
  });

  test("leaves legacy files alone", () => {
    const p = player({ contract: { amount: 750, exp: 2193 } });
    normalizeContracts(league([p]));
    expect(p).toMatchObject({ contract: { amount: 750, exp: 2193 } });
  });

  test("gives a player with an empty history a zero deal", () => {
    const p = player({ contracts: [] });
    normalizeContracts(league([p]));
    expect(p).toMatchObject({ contract: { amount: 0, exp: 2192 } });
  });
});

describe("syncContractsForExport", () => {
  test("an unchanged player keeps his history byte-for-byte", () => {
    const history = [{ type: "rookie", start: 2189, amounts: [900, 900, 900, 900], payments: [] }];
    const p = player({ contracts: structuredClone(history) });
    const l = league([p]);
    normalizeContracts(l);
    syncContractsForExport(l);
    expect(p).not.toHaveProperty("contract");
    expect((p as Record<string, unknown>).contracts).toStrictEqual(history);
  });

  test("a changed deal cuts the running entry off where the new one starts", () => {
    const p = player({
      contracts: [
        { start: 2185, amounts: [500, 500] },
        { start: 2190, amounts: [5000, 5000, 5000, 5000] },
      ],
    });
    const l = league([p]);
    normalizeContracts(l);
    (p as Record<string, any>).contract = { amount: 2000, exp: 2194 };
    syncContractsForExport(l);
    expect((p as Record<string, unknown>).contracts).toStrictEqual([
      { start: 2185, amounts: [500, 500] },
      { start: 2190, amounts: [5000, 5000] },
      { start: 2192, amounts: [2000, 2000, 2000] },
    ]);
  });

  test("an offseason deal starts next season", () => {
    const p = player({ contracts: [{ start: 2190, amounts: [5000, 5000] }] });
    const l = league([p], 6);
    normalizeContracts(l);
    (p as Record<string, any>).contract = { amount: 2000, exp: 2194 };
    syncContractsForExport(l);
    expect((p as Record<string, any>).contracts.at(-1)).toStrictEqual({
      start: 2193,
      amounts: [2000, 2000],
    });
  });

  test("a record new to the file drops the other league's history", () => {
    const l = league([player({ pid: 2, contracts: [{ start: 2191, amounts: [1, 1] }] })]);
    normalizeContracts(l);
    // Pushed after load, the way an assign/call-up adds a cross-league copy.
    const copy = player({ pid: 3, contracts: [{ start: 2180, amounts: [100] }], contract: { amount: 250, exp: 2192 } });
    l.players.push(copy);
    syncContractsForExport(l);
    expect((copy as Record<string, unknown>).contracts).toStrictEqual([{ start: 2192, amounts: [250] }]);
  });

  test("does nothing to a legacy file", () => {
    const p = player({ contract: { amount: 750, exp: 2193 }, contracts: [{ start: 2190, amounts: [1] }] });
    const l = league([p]);
    normalizeContracts(l);
    syncContractsForExport(l);
    expect(p).toMatchObject({ contract: { amount: 750, exp: 2193 }, contracts: [{ start: 2190, amounts: [1] }] });
  });
});
