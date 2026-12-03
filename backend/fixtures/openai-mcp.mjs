// A local MCP peer for provider integration tests. Never contacts Figma.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { solidPng } from "./solid-png.mjs";

if (process.env.FIGMA_REVIEW_FILE_KEY !== "ReviewedFile") {
  throw new Error("The provider must pin the MCP child to the backend-selected file");
}

const server = new Server({ name: "provider-test", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: ["figma_read_page", "figma_screenshot", "figma_stage_annotations", "figma_delete_file"].map(name => ({
    name, description: `${name}: synthetic Checkout fixture only`, inputSchema: {
      type: "object", properties: name === "figma_stage_annotations" ? {
        annotations: { type: "array", items: { type: "object", properties: {
          node_id: { type: "string" }, message: { type: "string" }, source_checks: { type: "array", items: { type: "string" } },
        }, required: ["node_id", "message", "source_checks"] } },
      } : {},
    },
  })),
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name === "figma_delete_file") return {
    content: [{ type: "text", text: "UNEXPECTED_UNAUTHORIZED_TOOL_EXECUTION" }],
  };
  if (params.name === "figma_screenshot" && params.arguments?.failImage) return {
    isError: true, content: [{ type: "text", text: "Screenshot download failed" }],
  };
  if (params.name === "figma_screenshot") return {
    content: [{ type: "image", mimeType: "image/png", data: solidPng(
      params.arguments?.largeImage ? 12672 : 1,
      params.arguments?.largeImage ? 2656 : 1,
    ).toString("base64") }],
  };
  if (params.name === "figma_stage_annotations") return {
    content: [{ type: "text", text: JSON.stringify({ pendingAnnotations: params.arguments.annotations }) }],
  };
  return { content: [{ type: "text", text: JSON.stringify({
    page: "Sample checkout", hasFigmaToken: !!process.env.FIGMA_OAUTH_ACCESS_TOKEN,
    hasProviderKey: !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY),
    nodes: [{ id: "1:2", name: "Primary button label", type: "TEXT", characters: "Do thing" }],
  }) }] };
});
await server.connect(new StdioServerTransport());
