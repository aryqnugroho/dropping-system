<#
.SYNOPSIS
Menjalankan simulasi end-to-end KRTI LELA:
- Mode 'live' (default jika bridge & viewer ada): ArduPlane 4.7.x SITL + Mission Upload + Bridge + Three.js 3D Viewer
- Mode 'replay': Bridge REPLAY (.tlog) + Three.js 3D Viewer tanpa SITL
- Mode 'sitl' (atau -SitlOnly): ArduPlane 4.7.x SITL + Mission Upload saja (untuk Mission Planner)
#>
[CmdletBinding()]
param(
    [ValidateSet("auto", "live", "replay", "sitl")]
    [string]$Mode = "auto",
    [switch]$SitlOnly,
    [string]$Tlog = "",
    [double]$WindSpeed = -1,
    [double]$WindDir = -1,
    [double]$WindTurb = -1,
    [int]$Speedup = 1,
    [double]$HomeLat = -7.6181431,
    [double]$HomeLon = 112.8460063,
    [double]$HomeAlt = 15.0,
    [double]$HomeHeading = 10.0,
    [switch]$NoWipe,
    [bool]$UploadMission = $false,
    [switch]$ArmAuto
)

$ErrorActionPreference = "Stop"

$RepoRoot = $PSScriptRoot
$SitlDir = Join-Path $RepoRoot "sitl"
$BinExe = Join-Path $SitlDir "bin\ArduPlane.exe"
$RuntimeDir = Join-Path $SitlDir "runtime"
$ScriptsDir = Join-Path $RuntimeDir "scripts"
$ModulesDir = Join-Path $ScriptsDir "modules"
$LuaSrcDir = Join-Path $RepoRoot "lua"
$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
$BridgeScript = Join-Path $RepoRoot "bridge\server.py"
$ViewerDir = Join-Path $RepoRoot "viewer"
$ViewerPkg = Join-Path $ViewerDir "package.json"
$ViewerViteBin = Join-Path $ViewerDir "node_modules\.bin\vite.cmd"

if (-not (Test-Path $VenvPython)) {
    throw "Python venv tidak ditemukan di $VenvPython"
}

$HasViewer = (Test-Path $BridgeScript) -and (Test-Path $ViewerPkg)
if ($SitlOnly) {
    $ResolvedMode = "sitl"
} elseif ($Mode -eq "auto") {
    $ResolvedMode = if ($HasViewer) { "live" } else { "sitl" }
} else {
    $ResolvedMode = $Mode
}

function Ensure-ViewerDeps {
    if ($null -eq (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw "Node.js / npm.cmd tidak ditemukan di PATH. Pasang Node.js LTS (>= 20) terlebih dahulu."
    }
    if (-not (Test-Path $ViewerViteBin)) {
        Write-Host "[INFO] Dependensi Viewer 3D belum terpasang di viewer\node_modules. Menjalankan npm install..." -ForegroundColor Yellow
        Push-Location $ViewerDir
        try {
            & npm.cmd install
            if ($LASTEXITCODE -ne 0) {
                throw "npm install di viewer gagal (exit code $LASTEXITCODE)."
            }
        }
        finally {
            Pop-Location
        }
        if (-not (Test-Path $ViewerViteBin)) {
            throw "Vite masih belum ditemukan di $ViewerViteBin setelah npm install."
        }
    }
}

function Wait-LocalService {
    param(
        [string]$Name,
        [int]$Port,
        [System.Diagnostics.Process]$Process,
        [int]$TimeoutSec = 15
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $Process.Refresh()
        if ($Process.HasExited) {
            throw "$Name berhenti lebih awal (exit code $($Process.ExitCode)). Jalankan manual di folder viewer/ atau cek log untuk detail error."
        }
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $ar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
            if ($ar.AsyncWaitHandle.WaitOne(200, $false) -and $client.Connected) {
                $client.EndConnect($ar)
                return
            }
        }
        catch {
        }
        finally {
            $client.Close()
        }
        Start-Sleep -Milliseconds 250
    }
    throw "$Name belum aktif di http://127.0.0.1:$Port setelah ${TimeoutSec}s."
}

