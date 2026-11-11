// Formulario del Personal Access Token. Lo muestra el panel cuando falta; el token es uno solo y lo guarda
// el worker (`token.save`), así que sirve para las dos secciones (PRs y sprint).
import { atom, Button, Callout, Input, plugin, read, Row, set, Stack, Text, type HostError } from 'orca'
import './protocol'

const TIMEOUT_MS = 60_000

const draft = atom<string>('')
const saving = atom<boolean>(false)
const problem = atom<string>('')

async function save(onSaved: () => unknown): Promise<void> {
  const token = read(draft).trim()
  if (!token) {
    set(problem, 'Pega un token antes de guardar.')
    return
  }
  set(saving, true)
  set(problem, '')
  try {
    const result = await plugin.request('token.save', { token }, { timeoutMs: TIMEOUT_MS })
    if (result.ok) {
      set(draft, '')
      await onSaved()
    } else {
      set(problem, result.code === 'token_invalid' ? 'Azure rechazó el token: es inválido o está vencido.' : result.message)
    }
  } catch (error) {
    set(problem, (error as HostError).message || 'No se pudo guardar.')
  } finally {
    set(saving, false)
  }
}

/** Borra el token guardado (de las dos secciones). */
export async function clearToken(): Promise<void> {
  set(problem, '')
  await plugin.request('token.clear', {})
}

export function TokenForm({ invalid, onSaved, onCleared }: { invalid: boolean; onSaved: () => unknown; onCleared: () => unknown }) {
  const busy = read(saving)
  const error = read(problem)
  return (
    <Stack gap="sm">
      {invalid ? (
        <Callout tone="danger" icon="error" title="Token inválido o vencido">
          Azure DevOps rechazó el Personal Access Token guardado. Pega uno nuevo; tus filtros se mantienen.
        </Callout>
      ) : (
        <Callout tone="accent" icon="info" title="Conecta Azure DevOps">
          Pega un Personal Access Token con permisos Work Items → Read y Code → Read. Sirve para tus PR y
          el sprint, y se guarda cifrado en Orca.
        </Callout>
      )}
      <Input
        label="Personal Access Token"
        type="password"
        placeholder="Pega aquí el PAT"
        value={read(draft)}
        invalid={error !== ''}
        disabled={busy}
        onChange={(value) => set(draft, value)}
        onSubmit={() => void save(onSaved)}
      />
      {error ? <Text tone="danger" size="sm">{error}</Text> : null}
      <Row gap="xs">
        <Button tone="accent" icon="check" disabled={busy} onPress={() => save(onSaved)}>
          {busy ? 'Validando…' : 'Guardar token'}
        </Button>
        {invalid ? (
          <Button
            variant="ghost"
            tone="danger"
            icon="delete"
            disabled={busy}
            onPress={async () => {
              await clearToken()
              await onCleared()
            }}
          >
            Borrar token
          </Button>
        ) : null}
      </Row>
    </Stack>
  )
}
