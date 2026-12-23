// The leap must land the tiger's mouth on the headline, on every layout.

import { describe, expect, it } from "vitest";
import { LEAP, leapFrames } from "@/components/hunt/leap";

const layouts = {
  // The tiger's box and the middle of the headline, as measured on the boards.
  desktop: { box: { left: 655, top: 133, width: 893, height: 893 }, target: { x: 345, y: 411 } },
  // Here the headline is below the tiger.
  phone: { box: { left: 8, top: 0, width: 374, height: 374 }, target: { x: 108, y: 561 } },
};

describe.each(Object.entries(layouts))("the leap on %s", (_, { box, target }) => {
  const frames = leapFrames(box, target);
  const landing = frames.find((f) => f.offset === LEAP.impact / LEAP.end)!;

  it("lands the mouth on the headline", () => {
    // Scaled about the bottom middle, then moved. The mouth is at 40%, 74%.
    const mouthX = box.left + box.width / 2 + (0.4 - 0.5) * box.width * landing.scaleX + landing.x;
    const mouthY = box.top + box.height + (0.74 - 1) * box.height * landing.scaleY + landing.y;
    expect(mouthX).toBeCloseTo(target.x, 0);
    expect(mouthY).toBeCloseTo(target.y, 0);
  });

  it("rises above the straight line to the headline", () => {
    const apex = frames.find((f) => f.offset === LEAP.apex / LEAP.end)!;
    expect(apex.y).toBeLessThan(Math.min(0, landing.y * 0.5));
  });

  it("starts from rest and runs the whole timeline", () => {
    expect(frames[0]).toMatchObject({ offset: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0 });
    expect(frames.at(-1)!.offset).toBe(1);
  });
});
