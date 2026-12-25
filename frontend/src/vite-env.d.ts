/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** 앱 빌드 시각·커밋·빌드 번호 — vite.config.ts 가 tauri.conf.json 버전, GITHUB_SHA, GITHUB_RUN_NUMBER 로 채운다 */
  readonly VITE_APP_VERSION?: string;
  readonly VITE_APP_COMMIT?: string;
  /** Android APK 빌드 번호(GITHUB_RUN_NUMBER). 릴리스 태그 v1.0.4-b12 의 b12 와 맞춰 본다. 로컬 빌드는 빈 값 */
  readonly VITE_APP_BUILD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
