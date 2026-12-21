import { describe, expect, it } from "vitest";
import { assignableRoles, can } from "./permissions";
import { describeAudit } from "./format";

describe("permissions mirror", () => {
  it("matches the API hierarchy", () => {
    expect(can("viewer", "tasks:write")).toBe(false);
    expect(can("member", "tasks:write")).toBe(true);
    expect(can("member", "projects:write")).toBe(false);
    expect(can("admin", "org:update")).toBe(false);
    expect(can("owner", "org:update")).toBe(true);
    expect(can(undefined, "tasks:write")).toBe(false);
  });

  it("limits role assignment to roles below the actor", () => {
    expect(assignableRoles("admin", "member")).toEqual(["viewer", "member"]);
    expect(assignableRoles("admin", "admin")).toEqual([]);
    expect(assignableRoles("member", "viewer")).toEqual([]);
    expect(assignableRoles("owner", "admin")).toHaveLength(4);
  });
});

describe("describeAudit", () => {
  it("renders field changes compactly", () => {
    expect(describeAudit({ status: { from: "todo", to: "done" }, assigneeId: { from: null, to: "u1" } })).toBe(
      "status: todo → done · assigneeId: – → u1",
    );
  });
});
