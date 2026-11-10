// Solo lo que usa el worker, para no depender de @types/node.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; windowsHide?: boolean; env?: Record<string, string | undefined> },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function stat(path: string): Promise<{ mtimeMs: number }>
  export function readdir(path: string): Promise<string[]>
}

declare module 'node:os' {
  export function homedir(): string
}
