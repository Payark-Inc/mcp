import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { PayArkMcpServer } from "./server.js";
import { HonoSSETransport } from "./hono-transport.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const app = new Hono();
const mcpServer = new PayArkMcpServer();

// Active transports by session ID
const sessions = new Map<string, HonoSSETransport>();

/**
 * SSE Endpoint: Setup connection and return session ID + message endpoint.
 *
 * Requirements:
 * 1. Authorization header with "Bearer pat_..."
 * OR
 * 2. ?pat=pat_... query parameter
 */
app.get("/sse", async (c: any) => {
  const authHeader = c.req.header("Authorization");
  const pat = authHeader?.startsWith("Bearer ")
    ? authHeader.substring(7)
    : c.req.query("pat");

  if (!pat) {
    return c.json({ error: "Missing Personal Access Token (PAT)" }, 401);
  }

  // Initialize server logic with this PAT (simplified: one per server instance for now,
  // or we could make it per session)
  mcpServer.authenticate(pat);

  return streamSSE(c, async (stream: any) => {
    const transport = new HonoSSETransport("/messages", stream);
    const sessionId = transport.sessionId;
    sessions.set(sessionId, transport);

    transport.onclose = () => {
      sessions.delete(sessionId);
    };

    await mcpServer.getTransportHandler().connect(transport);

    console.error(`[mcp] New session started: ${sessionId}`);

    // Wait until stream is closed
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      // streamSSE in hono-standard doesn't have aborted flag easily accessible?
      // Actually, stream is a SSEWriter which has 'stream' property but it's internal.
      // Hono documentation says we can check 'c.req.raw.signal.aborted'
      if (c.req.raw.signal.aborted) {
        await transport.close();
        break;
      }
    }
  });
});

/**
 * Message Endpoint: Client POSTs JSON-RPC messages here.
 */
app.post("/messages", async (c: any) => {
  const sessionId = c.req.query("sessionId");
  const transport = sessions.get(sessionId || "");

  if (!transport) {
    return c.text("Session not found", 404);
  }

  try {
    const message = await c.req.json();
    await transport.handlePostMessage(message);
    return c.text("accepted");
  } catch (err: any) {
    console.error(`[mcp] Error handling message: ${err.message}`);
    return c.text(err.message, 400);
  }
});

// Root endpoint for status
app.get("/", (c) => {
  return c.json({
    name: "PayArk MCP Server",
    status: "online",
    transport: "sse",
    sessions: sessions.size,
  });
});

// ── Stdio Support ────────────────────────────────────────────────────────────
// If PAYARK_PAT is set in the environment, we assume the server is being run
// in stdio mode (e.g., via Claude Desktop, Cursor, or CLI).
if (process.env.PAYARK_PAT) {
  const transport = new StdioServerTransport();
  mcpServer.authenticate(process.env.PAYARK_PAT);
  mcpServer
    .getTransportHandler()
    .connect(transport)
    .then(() => {
      console.error("[mcp] PayArk Server running on stdio");
    })
    .catch((err: any) => {
      console.error("[mcp] Failed to start stdio transport:", err);
    });
} else {
  // Otherwise, start the Hono web server (SSE mode)
  const port = Number(process.env.PORT) || 3001;
  Bun.serve({
    port,
    fetch: app.fetch,
  });
  console.error(
    `[mcp] PayArk Server running on http://localhost:${port} (SSE)`,
  );
}
