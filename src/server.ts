import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { PayArk, PayArkError } from "@payark/sdk";
import { Schema } from "effect";
import * as JSONSchema from "@effect/schema/JSONSchema";
import * as S from "@payark/sdk-effect/schemas";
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
          inputSchema: JSONSchema.make(S.ListPaymentsParams as any) as any,
        },
        {
          name: "get_payment",
          description:
            "Get detailed status and info for a specific payment ID.",
          inputSchema: JSONSchema.make(
            Schema.Struct({ id: S.PaymentId }) as any,
          ) as any,
        },
        {
          name: "create_payment_link",
          description: "Generate a hosted checkout link for a customer.",
          inputSchema: JSONSchema.make(S.CreateCheckoutParams as any) as any,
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
            const params = Schema.decodeUnknownSync(S.ListPaymentsParams)(args);
            const payments = await this.sdk.payments.list(params as any);
            return {
              content: [
                { type: "text", text: JSON.stringify(payments, null, 2) },
              ],
            };
          }

          case "get_payment": {
            const { id } = Schema.decodeUnknownSync(
              Schema.Struct({ id: S.PaymentId }),
            )(args);
            const payment = await this.sdk.payments.retrieve(id);
            return {
              content: [
                { type: "text", text: JSON.stringify(payment, null, 2) },
              ],
            };
          }

          case "create_payment_link": {
            const params = Schema.decodeUnknownSync(S.CreateCheckoutParams)(
              args,
            );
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
        } else if (error._tag === "ParseError") {
          errorMessage = `Validation Error: ${error.message}`;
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
