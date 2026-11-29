import type { OllamaStudioApi } from '@shared/types/ipc';

declare global {
  interface Window {
    ollamaStudio: OllamaStudioApi;
  }
}

export {};
