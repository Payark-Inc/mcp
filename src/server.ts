import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { PayArk } from "@payark/sdk";
import { z } from "zod";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

/**
 * PayArk MCP Server Implementation
 *
 * Provides tools for AI models to interact with Payark payments and projects.
 * Auth is handled via a Personal Access Token (PAT) passed during tool execution
 * or initialized per-connection.
 */
export class PayArkMcpServer {
  private server: Server;
  private sdk: PayArk | null = null;
  private pat: string | null = null;

  constructor() {
    this.server = new Server(
      {
        name: "payark-mcp",
        version: "0.1.0",
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );

    this.setupTools();
  }

  /**
   * Initialize the SDK with a Personal Access Token.
   */
  public authenticate(pat: string) {
    this.pat = pat;
    this.sdk = new PayArk({
      apiKey: pat,
      // Use hosted API by default, or override via env
      baseUrl:
        process.env.PAYARK_API_URL ||
        "https://payark-api.codimo-dev.workers.dev",
    });
  }

  private setupTools() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "list_projects",
          description: "List all Payark projects available to your account.",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "list_payments",
          description: "List recent payments for a specific project.",
          inputSchema: {
            type: "object",
            properties: {
              projectId: {
                type: "string",
                description: "The UUID of the project to list payments for.",
              },
              limit: {
                type: "number",
                description: "Number of payments to return (default 10).",
              },
            },
            required: ["projectId"],
          },
        },
        {
          name: "get_payment",
          description: "Get detailed information about a specific payment.",
          inputSchema: {
            type: "object",
            properties: {
              id: {
                type: "string",
                description: "The unique payment ID (e.g. pay_...).",
              },
            },
            required: ["id"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (!this.sdk) {
        throw new Error("Server not authenticated. Please provide a PAT.");
      }

      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case "list_projects": {
            const projects = await this.sdk.projects.list();
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(projects, null, 2),
                },
              ],
            };
          }

          case "list_payments": {
            const { projectId, limit = 10 } = z
              .object({
                projectId: z.string().uuid(),
                limit: z.number().optional().default(10),
              })
              .parse(args);

            const payments = await this.sdk.payments.list({
              limit,
              projectId,
            });

            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(payments, null, 2),
                },
              ],
            };
          }
          case "get_payment": {
            const { id } = z
              .object({
                id: z.string(),
              })
              .parse(args);

            const payment = await this.sdk.payments.retrieve(id);

            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(payment, null, 2),
                },
              ],
            };
          }

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error: any) {
        return {
          content: [
            {
              type: "text",
              text: `Error: ${error.message}`,
            },
          ],
          isError: true,
        };
      }
    });
  }

  public getTransportHandler() {
    // This will be used by the SSE transport in index.ts
    return this.server;
  }
}
