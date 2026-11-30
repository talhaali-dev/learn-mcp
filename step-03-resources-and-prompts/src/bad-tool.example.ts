import { z } from "zod";

// Deliberate anti-example for tool-design-comparison.md. Do not register this tool.
export const badNoteTool = {
  name: "do_thing",
  inputSchema: z.object({ action: z.string(), payload: z.unknown() }),
};
