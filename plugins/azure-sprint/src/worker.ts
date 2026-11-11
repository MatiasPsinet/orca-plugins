// Worker del plugin: hace las llamadas HTTP a Azure DevOps (los paneles no tienen red) y guarda
// el PAT en secrets (secrets:own). Nunca lee tokens del disco.
import type { OrcaWorkerApi } from 'orca/worker'
import { asResult, AzureClient, failure, loadSprint } from './azure'
import './protocol'

export const TOKEN_KEY = 'azure-pat'

async function client(orca: OrcaWorkerApi): Promise<AzureClient> {
  const token = await orca.secrets.get(TOKEN_KEY)
  if (!token) throw failure('no_token', 'Falta el Personal Access Token de Azure DevOps.')
  return new AzureClient(token)
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('sprint.load', (query) => asResult(async () => loadSprint(await client(orca), query)))

  orca.panels.handle('token.save', ({ token }) =>
    asResult(async () => {
      const value = token.trim()
      if (!value) throw failure('token_invalid', 'Pega un token antes de guardar.')
      // Solo se guarda si Azure lo acepta.
      await new AzureClient(value).me()
      await orca.secrets.set(TOKEN_KEY, value)
      return null
    })
  )

  orca.panels.handle('token.clear', async () => {
    await orca.secrets.delete(TOKEN_KEY)
    return { ok: true as const }
  })
}
