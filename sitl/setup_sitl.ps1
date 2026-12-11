<#
.SYNOPSIS
Mengunduh binary resmi ArduPlane SITL 4.7.x (PlaneStable) beserta DLL Cygwin ke sitl/bin/.
Idempoten: file yang sudah ada dan ukurannya > 0 tidak diunduh ulang kecuali -Force dipakai.
#>
[CmdletBinding()]
param(
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $PSScriptRoot "bin"
$RuntimeDir = Join-Path $PSScriptRoot "runtime"
$ScriptsDir = Join-Path $RuntimeDir "scripts"
$ModulesDir = Join-Path $ScriptsDir "modules"
$LogsDir = Join-Path $RepoRoot "logs\tlogs"

New-Item -ItemType Directory -Force -Path $BinDir, $RuntimeDir, $ScriptsDir, $ModulesDir, $LogsDir | Out-Null

$BaseUrl = "https://firmware.ardupilot.org/Tools/MissionPlanner/sitl/PlaneStable"

# Daftar unduhan: RemotePath -> LocalFileName
$FilesToDownload = @(
    @{ Remote = "ArduPlane.elf"; Local = "ArduPlane.exe" },
    @{ Remote = "git.txt"; Local = "git.txt" },
    @{ Remote = "cygatomic-1.dll"; Local = "cygatomic-1.dll" },
    @{ Remote = "cyggcc_s-1.dll"; Local = "cyggcc_s-1.dll" },
    @{ Remote = "cyggcc_s-seh-1.dll"; Local = "cyggcc_s-seh-1.dll" },
    @{ Remote = "cyggomp-1.dll"; Local = "cyggomp-1.dll" },
    @{ Remote = "cygiconv-2.dll"; Local = "cygiconv-2.dll" },
    @{ Remote = "cygintl-8.dll"; Local = "cygintl-8.dll" },
    @{ Remote = "cygquadmath-0.dll"; Local = "cygquadmath-0.dll" },
    @{ Remote = "cygssp-0.dll"; Local = "cygssp-0.dll" },
    @{ Remote = "cygstdc%2B%2B-6.dll"; Local = "cygstdc++-6.dll" },
    @{ Remote = "cygwin1.dll"; Local = "cygwin1.dll" }
)

Write-Host "=== Setup ArduPlane 4.7.x SITL (PlaneStable) ===" -ForegroundColor Cyan

foreach ($item in $FilesToDownload) {
    $destPath = Join-Path $BinDir $item.Local
    $url = "$BaseUrl/$($item.Remote)"

    if (-not $Force -and (Test-Path $destPath) -and ((Get-Item $destPath).Length -gt 0)) {
        Write-Host "[SKIP] $($item.Local) sudah ada." -ForegroundColor DarkGray
        continue
    }

    Write-Host "[DOWNLOAD] $($item.Local) <- $url" -ForegroundColor Yellow
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $destPath -TimeoutSec 120
    if (-not (Test-Path $destPath) -or ((Get-Item $destPath).Length -eq 0)) {
        throw "Gagal mengunduh $($item.Local) dari $url"
    }
}

$ExePath = Join-Path $BinDir "ArduPlane.exe"
Write-Host "`nMemverifikasi eksekusi $ExePath --help ..." -ForegroundColor Cyan
$helpOut = & $ExePath --help 2>&1
if ($LASTEXITCODE -ne 0) {
    throw "ArduPlane.exe --help gagal dijalankan (exit code $LASTEXITCODE): $helpOut"
}

$GitTxtPath = Join-Path $BinDir "git.txt"
if (Test-Path $GitTxtPath) {
    Write-Host "`nVersi SITL terpasang (git.txt):" -ForegroundColor Green
    Get-Content $GitTxtPath | Select-Object -First 6 | ForEach-Object { Write-Host "  $_" }
}

Write-Host "`nSetup SITL selesai. Binary siap di $ExePath" -ForegroundColor Green
