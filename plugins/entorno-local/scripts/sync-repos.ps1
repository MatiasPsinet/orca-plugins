param(
    [Parameter(Mandatory)][string]$Raiz,
    # Nombres de carpeta dentro de $Raiz. Vacío: todos los repos git que haya.
    [string[]]$Repos = @(),
    [switch]$Precheck,
    [switch]$SinEstado,
    # Reemplaza solo los repos revisados dentro del estado-actual.json existente y conserva el resto.
    [switch]$Mezclar
)

# Junta, sin modificar nada, lo que llegó a origin/dev en cada repo y las migraciones
# pendientes en la BD local. Con -Precheck sale 0 solo si hay algo nuevo que avisar.
# Lo usa el plugin Entorno Local (con -SinEstado) y puede usarlo una automatización de Orca.

$root = $Raiz.Trim().Trim('"', "'").TrimEnd('\', '/')
$outDir = Join-Path $root 'Sync'
$statePath = Join-Path $outDir '.estado.json'
New-Item -ItemType Directory -Force $outDir | Out-Null

# El plugin pasa la lista como un solo argumento separado por comas.
$nombres = @($Repos | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($nombres.Count -eq 0) {
    $nombres = @(Get-ChildItem $root -Directory | Where-Object { Test-Path (Join-Path $_.FullName '.git') } | ForEach-Object Name)
}

function Get-SubDir([string]$repoPath, [string]$name) {
    (Get-ChildItem $repoPath -Directory -ErrorAction SilentlyContinue | Where-Object Name -eq $name | Select-Object -First 1).Name
}

# Un backend con BD propia tiene infrastructure/Migrations y presentation (startup).
# Ojo: no llamar $repos a esto; PowerShell no distingue mayúsculas y pisaría el parámetro [string[]].
$lista = foreach ($n in $nombres) {
    $p = Join-Path $root $n
    if (-not (Test-Path (Join-Path $p '.git'))) { continue }
    $infra = Get-SubDir $p 'infrastructure'
    $conBd = $infra -and (Test-Path (Join-Path (Join-Path $p $infra) 'Migrations'))
    [pscustomobject]@{
        name  = $n
        infra = $(if ($conBd) { $infra } else { $null })
        pres  = (Get-SubDir $p 'presentation')
    }
}

function Get-Kind([string]$file) {
    $leaf = Split-Path $file -Leaf
    if ($file -match '/Migrations/' -and $file -match '\.cs$' -and $file -notmatch '\.Designer\.cs$|ModelSnapshot\.cs$') { return 'migracion' }
    if ($leaf -in 'package.json', 'package-lock.json') { return 'paquetes-npm' }
    if ($leaf -like '*.csproj' -or $leaf -eq 'Directory.Packages.props') { return 'paquetes-dotnet' }
    if ($leaf -like 'appsettings*.json') { return 'configuracion' }
    return $null
}

function Get-Lines($value) { @($value | Where-Object { $_ -and "$_".Trim() }) }

$result = [ordered]@{ generado = (Get-Date).ToString('yyyy-MM-dd HH:mm'); repos = @() }

foreach ($r in $lista) {
    $p = Join-Path $root $r.name
    $info = [ordered]@{ repo = $r.name }

    git -C $p fetch origin dev --quiet 2>&1 | Out-Null
    $info.fetchOk = ($LASTEXITCODE -eq 0)
    $info.rama = (git -C $p branch --show-current)
    # "XY ruta" o "R  vieja -> nueva"; se guarda la ruta actual, relativa al repo como la da git diff.
    $modificados = @(Get-Lines (git -C $p status --porcelain) | ForEach-Object { ($_.Substring(3) -split ' -> ')[-1].Trim('"') })
    $info.cambiosSinCommit = $modificados.Count
    $info.archivosModificados = $modificados

    # Un repo sin rama dev (otra convención, o recién creado) solo informa rama y cambios.
    git -C $p rev-parse --verify --quiet origin/dev 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        $info.sinDev = $true
        $result.repos += $info
        continue
    }
    $info.origenDev = (git -C $p rev-parse origin/dev 2>$null)
    $info.devLocalAtrasado = [int](git -C $p rev-list --count dev..origin/dev 2>$null)
    $info.commitsNuevos = Get-Lines (git -C $p log --format='%h|%ad|%an|%s' --date=short -n 60 dev..origin/dev 2>$null)

    $incoming = Get-Lines (git -C $p diff --name-only dev...origin/dev 2>$null)
    # Todo lo que trae el pull: si choca con algo modificado en local, el panel no ofrece traer dev.
    $info.archivosEntrantes = @($incoming)
    $info.archivosQueRequierenAccion = @($incoming | ForEach-Object {
            $k = Get-Kind $_
            if ($k) { [ordered]@{ tipo = $k; archivo = $_ } }
        })

    if ($info.rama -and $info.rama -ne 'dev') {
        $info.ramaAtrasadaRespectoDev = [int](git -C $p rev-list --count HEAD..origin/dev 2>$null)
        $mt = Get-Lines (git -C $p merge-tree --write-tree --name-only HEAD origin/dev 2>&1)
        $info.ramaConConflictos = ($LASTEXITCODE -eq 1)
        $conflicts = @()
        if ($info.ramaConConflictos) {
            $all = @(git -C $p merge-tree --write-tree --name-only HEAD origin/dev 2>&1)
            for ($i = 1; $i -lt $all.Count -and $all[$i].Trim(); $i++) { $conflicts += $all[$i] }
        }
        $info.archivosEnConflicto = $conflicts
        $info.migracionesDeMiRama = @(Get-Lines (git -C $p diff --name-only origin/dev...HEAD 2>$null) | Where-Object { (Get-Kind $_) -eq 'migracion' })
        $info.migracionesNuevasEnDev = @(Get-Lines (git -C $p diff --name-only HEAD...origin/dev 2>$null) | Where-Object { (Get-Kind $_) -eq 'migracion' })
    }

    if ($r.infra -and $r.pres) {
        Push-Location $p
        $raw = @(dotnet ef migrations list --no-build --json --project $r.infra --startup-project $r.pres 2>&1 | ForEach-Object { "$_" })
        $efOk = ($LASTEXITCODE -eq 0)
        Pop-Location
        $start = [Array]::FindIndex([string[]]$raw, [Predicate[string]] { param($l) $l.TrimStart().StartsWith('[') })
        if ($efOk -and $start -ge 0) {
            $migs = ($raw[$start..($raw.Count - 1)] -join "`n") | ConvertFrom-Json
            $info.bdLeida = $true
            $info.migracionesPendientesEnBd = @($migs | Where-Object { -not $_.applied } | ForEach-Object { $_.id })
            $info.comandoAplicar = "cd $p; dotnet ef database update --project $($r.infra) --startup-project $($r.pres)"
        }
        else {
            $info.bdLeida = $false
            $info.errorBd = (($raw | Select-Object -Last 5) -join ' | ')
        }
    }

    $result.repos += $info
}

$previous = @{}
if (Test-Path $statePath) {
    (Get-Content $statePath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $previous[$_.Name] = $_.Value }
}

$hayNovedades = $false
$newState = [ordered]@{}
foreach ($info in $result.repos) {
    $pending = @($info.migracionesPendientesEnBd)
    $newState[$info.repo] = [ordered]@{ origenDev = $info.origenDev; pendientes = $pending }
    $prev = $previous[$info.repo]
    $atrasado = ($info.devLocalAtrasado -gt 0) -or ($info.ramaAtrasadaRespectoDev -gt 0)
    if ($atrasado -and (-not $prev -or $prev.origenDev -ne $info.origenDev)) { $hayNovedades = $true }
    $prevPending = if ($prev) { @($prev.pendientes) } else { @() }
    if ($pending | Where-Object { $_ -and $_ -notin $prevPending }) { $hayNovedades = $true }
}
$result.hayNovedades = $hayNovedades

$actualPath = Join-Path $outDir 'estado-actual.json'
if ($Mezclar -and (Test-Path $actualPath)) {
    $anterior = Get-Content $actualPath -Raw | ConvertFrom-Json
    $nuevos = @{}
    foreach ($info in $result.repos) { $nuevos[$info.repo] = $info }
    $mezcla = @(foreach ($viejo in @($anterior.repos)) {
            if ($nuevos.ContainsKey($viejo.repo)) { $nuevos[$viejo.repo]; $nuevos.Remove($viejo.repo) } else { $viejo }
        })
    $mezcla += @($result.repos | Where-Object { $nuevos.ContainsKey($_.repo) })
    # La fecha sigue siendo la de la última revisión completa: el resto de los repos no se miró.
    $result.generado = $anterior.generado
    $result.repos = $mezcla
    $result.hayNovedades = $hayNovedades -or [bool]$anterior.hayNovedades
}

# El panel del plugin actualiza la vista sin marcar las novedades como avisadas.
if (-not $SinEstado) { $newState | ConvertTo-Json -Depth 5 | Set-Content $statePath -Encoding utf8 }
$result | ConvertTo-Json -Depth 6 | Set-Content $actualPath -Encoding utf8

if ($Precheck) {
    if ($hayNovedades) { exit 0 } else { exit 1 }
}
$result | ConvertTo-Json -Depth 6
# Sin esto pwsh -File sale con el $LASTEXITCODE del último git o dotnet ef, y un repo sin dev o
# una BD apagada hacen parecer que falló todo. Los problemas de cada repo ya van en el JSON.
exit 0
