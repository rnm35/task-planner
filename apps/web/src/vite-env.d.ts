/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API base URL including the version prefix. Defaults to "/api/v1" (same origin, proxied). */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
