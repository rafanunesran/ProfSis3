# Instala o robô do EdiProf (Sala do Futuro) no seu Windows, rodando em segundo plano.
# Abra o PowerShell (não precisa ser administrador) e cole:
#
#   irm https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro/instalar-windows.ps1 | iex
#
# O que faz (5 a 10 minutos, por causa do Chromium):
#   1. confere o Python (instala o 3.12 pelo winget se faltar);
#   2. cria %LOCALAPPDATA%\EdiProfRobo com Python próprio, Playwright e Chromium;
#   3. cria o comando "robo" (abra um PowerShell NOVO depois para ele funcionar);
#   4. cria o atalho "Robo Sala do Futuro" na Área de Trabalho (abre a tela de login do gov.br,
#      você entra e resolve o "não sou robô", e o robô segue com os pedidos confirmados)
#      e agenda "EdiProf Robo - lembretes" todo dia às 7h.
# Rodar de novo atualiza o robô e mantém fila, logs, configuração e senha.
$ErrorActionPreference = 'Stop'
$P = Join-Path $env:LOCALAPPDATA 'EdiProfRobo'
$RAW = 'https://raw.githubusercontent.com/rafanunesran/ProfSis3/main/robo-sala-futuro'

Write-Host '== 1/4 Python'
function Achar-Python {
    foreach ($c in @('py -3', 'python')) {
        try { $v = & ($c.Split(' ')[0]) ($c.Split(' ') | Select-Object -Skip 1) -c 'import sys;print(sys.version_info[:2]>=(3,9))' 2>$null; if ($v -eq 'True') { return $c } } catch {}
    }
    return $null
}
$PY = Achar-Python
if (-not $PY) {
    Write-Host '   Python não encontrado: instalando o 3.12 pelo winget...'
    winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $PY = Achar-Python
    if (-not $PY) { throw 'Instalei o Python, mas ele ainda não aparece. Feche e abra o PowerShell e rode de novo.' }
}
Write-Host "   usando: $PY"

Write-Host '== 2/4 Arquivos, Playwright e Chromium'
New-Item -ItemType Directory -Force -Path $P | Out-Null
foreach ($f in 'robo.py', 'sed.py') { Invoke-WebRequest "$RAW/$f" -OutFile (Join-Path $P $f) -UseBasicParsing }
if (-not (Test-Path "$P\config.json")) {
    # No Windows o login é manual: abre a janela, você entra no gov.br e o robô segue. Sem senha guardada.
    $c = (Invoke-WebRequest "$RAW/config.exemplo.json" -UseBasicParsing).Content | ConvertFrom-Json
    $c | Add-Member -NotePropertyName login_manual -NotePropertyValue $true -Force
    $c | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$P\config.json"
}
if (-not (Test-Path "$P\prazos.txt")) { Invoke-WebRequest "$RAW/prazos.exemplo.txt" -OutFile "$P\prazos.txt" -UseBasicParsing }
if (-not (Test-Path "$P\venv\Scripts\python.exe")) { & ($PY.Split(' ')[0]) ($PY.Split(' ') | Select-Object -Skip 1) -m venv "$P\venv" }
& "$P\venv\Scripts\python.exe" -m pip install -q --upgrade pip playwright
& "$P\venv\Scripts\python.exe" -m playwright install chromium

Write-Host '== 3/4 Comando robo'
@"
@echo off
set PYTHONUTF8=1
"$P\venv\Scripts\python.exe" "$P\robo.py" %*
"@ | Set-Content -Encoding ASCII "$P\robo.cmd"
$caminho = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($caminho -split ';') -notcontains $P) { [Environment]::SetEnvironmentVariable('Path', ($caminho.TrimEnd(';') + ";$P"), 'User') }

Write-Host '== 4/4 Tarefas agendadas (invisíveis)'
$cfg = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Hours 3) -MultipleInstances IgnoreNew
$pyw = "$P\venv\Scripts\pythonw.exe"
# Com login manual o robô precisa de você na frente: em vez de tarefa a cada 30 min, um atalho
# na Área de Trabalho. A tarefa automática antiga (se existir) é removida.
Unregister-ScheduledTask -TaskName 'EdiProf Robo - executar' -Confirm:$false -ErrorAction SilentlyContinue
$atalho = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Robo Sala do Futuro.cmd'
@"
@echo off
title Robo Sala do Futuro
echo Uma janela vai abrir na tela de login. Entre com o gov.br; o robo continua sozinho.
call "$P\robo.cmd" executar
echo.
pause
"@ | Set-Content -Encoding ASCII $atalho
$acaoLemb = New-ScheduledTaskAction -Execute $pyw -Argument "`"$P\robo.py`" lembretes" -WorkingDirectory $P
Register-ScheduledTask -TaskName 'EdiProf Robo - lembretes' -Action $acaoLemb -Trigger (New-ScheduledTaskTrigger -Daily -At 7am) -Settings $cfg -Force | Out-Null

& "$P\robo.cmd" status
Write-Host ''
Write-Host 'Pronto. Abra um PowerShell NOVO e rode:'
Write-Host "  notepad `"$P\config.json`"   # seus uids em uids_permitidos"
Write-Host '  Atalho na Área de Trabalho: Robo Sala do Futuro (entre 19h e 23h)'
Write-Host '  robo desligar / robo ligar       # botão de desligar'
