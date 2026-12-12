import "server-only";

import { tool } from "ai";
import {
  type ChatChartPayload,
  chartSpecSchema,
  MAX_CHARTS_PER_TURN,
  shapeSize,
} from "./chart-spec";
import { buildChatChart } from "./chat-charts";

/**
 * The coach's `show_chart` tool for one turn. The user comes from the
 * closure, never from the model's input, and a turn shows at most
 * `MAX_CHARTS_PER_TURN` charts. The client gets the whole chart; the model
 * only what kind it was and how many things it shows, so no figure reaches
 * it this way that the snapshot's redaction rules would keep out.
 */
export function chartTool(userId: number, language: "es" | "en") {
  let shown = 0;
  return tool({
    description:
      "Shows the user a chart of their own data under your reply. Use it when a picture answers better than numbers in text, at most twice per reply. You don't see the chart's figures: describe what it shows from the snapshot.",
    inputSchema: chartSpecSchema,
    execute: async (spec): Promise<ChatChartPayload> => {
      shown += 1;
      if (shown > MAX_CHARTS_PER_TURN) {
        return { spec, currency: "", shape: null, unconverted: [], refused: "limit" };
      }
      return buildChatChart(userId, spec, language);
    },
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        kind: output.spec.kind,
        shown: output.shape !== null,
        items: shapeSize(output.shape),
        partial: output.unconverted.length > 0,
        ...(output.refused && { refused: output.refused }),
      },
    }),
  });
}
