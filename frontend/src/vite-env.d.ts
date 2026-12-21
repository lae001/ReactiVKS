/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LIVEKIT_URL?: string;
  readonly VITE_LIVEKIT_CONNECT_TIMEOUT_MS?: string;
  /** `mock` (по умолчанию) или `http` – реализация слоя API meeting-service */
  readonly VITE_API_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
