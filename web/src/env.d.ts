/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ADFS_TOKEN_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
