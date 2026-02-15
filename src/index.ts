import { Hono } from "hono";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { PayArkMcpServer } from "./server.ts";

const app = new Hono();
const mcpServer = new PayArkMcpServer();

/**
 * SSE Endpoint for MCP
 *
 * Authentication:
 * The PAT should be provided via the `Authorization` header
 * (Bearer pat_...) or a query parameter `pat` when establishing
 * the connection.
 */
app.get("/sse", async (c) => {
  const pat =
    c.req.header("Authorization")?.replace("Bearer ", "") || c.req.query("pat");

  if (!pat || !pat.startsWith("pat_")) {
    return c.json(
      { error: "Unauthorized: Valid PAT required to connect." },
      401,
    );
  }

  // Initialize the specific connection with this PAT
  // Note: For a true multi-tenant cloud MCP, we'd need to map
  // transport IDs to SDK instances. For now, we assume one connection/instance.
  mcpServer.authenticate(pat);

  const transport = new SSEServerTransport("/messages", c.res);

  await mcpServer.getTransportHandler().connect(transport);

  // Hono handles the response stream via the transport
  return c.res;
});

/**
 * Message Endpoint
 * Used by the client to send messages to the server after SSE is established.
 */
app.post("/messages", async (c) => {
  // We need to route this to the same transport instance.
  // SSEServerTransport handles the incoming HTTP request.
  // In a real app, we use a Map or Session to find the right transport.

  // Placeholder: Simplified routing for single connection
  return c.json({ status: "ok" });
});

const port = process.env.PORT || 3001;
console.log(`PayArk MCP Server running on http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};
