import { generateBenchRows } from "../src/shell/bench";
import {
  CLOSE_SPRING,
  EDGE_ZONE_PX,
  MAX_OVERSHOOT_PX,
  OPEN_SPRING,
  dampingRatio,
  overshootPercent,
  resist,
  rubberBand,
  snapTargetX,
  springConfigFor,
} from "../src/shell/drawerMath";

/* The constants mirror the WebView drawer (MobileDrawer.tsx, kept in sync
 * with packages/shared/src/spring.test.ts): open ~2% overshoot, close
 * near-critical, 28px edge zone, velocity-then-position snap. */

describe("ported spring parameters", () => {
  it("open spring overshoots by roughly 1–3%", () => {
    const overshoot = overshootPercent(OPEN_SPRING);
    expect(overshoot).toBeGreaterThan(1);
    expect(overshoot).toBeLessThan(3);
    expect(dampingRatio(OPEN_SPRING)).toBeLessThan(1);
  });

  it("close spring is near-critical to overdamped and never overshoots", () => {
    expect(dampingRatio(CLOSE_SPRING)).toBeGreaterThanOrEqual(1);
    expect(dampingRatio(CLOSE_SPRING)).toBeLessThan(1.15);
    expect(overshootPercent(CLOSE_SPRING)).toBe(0);
  });

  it("springConfigFor picks the open curve for 0 and the close curve below 0, clamping velocity", () => {
    expect(springConfigFor(0, 99999)).toEqual({ ...OPEN_SPRING, velocity: 4000 });
    expect(springConfigFor(-320, -99999)).toEqual({ ...CLOSE_SPRING, velocity: -4000 });
  });
});

describe("drawer geometry", () => {
  const W = 320;

  it("edge zone is 28px and rubber-band is capped below the asymptote", () => {
    expect(EDGE_ZONE_PX).toBe(28);
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(180)).toBeLessThan(60);
    expect(rubberBand(100000)).toBeLessThan(MAX_OVERSHOOT_PX);
    expect(rubberBand(100000)).toBeGreaterThan(59);
  });

  it("resist follows one-to-one inside [-W, 0] and rubber-bands past both edges", () => {
    expect(resist(-100, W)).toBe(-100);
    expect(resist(0, W)).toBe(0);
    expect(resist(-W, W)).toBe(-W);
    expect(resist(50, W)).toBeGreaterThan(0);
    expect(resist(50, W)).toBeLessThan(50);
    expect(resist(-W - 50, W)).toBeLessThan(-W);
    expect(resist(-W - 50, W)).toBeGreaterThan(-W - 50);
  });

  it("snaps by release velocity first, then by position", () => {
    // Velocity wins over position.
    expect(snapTargetX(-10, -400, W)).toBe(-W);
    expect(snapTargetX(-310, 400, W)).toBe(0);
    // Slow release: past halfway closes, otherwise opens.
    expect(snapTargetX(-161, 0, W)).toBe(-W);
    expect(snapTargetX(-159, 0, W)).toBe(0);
    expect(snapTargetX(-W / 2, 0, W)).toBe(0);
  });
});

describe("bench rows", () => {
  it("generates 2,000 deterministic rows by default", () => {
    const rows = generateBenchRows();
    expect(rows).toHaveLength(2000);
    expect(rows[0].id).toBe("note-0001");
    expect(rows[1999].id).toBe("note-2000");
    expect(new Set(rows.map((row) => row.id)).size).toBe(2000);
    expect(generateBenchRows(3)).toEqual(rows.slice(0, 3));
  });
});
