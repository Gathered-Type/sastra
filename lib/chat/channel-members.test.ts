import { describe, expect, it } from "vitest";

import {
  isMemberScopedChannel,
  updateChannelMembers,
  type ChannelMember,
} from "./channel-members";

const tal: ChannelMember = {
  id: "tal",
  name: "Tal",
  image: null,
  role: "admin",
};
const exampleEditor: ChannelMember = {
  id: "exampleEditor",
  name: "ExampleEditor",
  image: null,
  role: "member",
};

describe("channel memberships", () => {
  it("identifies channels backed by explicit channel membership rather than project membership", () => {
    expect(isMemberScopedChannel("direct")).toBe(true);
    expect(isMemberScopedChannel("custom")).toBe(true);
    // A standup conversation belongs to the person answering it.
    expect(isMemberScopedChannel("standup")).toBe(true);
    expect(isMemberScopedChannel("general")).toBe(false);
    expect(isMemberScopedChannel("project")).toBe(false);
  });

  it("adds members once in alphabetical order", () => {
    expect(
      updateChannelMembers([tal], { type: "add", member: exampleEditor }).map(
        (member) => member.id
      )
    ).toEqual(["exampleEditor", "tal"]);
    expect(
      updateChannelMembers([tal], { type: "add", member: tal })
    ).toEqual([tal]);
  });

  it("removes only the selected member", () => {
    expect(
      updateChannelMembers([exampleEditor, tal], {
        type: "remove",
        member: exampleEditor,
      })
    ).toEqual([tal]);
  });
});
