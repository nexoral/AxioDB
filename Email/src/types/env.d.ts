interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface ForwardableEmailMessage {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly canBeForwarded?: boolean;
  forward(rcptTo: string): Promise<void>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface Env {
  AI: AiBinding;
  EMAIL_KV: KVNamespace;
  AI_DAILY_LIMIT: string;
  RESEND_DAILY_LIMIT: string;
  DESTINATION_EMAIL: string;
  RESEND_API_KEY: string;
  REPLY_TO_EMAIL?: string;
}