$ChildProcs = @()
try {
    if ($ResolvedMode -eq "replay") {
        $BridgeArgs = @($BridgeScript, "--mode", "replay")
        if ($Tlog -ne "") {
            $BridgeArgs += @("--tlog", $Tlog)
        }
        Write-Host "============================================================" -ForegroundColor Cyan
        Write-Host "  KRTI LELA - Mode REPLAY (.tlog) + 3D Viewer" -ForegroundColor Cyan
        Write-Host "============================================================" -ForegroundColor Cyan
        Write-Host "Bridge WS : ws://127.0.0.1:8765/ws"
        Write-Host "Viewer 3D : http://127.0.0.1:5173"
        Write-Host "Tekan Ctrl+C untuk berhenti."
        Write-Host "============================================================" -ForegroundColor Cyan

        Ensure-ViewerDeps
        $BridgeProc = Start-Process -FilePath $VenvPython -ArgumentList $BridgeArgs -WorkingDirectory $RepoRoot -PassThru
        $ChildProcs += $BridgeProc
        $ViewerProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev") -WorkingDirectory $ViewerDir -PassThru
        $ChildProcs += $ViewerProc
        Wait-LocalService -Name "Bridge WebSocket" -Port 8765 -Process $BridgeProc -TimeoutSec 15
        Wait-LocalService -Name "Viewer 3D (Vite)" -Port 5173 -Process $ViewerProc -TimeoutSec 15
        Write-Host "[OK] Bridge WebSocket (8765) & Viewer 3D siap diakses di http://127.0.0.1:5173" -ForegroundColor Green
        Wait-Process -Id $BridgeProc.Id
        return
    }

    # Mode LIVE atau SITL: pastikan binary SITL 4.7.x tersedia
    if (-not (Test-Path $BinExe)) {
        Write-Host "[INFO] ArduPlane.exe belum ada. Menjalankan sitl/setup_sitl.ps1..." -ForegroundColor Yellow
        & (Join-Path $SitlDir "setup_sitl.ps1")
    }

    New-Item -ItemType Directory -Force -Path $RuntimeDir, $ScriptsDir, $ModulesDir | Out-Null

    # Sinkronkan skrip Lua ke sitl/runtime/scripts/
    if (Test-Path $LuaSrcDir) {
        Get-ChildItem -Path $LuaSrcDir -Filter "*.lua" -File | ForEach-Object {
            Copy-Item -Force $_.FullName (Join-Path $ScriptsDir $_.Name)
        }
        $LuaModulesSrc = Join-Path $LuaSrcDir "modules"
        if (Test-Path $LuaModulesSrc) {
            Get-ChildItem -Path $LuaModulesSrc -Filter "*.lua" -File | ForEach-Object {
                Copy-Item -Force $_.FullName (Join-Path $ModulesDir $_.Name)
            }
        }
    }

    # Argumen --defaults (path relatif forward-slash untuk Cygwin)
    $DefaultsList = @("../plane_base.parm", "../lela_drop.parm")
    $OverridePath = Join-Path $RuntimeDir "override.parm"
    $OverrideLines = @()
    if ($WindSpeed -ge 0) { $OverrideLines += "SIM_WIND_SPD    $WindSpeed" }
    if ($WindDir -ge 0)   { $OverrideLines += "SIM_WIND_DIR    $WindDir" }
    if ($WindTurb -ge 0)  { $OverrideLines += "SIM_WIND_TURB   $WindTurb" }

    if ($OverrideLines.Count -gt 0) {
        Set-Content -Path $OverridePath -Value ($OverrideLines -join "`r`n") -Encoding Ascii
        $DefaultsList += "override.parm"
    } elseif (Test-Path $OverridePath) {
        Remove-Item $OverridePath -Force
    }

    $HomeArg = ("{0:F7},{1:F7},{2:F1},{3:F1}" -f $HomeLat, $HomeLon, $HomeAlt, $HomeHeading)
    $SitlArgs = @(
        "--model", "plane",
        "--speedup", "$Speedup",
        "--home", $HomeArg,
        "--defaults", ($DefaultsList -join ","),
        "--serial0", "udpclient:127.0.0.1:14550",
        "--serial1", "udpclient:127.0.0.1:14551",
        "--serial2", "tcp:5762"
    )
    if (-not $NoWipe) {
        $SitlArgs = @("--wipe") + $SitlArgs
    }

    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  KRTI LELA - Simulasi ArduPlane 4.7.x SITL ($ResolvedMode)" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "Home      : $HomeLat, $HomeLon, $HomeAlt m MSL, Heading $HomeHeading deg"
    Write-Host "Output 0  : UDP 127.0.0.1:14550 -> Mission Planner (Windows)"
    Write-Host "Output 1  : UDP 127.0.0.1:14551 -> Web Viewer Bridge"
    Write-Host "Output 2  : TCP 127.0.0.1:5762  -> Upload Misi & Skrip Kontrol"
    if ($ResolvedMode -eq "live") {
        Write-Host "Viewer 3D : http://127.0.0.1:5173" -ForegroundColor Green
    }
    Write-Host ""
    Write-Host "Alur Penggunaan (Stay di Awal / Mission Planner + Web 3D):" -ForegroundColor Yellow
    Write-Host "  1. SITL idle di Home (disarmed), siap menerima waypoint dari Mission Planner."
    Write-Host "  2. Buka Mission Planner -> pilih 'UDP' -> Connect -> Port '14550'."
    Write-Host "  3. Buat waypoint sendiri di tab Plan -> klik 'Write WPs' (otomatis terbaca Web)."
    if ($ResolvedMode -eq "live") {
        Write-Host "  4. Buka http://127.0.0.1:5173 -> masukkan Lat/Lon Target Drop -> klik 'Set Target Drop'."
    }
    Write-Host "  5. Jalankan Arm & AUTO Takeoff langsung dari Mission Planner."
    Write-Host "============================================================" -ForegroundColor Cyan

    $SitlProc = Start-Process -FilePath $BinExe -ArgumentList $SitlArgs -WorkingDirectory $RuntimeDir -PassThru
    $ChildProcs += $SitlProc
    Write-Host "[OK] ArduPlane SITL berjalan (PID: $($SitlProc.Id))." -ForegroundColor Green

    if ($ResolvedMode -eq "live") {
        Ensure-ViewerDeps
        $BridgeProc = Start-Process -FilePath $VenvPython -ArgumentList @($BridgeScript, "--mode", "live", "--mavlink", "udpin:127.0.0.1:14551") -WorkingDirectory $RepoRoot -PassThru
        $ChildProcs += $BridgeProc
        $ViewerProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev") -WorkingDirectory $ViewerDir -PassThru
        $ChildProcs += $ViewerProc
        Wait-LocalService -Name "Bridge WebSocket" -Port 8765 -Process $BridgeProc -TimeoutSec 15
        Wait-LocalService -Name "Viewer 3D (Vite)" -Port 5173 -Process $ViewerProc -TimeoutSec 15
        Write-Host "[OK] Bridge WebSocket (8765) & Viewer 3D siap diakses di http://127.0.0.1:5173" -ForegroundColor Green
    }

    if ($UploadMission) {
        $UploadArgs = @(
            (Join-Path $SitlDir "upload_mission.py"),
            "--master", "tcp:127.0.0.1:5762",
            "--mission", (Join-Path $SitlDir "mission_drop.waypoints")
        )
        if ($ArmAuto) {
            $UploadArgs += "--arm-auto"
        }
        & $VenvPython @UploadArgs
        if ($LASTEXITCODE -ne 0) {
            throw "Upload misi gagal (exit code $LASTEXITCODE)."
        }
    }

    Write-Host "[INFO] Simulasi aktif. Tekan Ctrl+C untuk berhenti." -ForegroundColor Cyan
    Wait-Process -Id $SitlProc.Id
}
finally {
    Write-Host "`nMenghentikan proses simulasi..." -ForegroundColor Yellow
    foreach ($p in $ChildProcs) {
        if ($null -ne $p -and -not $p.HasExited) {
            taskkill /PID $($p.Id) /T /F 2>$null | Out-Null
            $p.Refresh()
            if (-not $p.HasExited) {
                Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
