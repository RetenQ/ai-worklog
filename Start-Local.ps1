param(
  [int]$Port = 3847,
  [switch]$NoBrowser,
  [switch]$WithFloating
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

New-Item -ItemType Directory -Force -Path (Join-Path $Root "logs") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Root "data") | Out-Null

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
  Write-Host "[ai-worklog] Installing dependencies..."
  npm install
}

if (-not (Test-Path (Join-Path $Root "server\dist\index.js")) -or -not (Test-Path (Join-Path $Root "web\dist\index.html"))) {
  Write-Host "[ai-worklog] Building server and web UI..."
  npm run build
}

$existing = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $existing) {
  $env:PORT = "$Port"
  $stdout = Join-Path $Root "logs\worklog.stdout.log"
  $stderr = Join-Path $Root "logs\worklog.stderr.log"
  $proc = Start-Process -FilePath "node" -ArgumentList "server/dist/index.js" -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $proc.Id | Out-File -FilePath (Join-Path $Root "data\worklog.pid") -Encoding ascii
  Start-Sleep -Seconds 2
}

function Resolve-PyQtPythonW {
  $candidates = @()
  $cmds = Get-Command python -All -ErrorAction SilentlyContinue
  foreach ($c in $cmds) {
    if ($c.Source -and ($c.Source -notlike "*WindowsApps*")) {
      $candidates += $c.Source
    }
  }
  $extra = @(
    "$env:USERPROFILE\anaconda3\python.exe",
    "$env:USERPROFILE\miniconda3\python.exe",
    "$env:LOCALAPPDATA\anaconda3\python.exe",
    "$env:LOCALAPPDATA\miniconda3\python.exe",
    "C:\ProgramData\anaconda3\python.exe",
    "C:\ProgramData\miniconda3\python.exe"
  )
  foreach ($e in $extra) {
    if ((Test-Path $e) -and ($candidates -notcontains $e)) {
      $candidates += $e
    }
  }

  foreach ($py in $candidates) {
    $pyDir = Split-Path -Parent $py
    $libBin = Join-Path $pyDir "Library\bin"
    $origPath = $env:PATH
    if (Test-Path $libBin) {
      $env:PATH = "$pyDir;$libBin;$origPath"
    }
    try {
      & $py -c "import PyQt5.QtWidgets" *> $null
      if ($LASTEXITCODE -eq 0) {
        $pyw = Join-Path $pyDir "pythonw.exe"
        if (Test-Path $pyw) { return $pyw }
        return $py
      }
    } catch {
    } finally {
      $env:PATH = $origPath
    }
  }
  return $null
}

if ($WithFloating) {
  $floatScript = Join-Path $Root "desktop\floating_widget.py"
  $pyExe = Resolve-PyQtPythonW
  if ($pyExe) {
    $pyDir = Split-Path -Parent $pyExe
    $libBin = Join-Path $pyDir "Library\bin"
    if (Test-Path $libBin) {
      $env:PATH = "$pyDir;$libBin;$env:PATH"
    }
    # Do NOT pass -WindowStyle Hidden to pythonw.exe (it is already consoleless; Hidden hides the Qt GUI window)
    Start-Process -FilePath $pyExe -ArgumentList "`"$floatScript`" --port $Port" -WorkingDirectory $Root
  } else {
    "[ai-worklog] Error: No Python with PyQt5 found." | Out-File -FilePath (Join-Path $Root "logs\floating.stderr.log") -Encoding utf8
  }
}

if (-not $NoBrowser) {
  Start-Process "http://127.0.0.1:$Port"
}
Write-Host "[ai-worklog] Running at http://127.0.0.1:$Port"
