import { describe, expect, it } from "vitest";

import { compareTaskBoardDueDate } from "./board-order";

describe("compareTaskBoardDueDate", () => {
  it("puts the earliest due task first", () => {
    const tasks = [
      { id: "later", dueDate: "2037-11-08" },
      { id: "today", dueDate: "2036-09-23" },
      { id: "middle", dueDate: "2037-01-11" },
    ];

    expect(tasks.sort(compareTaskBoardDueDate).map((task) => task.id)).toEqual([
      "today",
      "middle",
      "later",
    ]);
  });

  it("keeps undated tasks below dated work", () => {
    const tasks = [
      { id: "undated", dueDate: null },
      { id: "dated", dueDate: "2038-02-13" },
    ];

    expect(tasks.sort(compareTaskBoardDueDate).map((task) => task.id)).toEqual([
      "dated",
      "undated",
    ]);
  });

  it("preserves the existing order for equal dates", () => {
    const tasks = [
      { id: "first", dueDate: "2037-01-11" },
      { id: "second", dueDate: "2037-01-11" },
    ];

    expect(tasks.sort(compareTaskBoardDueDate).map((task) => task.id)).toEqual([
      "first",
      "second",
    ]);
  });
});
