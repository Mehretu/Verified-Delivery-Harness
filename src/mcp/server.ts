import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { FrontDoorController } from "../controllers/frontdoor.controller.js";
import {
  DeliverInputSchema,
  OrderStatusInputSchema,
  SubmitOrderInputSchema,
} from "../schemas/contract.schema.js";

function toToolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

export function createFrontDoorMcpServer(controller: FrontDoorController): McpServer {
  const server = new McpServer({
    name: "verified-delivery-harness",
    version: "0.1.0",
  });

  server.registerTool(
    "describe",
    {
      description: "Describe this Factory contract v1 delivery harness.",
      inputSchema: {},
    },
    async () => toToolResult(controller.describe())
  );

  server.registerTool(
    "submit_order",
    {
      description: "Accept a new_product or change order asynchronously.",
      inputSchema: SubmitOrderInputSchema.shape,
    },
    async (args) => toToolResult(controller.submitOrder(args))
  );

  server.registerTool(
    "order_status",
    {
      description: "Return current lifecycle state of an order.",
      inputSchema: OrderStatusInputSchema.shape,
    },
    async (args) => toToolResult(controller.orderStatus(args))
  );

  server.registerTool(
    "deliver",
    {
      description: "Deliver an incoming event or ticket to the live product.",
      inputSchema: DeliverInputSchema.shape,
    },
    async (args) => toToolResult(await controller.deliver(args))
  );

  return server;
}
