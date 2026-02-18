import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { PayArk, PayArkError } from "@payark/sdk";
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
          description: "List all PayArk projects associated with your account.",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "list_payments",
          description:
            "Retrieve a list of recent payments for a specific project.",
          inputSchema: {
            type: "object",
            properties: {
              projectId: {
                type: "string",
                description: "The UUID of the project.",
              },
              limit: {
                type: "number",
                description:
                  "Max number of payments to return (1-100, default 10).",
              },
            },
            required: ["projectId"],
          },
        },
        {
          name: "get_payment",
          description:
            "Get detailed status and info for a specific payment ID.",
          inputSchema: {
            type: "object",
            properties: {
              id: {
                type: "string",
                description: "The payment ID (e.g. pay_...).",
              },
            },
            required: ["id"],
          },
        },
        {
          name: "create_payment_link",
          description: "Generate a hosted checkout link for a customer.",
          inputSchema: {
            type: "object",
            properties: {
              amount: {
                type: "number",
                description: "The amount in NPR.",
              },
              provider: {
                type: "string",
                enum: ["esewa", "khalti"],
                description: "The payment provider to use.",
              },
              returnUrl: {
                type: "string",
                description: "URL to redirect to after successful payment.",
              },
              projectId: {
                type: "string",
                description:
                  "The project UUID to create the payment for. If not provided, the default project is used.",
              },
            },
            required: ["amount", "provider", "returnUrl"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (!this.sdk) {
        return {
          content: [
            {
              type: "text",
              text: "Error: SDK not authenticated. Please provide a PAYARK_PAT.",
            },
          ],
          isError: true,
        };
      }

      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case "list_projects": {
            const projects = await this.sdk.projects.list();
            return {
              content: [
                { type: "text", text: JSON.stringify(projects, null, 2) },
              ],
            };
          }

          case "list_payments": {
            const { projectId, limit } = z
              .object({
                projectId: z.string().uuid(),
                limit: z.number().min(1).max(100).optional().default(10),
              })
              .parse(args);

            const payments = await this.sdk.payments.list({ projectId, limit });
            return {
              content: [
                { type: "text", text: JSON.stringify(payments, null, 2) },
              ],
            };
          }

          case "get_payment": {
            const { id } = z
              .object({
                id: z.string().startsWith("pay_"),
              })
              .parse(args);

            const payment = await this.sdk.payments.retrieve(id);
            return {
              content: [
                { type: "text", text: JSON.stringify(payment, null, 2) },
              ],
            };
          }

          case "create_payment_link": {
            const params = z
              .object({
                amount: z.number().positive(),
                provider: z.enum(["esewa", "khalti"]),
                returnUrl: z.string().url(),
                projectId: z.string().uuid().optional(),
              })
              .parse(args);

            // Note: The SDK currently uses the project associated with the API key.
            // If the user wants to target a specific project, we might need to
            // set different headers, but typically PATs have a scope or we use
            // the projectId in the URL if the API supports it.
            const session = await this.sdk.checkout.create(params as any);
            return {
              content: [
                {
                  type: "text",
                  text: `Checkout link created successfully!\n\nID: ${session.id}\nURL: ${session.checkout_url}`,
                },
              ],
            };
          }

          default:
            return {
              content: [
                { type: "text", text: `Error: Unknown tool "${name}"` },
              ],
              isError: true,
            };
        }
      } catch (error: any) {
        let errorMessage = error.message;

        if (error instanceof PayArkError) {
          errorMessage = `PayArk API Error (${error.code}): ${error.message}`;
        } else if (error instanceof z.ZodError) {
          errorMessage = `Validation Error: ${error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join(", ")}`;
        }

        return {
          content: [{ type: "text", text: errorMessage }],
          isError: true,
        };
      }
    });
  }

  public getTransportHandler() {
    return this.server;
  }
}
