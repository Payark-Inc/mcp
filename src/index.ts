#!/usr/bin/env bun
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { PayArkMcpServer } from "./server.js";
import { HonoSSETransport } from "./hono-transport.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const app = new Hono();

type SessionContext = {
  transport: HonoSSETransport;
  server: PayArkMcpServer;
};

// Active session contexts by session ID
const sessions = new Map<string, SessionContext>();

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

  // Create an isolated MCP server per SSE session so auth state cannot leak across clients.
  const sessionServer = new PayArkMcpServer();
  sessionServer.authenticate(pat);

  return streamSSE(c, async (stream: any) => {
    const transport = new HonoSSETransport("/messages", stream);
    const sessionId = transport.sessionId;
    sessions.set(sessionId, {
      transport,
      server: sessionServer,
    });

    transport.onclose = () => {
      sessions.delete(sessionId);
    };

    await sessionServer.getTransportHandler().connect(transport);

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
  const session = sessions.get(sessionId || "");

  if (!session) {
    return c.text("Session not found", 404);
  }

  try {
    const message = await c.req.json();
    await session.transport.handlePostMessage(message);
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

// ── Server Execution ─────────────────────────────────────────────────────────

async function main() {
  const isSSE = process.argv.includes("--sse");

  if (isSSE) {
    const port = Number(process.env.PORT) || 3001;
    console.error(`[mcp] Starting PayArk SSE Server on port ${port}...`);
    Bun.serve({
      port,
      fetch: app.fetch,
    });
    console.error(
      `[mcp] PayArk SSE Server running at http://localhost:${port}`,
    );
  } else {
    // Default: Stdio mode
    const mcpServer = new PayArkMcpServer();
    const pat = process.env.PAYARK_PAT;
    if (!pat) {
      console.error(
        "Critical Error: PAYARK_PAT environment variable is not set.",
      );
      console.error(
        "To run in stdio mode (for Claude, Cursor, Gemini), set PAYARK_PAT.",
      );
      console.error("To run in SSE mode, use: bun src/index.ts --sse");
      process.exit(1);
    }

    const transport = new StdioServerTransport();
    mcpServer.authenticate(pat);

    try {
      await mcpServer.getTransportHandler().connect(transport);
      console.error("[mcp] PayArk Stdio Server connected and ready.");
    } catch (err: any) {
      console.error("[mcp] Fatal error during transport connection:", err);
      process.exit(1);
    }
  }
}

// Start the server
main().catch((err) => {
  console.error("[mcp] Unhandled exception in main():", err);
  process.exit(1);
});
