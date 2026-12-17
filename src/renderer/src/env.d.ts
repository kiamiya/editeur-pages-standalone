import type { EditorApi } from '@shared/api'

declare global {
  interface Window {
    api: EditorApi & { pathForFile(f: File): string; openExternal(url: string): Promise<void> }
  }
}
export {}
