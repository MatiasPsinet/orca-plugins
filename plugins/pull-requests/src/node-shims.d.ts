// Solo lo que usa el worker, para no depender de @types/node.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; windowsHide?: boolean; env?: Record<string, string | undefined> },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): { stdin: { end(datos: string): void } | null }
}

declare module 'node:os' {
  export function homedir(): string
}
