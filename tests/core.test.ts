import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { ACTIONS, countActions, isImage, type PlanItem, timestamp } from "../src/core.js";

describe("timestamp", () => {
  it("formats as YYYYMMDD-HHMMSS", () => {
    expect(timestamp(new Date(2026, 4, 29, 12, 48, 25))).toBe("20260529-124825");
  });
});

describe("isImage", () => {
  it("accepts Steam-readable and extra source formats", () => {
    expect(isImage("hero.jpg")).toBe(true);
    expect(isImage("hero.PNG")).toBe(true);
    expect(isImage("hero.webp")).toBe(true);
    expect(isImage("notes.txt")).toBe(false);
  });
});

describe("countActions", () => {
  it("tallies every known action and starts at zero", () => {
    const empty = countActions([]);
    for (const a of ACTIONS) expect(empty[a]).toBe(0);

    const items = [
      { action: "write" },
      { action: "write" },
      { action: "overwrite" },
      { action: "skip-existing" },
    ] as PlanItem[];
    expect(countActions(items)).toMatchObject({ write: 2, overwrite: 1, "skip-existing": 1 });
  });
});

describe("parseArgs", () => {
  it("defaults to a dry-run with nothing set", () => {
    expect(parseArgs([])).toMatchObject({ apply: false, steam: null, help: false });
  });

  it("reads flags and values", () => {
    const opts = parseArgs([
      "--apply",
      "--steam",
      "/Games/Steam",
      "--account",
      "123",
      "--skip-existing",
    ]);
    expect(opts).toMatchObject({
      apply: true,
      steam: "/Games/Steam",
      account: "123",
      skipExisting: true,
    });
  });
});
