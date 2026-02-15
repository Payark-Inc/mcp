import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  JSONRPCMessage,
  JSONRPCMessageSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { SSEStreamingApi } from "hono/streaming";

/**
 * A portable MCP Transport for Hono using SSE.
 */
export class HonoSSETransport implements Transport {
  private _sessionId: string;
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  constructor(
    private _endpoint: string,
    private _writer: SSEStreamingApi,
  ) {
    this._sessionId = crypto.randomUUID();
  }

  public get sessionId(): string {
    return this._sessionId;
  }

  async start(): Promise<void> {
    // Protocol requires sending the endpoint URL as an "endpoint" event
    await this._writer.writeSSE({
      event: "endpoint",
      data: `${this._endpoint}?sessionId=${this._sessionId}`,
    });
  }

  async send(message: JSONRPCMessage): Promise<void> {
    await this._writer.writeSSE({
      event: "message",
      data: JSON.stringify(message),
    });
  }

  async close(): Promise<void> {
    await this._writer.close();
    if (this.onclose) this.onclose();
  }

  /**
   * Handle an incoming message from the client (usually via POST).
   */
  async handlePostMessage(message: unknown): Promise<void> {
    try {
      const parsed = JSONRPCMessageSchema.parse(message);
      if (this.onmessage) {
        this.onmessage(parsed);
      }
    } catch (error: any) {
      if (this.onerror) {
        this.onerror(error);
      }
      throw error;
    }
  }
}
