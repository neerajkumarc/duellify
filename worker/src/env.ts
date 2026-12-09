export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  DUEL_ROOM: DurableObjectNamespace;
  PRESENCE_HUB: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
  AUTH_SECRET: string;
  GROQ_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  QUIZ_BACKEND_URL?: string;
  CORS_ORIGIN?: string;
  ALLOW_LEGACY_CLAIM?: string;
}
