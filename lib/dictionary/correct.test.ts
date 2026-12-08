import { describe, expect, it } from "vitest";

import { applyVoiceDictionary } from "./correct";

describe("applyVoiceDictionary", () => {
  it("replaces explicit aliases and canonicalizes casing", () => {
    const entries = [{ term: "ExampleEditor", aliases: ["ExEditor", "ExampleEdit", "ExampleEddy"] }];

    expect(applyVoiceDictionary("Assign exeditor to the task.", entries)).toBe(
      "Assign ExampleEditor to the task."
    );
    expect(applyVoiceDictionary("Ask EXAMPLEEDIT tomorrow.", entries)).toBe(
      "Ask ExampleEditor tomorrow."
    );
    expect(applyVoiceDictionary("exampleeditor can review it.", entries)).toBe(
      "ExampleEditor can review it."
    );
  });

  it("does not replace aliases inside another word", () => {
    const entries = [{ term: "Ro", aliases: ["Row"] }];

    expect(applyVoiceDictionary("The brown rowboat", entries)).toBe(
      "The brown rowboat"
    );
  });

  it("supports Unicode names and punctuation", () => {
    const entries = [
      { term: "និទានពន្លឺ", aliases: ["និទានពន្ល"] },
      { term: "Example P. Contact", aliases: ["Example P Contact"] },
    ];

    expect(applyVoiceDictionary("សួស្តី និទានពន្ល!", entries)).toBe(
      "សួស្តី និទានពន្លឺ!"
    );
    expect(applyVoiceDictionary("Ask Example P Contact.", entries)).toBe(
      "Ask Example P. Contact."
    );
  });

  it("treats regex syntax as literal text", () => {
    const entries = [{ term: "C++", aliases: ["C plus plus"] }];

    expect(applyVoiceDictionary("Use C++ or C plus plus.", entries)).toBe(
      "Use C++ or C++."
    );
  });

  it("skips an alias that points to multiple terms", () => {
    const entries = [
      { term: "ExampleEditor", aliases: ["ExampleEdit"] },
      { term: "SampleEditor", aliases: ["ExampleEdit"] },
    ];

    expect(applyVoiceDictionary("Ask ExampleEdit.", entries)).toBe("Ask ExampleEdit.");
  });
});
