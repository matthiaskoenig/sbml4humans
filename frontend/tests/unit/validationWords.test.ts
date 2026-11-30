import { describe, expect, it } from "vitest";

import type { EntrySkip } from "@/report/validationIndex";
import { skipWords } from "@/report/validationWords";

const REASONS: EntrySkip[] = ["expandedSize", "timeout", "memory", "crashed", "unanswered"];

describe("skipWords", () => {
  it("says why for every reason, briefly and at length, each in its own words", () => {
    const shorts = new Set<string>();
    const longs = new Set<string>();
    for (const reason of REASONS) {
      const words = skipWords(reason);
      expect(words.short).toMatch(/^libsbml did not check this document: /);
      expect(words.long).toMatch(/^libsbml did not check this document: /);
      expect(words.long.length).toBeGreaterThan(words.short.length);
      shorts.add(words.short);
      longs.add(words.long);
    }
    expect(shorts.size).toBe(REASONS.length);
    expect(longs.size).toBe(REASONS.length);
  });

  it("says that the check of a crashed document ended abnormally", () => {
    expect(skipWords("crashed").short).toContain("ended abnormally");
    expect(skipWords("crashed").long).toContain("ended abnormally");
  });
});
