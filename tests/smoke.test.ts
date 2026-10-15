import { defineSettings } from "@getpaseo/plugin";
import { describe, expect, it } from "vitest";
import { z } from "zod";

describe("toolchain", () => {
  it("loads the shared plugin SDK at runtime", () => {
    const settings = defineSettings({
      id: "smoke",
      scope: "host",
      version: 1,
      schema: z.object({}),
    });
    expect(settings.id).toBe("smoke");
  });
});
