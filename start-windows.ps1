#Requires -Version 5.1
param(
    [string]$Root = "",
    [string]$Mode = "",
    [int]$Port = 3789,
    [switch]$Config,
    [switch]$Reset,
    [switch]$Github,
    [switch]$Update,
    [switch]$Start,
    [switch]$Help
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
try { $Host.UI.RawUI.WindowTitle = "回声之桥 · Echo Bridge MCP" } catch {}

$ScriptFile = $MyInvocation.MyCommand.Path
$ScriptDir = Split-Path -Parent $ScriptFile
$ServerJs = Join-Path $ScriptDir "src\server.mjs"
$BinDir = Join-Path $ScriptDir ".bin"
$RootFile = Join-Path $ScriptDir ".st-root"
$SecretFile = Join-Path $ScriptDir ".mcp-secret"
$WinConfigFile = Join-Path $ScriptDir ".mcp-win.json"
$LogDir = Join-Path $ScriptDir ".bin\logs"

for ($i = 0; $i -lt $args.Count; $i++) {
    switch ($args[$i]) {
        "--root"   { if ($i + 1 -lt $args.Count) { $Root = $args[++$i] } }
        "--mode"   { if ($i + 1 -lt $args.Count) { $Mode = $args[++$i] } }
        "--port"   { if ($i + 1 -lt $args.Count) { $Port = [int]$args[++$i] } }
        "--config" { $Config = $true }
        "--tunnel" { $Config = $true }
        "--reset"  { $Reset = $true }
        "--github" { $Github = $true }
        "--update" { $Update = $true }
        "--start"  { $Start = $true }
        "--help"   { $Help = $true }
        "-h"       { $Help = $true }
    }
}

function Write-Banner {
    Write-Host ""
    Write-Host "============================================" -ForegroundColor Cyan
    Write-Host "   回声之桥 · Echo Bridge MCP (Windows)" -ForegroundColor Cyan
    Write-Host "============================================" -ForegroundColor Cyan
    Write-Host ""
}

function Refresh-EnvPath {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Read-MaskedSecret {
    param([string]$Prompt)
    Write-Host -NoNewline $Prompt
    $chars = New-Object System.Collections.Generic.List[char]
    while ($true) {
        $key = [Console]::ReadKey($true)
        if ($key.Key -eq [ConsoleKey]::Enter) {
            Write-Host ""
            break
        } elseif ($key.Key -eq [ConsoleKey]::Backspace) {
            if ($chars.Count -gt 0) {
                $chars.RemoveAt($chars.Count - 1)
                Write-Host -NoNewline "`b `b"
            }
        } elseif ($key.KeyChar -ne [char]0 -and -not [char]::IsControl($key.KeyChar)) {
            $chars.Add($key.KeyChar)
            Write-Host -NoNewline "*"
        }
    }
    return ((-join $chars) -replace '\s+', '')
}

function Get-ModeLabel {
    param([string]$m)
    switch ($m) {
        "creator" { return "创作模式 (creator · 仅世界书/角色卡/预设/美化)" }
        "full"    { return "全权限模式 (full · 开发者 + 自定义终端)" }
        default   { return "开发者模式 (dev · 创作 + 源码工程 + 安全推送)" }
    }
}

function Get-TunnelLabel {
    param($cfg)
    if (-not $cfg -or -not $cfg.tunnelMode) { return "(未配置)" }
    switch ($cfg.tunnelMode) {
        "ngrok"    { if ($cfg.ngrokDomain) { return "ngrok 固定域名 ($($cfg.ngrokDomain))" } else { return "ngrok 临时隧道" } }
        "cf-quick" { return "Cloudflare 临时隧道（免注册即用）" }
        "cf-named" { return "Cloudflare 固定隧道 ($($cfg.cfPublicUrl))" }
        "local"    { return "仅本机直连（不开启公网隧道）" }
        default    { return "(未配置)" }
    }
}

function Load-WinConfig {
    if (Test-Path $WinConfigFile) {
        try {
            return (Get-Content $WinConfigFile -Encoding UTF8 -Raw | ConvertFrom-Json)
        } catch {}
    }
    return [PSCustomObject]@{
        tunnelMode     = ""
        ngrokAuthtoken = ""
        ngrokDomain    = ""
        cfTunnelToken  = ""
        cfPublicUrl    = ""
        echoMode       = "dev"
    }
}

function Save-WinConfig {
    param($cfg)
    $json = $cfg | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($WinConfigFile, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Ensure-Dir {
    param([string]$Path)
    if (-not (Test-Path $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
}

function Get-ArchTag {
    if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { return "arm64" }
    return "amd64"
}

function Ensure-Node {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd) {
        $verText = (& node -v 2>$null).Trim()
        if ($verText -match '^v(\d+)\.') {
            if ([int]$Matches[1] -ge 18) { return $true }
            Write-Host "⚠ 检测到当前 Node.js 版本过低（$verText），回声之桥需要 Node.js 18 或更高版本。" -ForegroundColor Yellow
        }
    } else {
        Write-Host "⚠ 电脑上还没有安装 Node.js（运行回声之桥的必需基础环境）。" -ForegroundColor Yellow
    }

    if (Get-Command winget -ErrorAction SilentlyContinue) {
        $ans = Read-Host "是否现在自动通过 Windows 官方包管理器安装 Node.js LTS？[Y/n]"
        if (-not $ans -or $ans -match '^[yY]') {
            Write-Host "正在自动安装 Node.js LTS，请稍候（如弹出系统确认框请点「是」）…" -ForegroundColor Cyan
            & winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
            Refresh-EnvPath
            if (Get-Command node -ErrorAction SilentlyContinue) {
                Write-Host "✓ Node.js 安装完成！版本：$(& node -v)" -ForegroundColor Green
                return $true
            }
            Write-Host "⚠ 安装已完成，请重新双击 start-windows.bat 让新环境生效。" -ForegroundColor Yellow
            return $false
        }
    }

    Write-Host "请前往 Node.js 官网下载安装 LTS 长期支持版：https://nodejs.org/" -ForegroundColor Yellow
    $open = Read-Host "是否现在为你打开下载页面？[Y/n]"
    if (-not $open -or $open -match '^[yY]') { Start-Process "https://nodejs.org/" }
    Write-Host "安装完成后，重新双击 start-windows.bat 即可。" -ForegroundColor Cyan
    return $false
}

function Ensure-Git {
    if (Get-Command git -ErrorAction SilentlyContinue) { return $true }
    Write-Host "⚠ 未检测到 Git（用于一键更新或推送插件到 GitHub）。" -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        $ans = Read-Host "是否现在自动安装 Git？[Y/n]"
        if (-not $ans -or $ans -match '^[yY]') {
            Write-Host "正在自动安装 Git，请稍候…" -ForegroundColor Cyan
            & winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements
            Refresh-EnvPath
            if (Get-Command git -ErrorAction SilentlyContinue) {
                Write-Host "✓ Git 安装完成！" -ForegroundColor Green
                return $true
            }
            Write-Host "⚠ Git 已安装，请重新双击 start-windows.bat 后重试。" -ForegroundColor Yellow
            return $false
        }
    }
    Write-Host "请前往 https://git-scm.com/download/win 安装 Git 后再使用此功能。" -ForegroundColor Yellow
    return $false
}

function Ensure-Cloudflared {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    $localExe = Join-Path $BinDir "cloudflared.exe"
    if (Test-Path $localExe) { return $localExe }

    Ensure-Dir $BinDir
    $arch = Get-ArchTag
    $url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-$arch.exe"
    Write-Host "未检测到 Cloudflare 隧道工具，正在自动下载到本目录 .bin\cloudflared.exe …" -ForegroundColor Cyan
    Write-Host "（仅需下载一次，无需管理员权限，请稍候）" -ForegroundColor DarkGray
    $oldProg = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        Invoke-WebRequest -Uri $url -OutFile $localExe -UseBasicParsing
    } catch {
        if (Test-Path $localExe) { Remove-Item $localExe -Force -ErrorAction SilentlyContinue }
        $ProgressPreference = $oldProg
        Write-Host "✗ 自动下载 cloudflared 失败：$($_.Exception.Message)" -ForegroundColor Red
        Write-Host "提示：请检查网络/代理是否可访问 GitHub，或手动下载后放到 $localExe" -ForegroundColor Yellow
        return $null
    }
    $ProgressPreference = $oldProg
    Write-Host "✓ cloudflared 下载完成！" -ForegroundColor Green
    return $localExe
}

function Ensure-Ngrok {
    $cmd = Get-Command ngrok -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    $localExe = Join-Path $BinDir "ngrok.exe"
    if (Test-Path $localExe) { return $localExe }

    Ensure-Dir $BinDir
    $arch = Get-ArchTag
    $url = "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-windows-$arch.zip"
    $zipPath = Join-Path $BinDir "ngrok.zip"
    Write-Host "未检测到 ngrok 隧道工具，正在自动下载到本目录 .bin\ngrok.exe …" -ForegroundColor Cyan
    Write-Host "（仅需下载一次，无需管理员权限，请稍候）" -ForegroundColor DarkGray
    $oldProg = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
        Expand-Archive -Path $zipPath -DestinationPath $BinDir -Force
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    } catch {
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        $ProgressPreference = $oldProg
        Write-Host "✗ 自动下载 ngrok 失败：$($_.Exception.Message)" -ForegroundColor Red
        Write-Host "提示：请检查网络/代理，或前往 https://ngrok.com/download 下载后把 ngrok.exe 放到 $BinDir" -ForegroundColor Yellow
        return $null
    }
    $ProgressPreference = $oldProg
    if (-not (Test-Path $localExe)) {
        Write-Host "✗ 解压后未找到 ngrok.exe，请检查 $BinDir 目录。" -ForegroundColor Red
        return $null
    }
    Write-Host "✓ ngrok 下载完成！" -ForegroundColor Green
    return $localExe
}
function Test-IsStRoot {
    param([string]$Dir)
    if (-not $Dir -or -not (Test-Path $Dir -PathType Container)) { return $false }
    $du = Join-Path $Dir "data\default-user"
    if (Test-Path $du -PathType Container) {
        if ((Test-Path (Join-Path $du "worlds") -PathType Container) -or
            (Test-Path (Join-Path $du "characters") -PathType Container) -or
            (Test-Path (Join-Path $du "settings.json") -PathType Leaf)) {
            return $true
        }
    }
    if ((Test-Path (Join-Path $Dir "data") -PathType Container) -and
        (Test-Path (Join-Path $Dir "server.js") -PathType Leaf) -and
        (Test-Path (Join-Path $Dir "public\scripts\extensions") -PathType Container)) {
        return $true
    }
    return $false
}

function Resolve-ValidStRoot {
    param([string]$RawPath)
    if (-not $RawPath) { return $null }
    $clean = $RawPath.Trim().Trim('"').Trim("'").TrimEnd('\', '/')
    if (-not $clean -or -not (Test-Path $clean -PathType Container)) { return $null }
    $resolved = (Resolve-Path $clean).Path

    if (Test-IsStRoot $resolved) { return $resolved }

    $parent1 = Split-Path -Parent $resolved
    if ($parent1 -and (Test-IsStRoot $parent1)) {
        Write-Host "  ℹ 检测到你选的是子目录，已自动修正为酒馆根目录：$parent1" -ForegroundColor Cyan
        return $parent1
    }
    $parent2 = if ($parent1) { Split-Path -Parent $parent1 } else { $null }
    if ($parent2 -and (Test-IsStRoot $parent2)) {
        Write-Host "  ℹ 检测到你选的是内层目录，已自动修正为酒馆根目录：$parent2" -ForegroundColor Cyan
        return $parent2
    }
    return $null
}

function Scan-SillyTavernDirs {
    $found = New-Object System.Collections.Generic.List[string]
    $skipNames = @("Windows", "Program Files", "Program Files (x86)", "ProgramData", '$Recycle.Bin', "System Volume Information", "Recovery", "PerfLogs", "AppData", "node_modules", ".git", "MSOCache", "Intel", "AMD", "NVIDIA")

    $addCandidate = {
        param([string]$p)
        if (-not $p) { return }
        if (Test-IsStRoot $p) {
            $norm = (Resolve-Path $p).Path
            if (-not $found.Contains($norm)) { $found.Add($norm) }
        }
    }

    $searchRoots = New-Object System.Collections.Generic.List[string]
    $parentDir = Split-Path -Parent $ScriptDir
    if ($parentDir) { $searchRoots.Add($parentDir) }
    foreach ($p in @(
        [Environment]::GetFolderPath("Desktop"),
        [Environment]::GetFolderPath("MyDocuments"),
        (Join-Path $HOME "Downloads"),
        $HOME
    )) {
        if ($p -and (Test-Path $p -PathType Container) -and -not $searchRoots.Contains($p)) {
            $searchRoots.Add($p)
        }
    }

    try {
        $drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Z]:\\$' -and (Test-Path $_.Root) }
        foreach ($d in $drives) {
            if (-not $searchRoots.Contains($d.Root)) { $searchRoots.Add($d.Root) }
        }
    } catch {}

    foreach ($base in $searchRoots) {
        & $addCandidate $base
        $lvl1 = Get-ChildItem -Path $base -Directory -ErrorAction SilentlyContinue | Where-Object { $skipNames -notcontains $_.Name -and -not $_.Name.StartsWith('.') }
        foreach ($d1 in $lvl1) {
            if (Test-IsStRoot $d1.FullName) {
                & $addCandidate $d1.FullName
                continue
            }
            $lvl2 = Get-ChildItem -Path $d1.FullName -Directory -ErrorAction SilentlyContinue | Where-Object { $skipNames -notcontains $_.Name -and -not $_.Name.StartsWith('.') }
            foreach ($d2 in $lvl2) {
                & $addCandidate $d2.FullName
                if ($found.Count -ge 8) { return $found }
            }
        }
    }
    return $found
}

function Open-FolderPickerDialog {
    try {
        $shell = New-Object -ComObject Shell.Application
        $folder = $shell.BrowseForFolder(0, "请选择 SillyTavern（或 TauriTavern）根目录", 0x00000200)
        if ($folder -and $folder.Self -and $folder.Self.Path) {
            return $folder.Self.Path
        }
    } catch {}
    return $null
}
function Select-SillyTavernRoot {
    Write-Host "正在快速扫描常见位置中的酒馆目录（通常 1 秒内完成）…" -ForegroundColor Cyan
    $candidates = Scan-SillyTavernDirs

    while ($true) {
        Write-Host ""
        if ($candidates.Count -gt 0) {
            Write-Host "扫描到以下酒馆目录：" -ForegroundColor Green
            for ($i = 0; $i -lt $candidates.Count; $i++) {
                Write-Host "  $($i + 1). $($candidates[$i])"
            }
            Write-Host "--------------------------------------------"
            Write-Host "  B. 打开系统弹窗选择其他文件夹（推荐新手）"
            Write-Host "  M. 手动拖入酒馆文件夹或粘贴路径"
            $defaultHint = "（直接回车选 1）"
        } else {
            Write-Host "未在常见外层目录扫描到酒馆，请选择定位方式：" -ForegroundColor Yellow
            Write-Host "  B. 打开系统弹窗选择酒馆文件夹（推荐新手）"
            Write-Host "  M. 手动拖入酒馆文件夹或粘贴路径"
            $defaultHint = "（直接回车选 B）"
        }

        $pick = (Read-Host "请输入编号或字母$defaultHint").Trim()
        if (-not $pick) {
            $pick = if ($candidates.Count -gt 0) { "1" } else { "B" }
        }

        if ($pick -match '^\d+$') {
            $idx = [int]$pick - 1
            if ($idx -ge 0 -and $idx -lt $candidates.Count) {
                $chosen = $candidates[$idx]
                [System.IO.File]::WriteAllText($RootFile, "$chosen`n", (New-Object System.Text.UTF8Encoding($false)))
                Write-Host "✓ 已锁定酒馆目录：$chosen" -ForegroundColor Green
                return $chosen
            }
            Write-Host "编号超出范围，请重新输入。" -ForegroundColor Yellow
        } elseif ($pick -match '^[bB]$') {
            Write-Host "已弹出系统文件夹选择窗口，请在弹窗中选中酒馆根目录后点「确定」…" -ForegroundColor Cyan
            $picked = Open-FolderPickerDialog
            if (-not $picked) {
                Write-Host "未选择任何文件夹。" -ForegroundColor Yellow
                continue
            }
            $valid = Resolve-ValidStRoot $picked
            if ($valid) {
                [System.IO.File]::WriteAllText($RootFile, "$valid`n", (New-Object System.Text.UTF8Encoding($false)))
                Write-Host "✓ 已锁定酒馆目录：$valid" -ForegroundColor Green
                return $valid
            }
            Write-Host "⚠ 选中的文件夹里未找到 data 目录（不像酒馆根目录）：$picked" -ForegroundColor Yellow
            $force = Read-Host "仍要强制使用该目录吗？[y/N]"
            if ($force -match '^[yY]') {
                [System.IO.File]::WriteAllText($RootFile, "$picked`n", (New-Object System.Text.UTF8Encoding($false)))
                return $picked
            }
        } elseif ($pick -match '^[mM]$') {
            Write-Host "提示：可以直接用鼠标把酒馆文件夹拖到这个黑框里，然后按回车。" -ForegroundColor DarkGray
            $manual = Read-Host "请拖入或粘贴酒馆根目录路径"
            $valid = Resolve-ValidStRoot $manual
            if ($valid) {
                [System.IO.File]::WriteAllText($RootFile, "$valid`n", (New-Object System.Text.UTF8Encoding($false)))
                Write-Host "✓ 已锁定酒馆目录：$valid" -ForegroundColor Green
                return $valid
            }
            $cleanManual = $manual.Trim().Trim('"').Trim("'")
            if ($cleanManual -and (Test-Path $cleanManual -PathType Container)) {
                Write-Host "⚠ 该文件夹里未找到 data 目录：$cleanManual" -ForegroundColor Yellow
                $force = Read-Host "仍要强制使用该目录吗？[y/N]"
                if ($force -match '^[yY]') {
                    [System.IO.File]::WriteAllText($RootFile, "$cleanManual`n", (New-Object System.Text.UTF8Encoding($false)))
                    return $cleanManual
                }
            } else {
                Write-Host "✗ 路径不存在，请检查后重试。" -ForegroundColor Red
            }
        } else {
            $validDirect = Resolve-ValidStRoot $pick
            if ($validDirect) {
                [System.IO.File]::WriteAllText($RootFile, "$validDirect`n", (New-Object System.Text.UTF8Encoding($false)))
                Write-Host "✓ 已锁定酒馆目录：$validDirect" -ForegroundColor Green
                return $validDirect
            }
            Write-Host "输入无效，请输入列表中的编号、B 或 M。" -ForegroundColor Yellow
        }
    }
}
function Invoke-GitHubWizard {
    if (-not (Ensure-Git)) { return }
    Write-Host ""
    Write-Host "============================================" -ForegroundColor Cyan
    Write-Host "   GitHub 免密推送一键配置（纯复制粘贴向导）" -ForegroundColor Cyan
    Write-Host "============================================" -ForegroundColor Cyan
    Write-Host "配置后，网页端 AI 就能直接帮你把搓好的插件提交并推送到 GitHub。"
    Write-Host ""
    Write-Host "请选择配置方式："
    Write-Host "  1. HTTPS 密钥方式（推荐：纯复制粘贴，最省心）"
    Write-Host "  2. SSH 公钥方式（自动生成密钥，复制到 GitHub 即可）"
    Write-Host "  0. 返回"
    $ghMode = (Read-Host "请输入编号 [0-2]（默认 1）").Trim()
    if (-not $ghMode) { $ghMode = "1" }
    if ($ghMode -eq "0") { return }

    $curName = (& git config --global user.name 2>$null)
    $curEmail = (& git config --global user.email 2>$null)
    $nameHint = if ($curName) { "，回车沿用 $curName" } else { "" }
    $ghUser = (Read-Host "① 请输入你的 GitHub 用户名（例如 Titania-elf$nameHint）").Trim()
    if (-not $ghUser) { $ghUser = $curName }
    if (-not $ghUser) {
        Write-Host "已取消：未输入 GitHub 用户名。" -ForegroundColor Yellow
        return
    }

    $defEmail = if ($curEmail) { $curEmail } else { "$ghUser@users.noreply.github.com" }
    $ghEmail = (Read-Host "② 请输入 Git 提交邮箱（回车默认使用 $defEmail）").Trim()
    if (-not $ghEmail) { $ghEmail = $defEmail }

    & git config --global user.name $ghUser
    & git config --global user.email $ghEmail
    Write-Host "  ✓ 已保存 Git 身份：$ghUser <$ghEmail>" -ForegroundColor Green

    if ($ghMode -eq "1") {
        $tokenUrl = "https://github.com/settings/tokens/new?description=Echo-Bridge-MCP-Windows&scopes=repo"
        Write-Host ""
        Write-Host "③ 请在浏览器中创建个人访问令牌（已自动勾选 repo 权限）："
        Write-Host "   $tokenUrl" -ForegroundColor Cyan
        $openNow = Read-Host "是否现在自动在浏览器打开该页面？[Y/n]"
        if (-not $openNow -or $openNow -match '^[yY]') { Start-Process $tokenUrl }
        Write-Host "   操作提示：登录后滑到底部点绿色按钮 [Generate token]，复制 ghp_ 开头的密钥。" -ForegroundColor DarkGray
        $ghToken = Read-MaskedSecret "④ 请粘贴 GitHub Token（以 * 号显示防截屏，粘贴后回车）："
        if (-not $ghToken) {
            Write-Host "未输入 Token，已跳过保存。" -ForegroundColor Yellow
            return
        }
        & git config --global credential.helper store
        $credFile = Join-Path $HOME ".git-credentials"
        $lines = @()
        if (Test-Path $credFile) {
            $lines = Get-Content $credFile -Encoding UTF8 | Where-Object { $_ -notmatch '@github\.com$' }
        }
        $lines += "https://${ghUser}:${ghToken}@github.com"
        [System.IO.File]::WriteAllLines($credFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "  ✓ 已保存免密凭证到：$credFile" -ForegroundColor Green
        try {
            Write-Host "  正在联网验证 Token 有效性…" -ForegroundColor Cyan
            $resp = Invoke-RestMethod -Uri "https://api.github.com/user" -Headers @{
                Authorization = "token $ghToken"
                Accept        = "application/vnd.github+json"
                "User-Agent"  = "echo-bridge-mcp"
            } -TimeoutSec 10
            if ($resp.login) {
                Write-Host "  ✓ GitHub 验证通过！当前登录账号：$($resp.login)" -ForegroundColor Green
            }
        } catch {
            Write-Host "  ⚠ 暂时无法连通 GitHub API（可能是网络/代理原因），凭证已保存，推送时会自动生效。" -ForegroundColor Yellow
        }
    } elseif ($ghMode -eq "2") {
        $sshDir = Join-Path $HOME ".ssh"
        Ensure-Dir $sshDir
        $keyFile = Join-Path $sshDir "id_ed25519"
        if (-not (Test-Path $keyFile)) {
            & ssh-keygen -t ed25519 -C $ghEmail -f $keyFile -N '""' | Out-Null
            Write-Host "  ✓ 已自动生成新的 SSH 密钥。" -ForegroundColor Green
        } else {
            Write-Host "  ✓ 检测到已有 SSH 密钥：$keyFile" -ForegroundColor Green
        }
        $pubContent = (Get-Content "$keyFile.pub" -Encoding UTF8 -Raw).Trim()
        try { Set-Clipboard -Value $pubContent } catch {}
        Write-Host ""
        Write-Host "③ 公钥内容（已自动复制到剪贴板）：" -ForegroundColor Green
        Write-Host "--------------------------------------------"
        Write-Host $pubContent
        Write-Host "--------------------------------------------"
        $sshUrl = "https://github.com/settings/ssh/new"
        $openSsh = Read-Host "是否现在打开 GitHub 添加公钥页面（$sshUrl）？[Y/n]"
        if (-not $openSsh -or $openSsh -match '^[yY]') { Start-Process $sshUrl }
        $testSsh = Read-Host "添加完成后按回车测试连接（输入 s 跳过）"
        if ($testSsh -notmatch '^[sS]$') { & ssh -o StrictHostKeyChecking=accept-new -T git@github.com }
    }
    Write-Host ""
    Write-Host "★ GitHub 配置完成！" -ForegroundColor Green
}

function Invoke-SelfUpdate {
    if (-not (Ensure-Git)) { return $false }
    Write-Host ""
    Write-Host "[回声之桥] 正在拉取最新版本…" -ForegroundColor Cyan
    & git -C $ScriptDir pull --ff-only
    if ($LASTEXITCODE -eq 0) {
        Write-Host "✓ 更新完成！" -ForegroundColor Green
        return $true
    }
    Write-Host "⚠ 自动更新失败，请检查网络连接或本地是否有未提交的修改。" -ForegroundColor Yellow
    return $false
}
function Configure-TunnelAndMode {
    param($cfg)
    Write-Host ""
    Write-Host "请选择连接方式（选一次就会记住，随时可在主菜单修改）：" -ForegroundColor Cyan
    Write-Host "  1. ngrok 免费静态域名（网页 AI 推荐：永久不变网址，未安装会自动下载）"
    Write-Host "  2. Cloudflare 临时隧道（免注册即用，重启会换网址，未安装会自动下载）"
    Write-Host "  3. Cloudflare 固定隧道（自有域名用户，永久不变网址）"
    Write-Host "  4. 仅本机直连（不开公网隧道，供电脑本地客户端/桌面版 TauriTavern 使用）"
    while ($true) {
        $tc = (Read-Host "请输入编号 [1-4]（默认 1）").Trim()
        if (-not $tc) { $tc = "1" }
        switch ($tc) {
            "1" {
                $cfg.tunnelMode = "ngrok"
                Write-Host "  提示：登录 https://dashboard.ngrok.com 可免费获取 Authtoken 和 1 个静态域名（如 xxx.ngrok-free.app）" -ForegroundColor DarkGray
                $tok = Read-MaskedSecret "  请粘贴 NGROK_AUTHTOKEN（以 * 号显示，回车沿用已保存值）："
                if ($tok) { $cfg.ngrokAuthtoken = $tok }
                $domHint = if ($cfg.ngrokDomain) { "，回车沿用 $($cfg.ngrokDomain)" } else { "，留空则用临时域名" }
                $dom = (Read-Host "  请粘贴你的静态域名（不含 https://$domHint）").Trim()
                if ($dom) {
                    $dom = $dom -replace '^https?://', ''
                    $dom = $dom.TrimEnd('/')
                    $cfg.ngrokDomain = $dom
                }
                break
            }
            "2" {
                $cfg.tunnelMode = "cf-quick"
                break
            }
            "3" {
                $cfg.tunnelMode = "cf-named"
                Write-Host "  提示：在 Cloudflare Zero Trust -> Tunnels 创建固定隧道并指向 http://127.0.0.1:$Port" -ForegroundColor DarkGray
                $cft = Read-MaskedSecret "  请粘贴 Cloudflare Tunnel Token（以 * 号显示，回车沿用已保存值）："
                if ($cft) { $cfg.cfTunnelToken = $cft }
                $cfuHint = if ($cfg.cfPublicUrl) { "，回车沿用 $($cfg.cfPublicUrl)" } else { "" }
                $cfu = (Read-Host "  请粘贴绑定的固定域名（如 https://mcp.example.com$cfuHint）").Trim()
                if ($cfu) {
                    $cfu = $cfu.TrimEnd('/')
                    if ($cfu -notmatch '^https?://') { $cfu = "https://$cfu" }
                    $cfg.cfPublicUrl = $cfu
                }
                break
            }
            "4" {
                $cfg.tunnelMode = "local"
                break
            }
            default {
                Write-Host "输入无效，请输入 1 到 4 之间的数字。" -ForegroundColor Yellow
                continue
            }
        }
        break
    }

    Write-Host ""
    Write-Host "请选择权限模式（随时可在主菜单切换）：" -ForegroundColor Cyan
    Write-Host "  1. 创作模式（26 个工具）— 仅世界书 / 角色卡 / 预设 / 主题美化，不开放源码与命令（最安全）"
    Write-Host "  2. 开发者模式（35 个工具，推荐）— 创作 + 读源码 / 改插件 / 自动快照回滚 / 安全 Git 推送"
    Write-Host "  3. 全权限模式（36 个工具）— 开发者模式 + 高阶自定义终端（仅建议进阶用户开启）"
    while ($true) {
        $mc = (Read-Host "请输入模式编号 [1-3]（默认 2）").Trim()
        if (-not $mc) { $mc = "2" }
        switch ($mc) {
            "1" { $cfg.echoMode = "creator"; break }
            "2" { $cfg.echoMode = "dev"; break }
            "3" { $cfg.echoMode = "full"; break }
            default {
                Write-Host "输入无效，请输入 1、2 或 3。" -ForegroundColor Yellow
                continue
            }
        }
        break
    }

    Save-WinConfig $cfg
    Write-Host "✓ 配置已保存！" -ForegroundColor Green

    if ($cfg.echoMode -ne "creator") {
        $wantGh = Read-Host "是否现在顺便配置 GitHub 免密推送（方便网页 AI 直接推送新插件）？[y/N]"
        if ($wantGh -match '^[yY]') { Invoke-GitHubWizard }
    }
    return $cfg
}

function Show-MainMenu {
    param([string]$curRoot, $cfg)
    while ($true) {
        Write-Host ""
        Write-Host "============================================" -ForegroundColor Cyan
        Write-Host "       回声之桥 · Echo Bridge 控制台" -ForegroundColor Cyan
        Write-Host "============================================" -ForegroundColor Cyan
        Write-Host "  酒馆目录 : $curRoot"
        Write-Host "  连接方式 : $(Get-TunnelLabel $cfg)"
        Write-Host "  权限模式 : $(Get-ModeLabel $cfg.echoMode)"
        Write-Host "--------------------------------------------"
        Write-Host "  1. 启动回声之桥服务（直接回车默认启动）"
        Write-Host "  2. 切换连接方式 / 切换三档权限模式"
        Write-Host "  3. 配置 GitHub 免密推送向导"
        Write-Host "  4. 一键更新到最新版本"
        Write-Host "  5. 更换酒馆目录（或重置全部配置）"
        Write-Host "  0. 退出"
        Write-Host "--------------------------------------------"
        $choice = (Read-Host "请输入编号 [0-5]（默认 1）").Trim()
        if (-not $choice) { $choice = "1" }
        switch ($choice) {
            "1" { return @{ action = "start"; root = $curRoot; cfg = $cfg } }
            "2" {
                $cfg = Configure-TunnelAndMode $cfg
                return @{ action = "start"; root = $curRoot; cfg = $cfg }
            }
            "3" { Invoke-GitHubWizard }
            "4" {
                if (Invoke-SelfUpdate) {
                    Write-Host "正在重新加载最新版控制台…" -ForegroundColor Cyan
                    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ScriptFile
                    exit $LASTEXITCODE
                }
            }
            "5" {
                $curRoot = Select-SillyTavernRoot
                $reTunnel = Read-Host "是否一并重新配置连接方式与权限模式？[y/N]"
                if ($reTunnel -match '^[yY]') { $cfg = Configure-TunnelAndMode $cfg }
            }
            "0" {
                Write-Host "已退出回声之桥。"
                exit 0
            }
            default {
                Write-Host "输入无效，请输入 0 到 5 之间的数字。" -ForegroundColor Yellow
            }
        }
    }
}
function Start-EchoBridgeService {
    param([string]$stRoot, $cfg, [int]$listenPort, [string]$overrideMode)

    $effectiveMode = if ($overrideMode) { $overrideMode } elseif ($cfg.echoMode) { $cfg.echoMode } else { "dev" }
    $tunnelMode = if ($cfg.tunnelMode) { $cfg.tunnelMode } else { "local" }

    $tunnelBin = $null
    if ($tunnelMode -eq "ngrok") {
        $tunnelBin = Ensure-Ngrok
        if (-not $tunnelBin) { return }
        if ($cfg.ngrokAuthtoken) {
            & $tunnelBin config add-authtoken $cfg.ngrokAuthtoken 2>$null | Out-Null
        }
    } elseif ($tunnelMode -eq "cf-quick" -or $tunnelMode -eq "cf-named") {
        $tunnelBin = Ensure-Cloudflared
        if (-not $tunnelBin) { return }
    }

    Ensure-Dir $LogDir
    $serverOutLog = Join-Path $LogDir "server-out.log"
    $serverErrLog = Join-Path $LogDir "server-err.log"
    $tunnelOutLog = Join-Path $LogDir "tunnel-out.log"
    $tunnelErrLog = Join-Path $LogDir "tunnel-err.log"
    Remove-Item $serverOutLog, $serverErrLog, $tunnelOutLog, $tunnelErrLog -Force -ErrorAction SilentlyContinue

    $serverProc = $null
    $tunnelProc = $null

    try {
        Write-Host ""
        Write-Host "[1/2] 正在启动本地 MCP 服务（端口 $listenPort）…" -ForegroundColor Cyan
        $nodeExe = (Get-Command node).Source
        $serverArgs = @($ServerJs, "--root", $stRoot, "--port", "$listenPort", "--mode", $effectiveMode)
        $serverProc = Start-Process -FilePath $nodeExe -ArgumentList $serverArgs -WorkingDirectory $ScriptDir -RedirectStandardOutput $serverOutLog -RedirectStandardError $serverErrLog -NoNewWindow -PassThru

        $ready = $false
        $healthData = $null
        for ($i = 0; $i -lt 30; $i++) {
            Start-Sleep -Milliseconds 500
            if ($serverProc.HasExited) { break }
            try {
                $healthData = Invoke-RestMethod -Uri "http://127.0.0.1:$listenPort/health" -TimeoutSec 2
                if ($healthData.ok) { $ready = $true; break }
            } catch {}
        }

        if (-not $ready) {
            Write-Host "✗ 本地 MCP 服务启动失败！" -ForegroundColor Red
            if (Test-Path $serverErrLog) { Get-Content $serverErrLog -Encoding UTF8 | Write-Host -ForegroundColor Red }
            if (Test-Path $serverOutLog) { Get-Content $serverOutLog -Encoding UTF8 | Write-Host }
            return
        }

        $secret = ""
        if (Test-Path $SecretFile) {
            $secret = (Get-Content $SecretFile -Encoding UTF8 -Raw).Trim()
        }
        $mcpPath = if ($secret) { "/mcp/$secret" } else { "/mcp" }
        $localUrl = "http://127.0.0.1:${listenPort}${mcpPath}"
        $publicUrl = ""

        if ($tunnelMode -eq "ngrok") {
            Write-Host "[2/2] 正在建立 ngrok 隧道…" -ForegroundColor Cyan
            $ngrokArgs = @("http")
            if ($cfg.ngrokDomain) { $ngrokArgs += "--url=$($cfg.ngrokDomain)" }
            $ngrokArgs += @("$listenPort", "--log=stdout")
            $tunnelProc = Start-Process -FilePath $tunnelBin -ArgumentList $ngrokArgs -WorkingDirectory $ScriptDir -RedirectStandardOutput $tunnelOutLog -RedirectStandardError $tunnelErrLog -NoNewWindow -PassThru

            if ($cfg.ngrokDomain) {
                Start-Sleep -Seconds 2
                if ($tunnelProc.HasExited) {
                    Write-Host "✗ ngrok 启动失败，请检查 Authtoken 或静态域名是否填写正确：" -ForegroundColor Red
                    if (Test-Path $tunnelOutLog) { Get-Content $tunnelOutLog -Encoding UTF8 -Tail 20 | Write-Host -ForegroundColor Yellow }
                    if (Test-Path $tunnelErrLog) { Get-Content $tunnelErrLog -Encoding UTF8 -Tail 20 | Write-Host -ForegroundColor Red }
                    return
                }
                $publicUrl = "https://$($cfg.ngrokDomain)$mcpPath"
            } else {
                for ($i = 0; $i -lt 30; $i++) {
                    Start-Sleep -Milliseconds 500
                    if ($tunnelProc.HasExited) { break }
                    try {
                        $tunnels = Invoke-RestMethod -Uri "http://127.0.0.1:4040/api/tunnels" -TimeoutSec 2
                        $httpsTunnel = $tunnels.tunnels | Where-Object { $_.public_url -like "https://*" } | Select-Object -First 1
                        if ($httpsTunnel) {
                            $publicUrl = "$($httpsTunnel.public_url.TrimEnd('/'))$mcpPath"
                            break
                        }
                    } catch {}
                }
            }
        } elseif ($tunnelMode -eq "cf-quick") {
            Write-Host "[2/2] 正在建立 Cloudflare 临时隧道（首次约需 3~8 秒）…" -ForegroundColor Cyan
            $cfArgs = @("tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:$listenPort")
            $tunnelProc = Start-Process -FilePath $tunnelBin -ArgumentList $cfArgs -WorkingDirectory $ScriptDir -RedirectStandardOutput $tunnelOutLog -RedirectStandardError $tunnelErrLog -NoNewWindow -PassThru

            for ($i = 0; $i -lt 40; $i++) {
                Start-Sleep -Milliseconds 500
                if ($tunnelProc.HasExited) { break }
                $logText = ""
                if (Test-Path $tunnelErrLog) { $logText += (Get-Content $tunnelErrLog -Encoding UTF8 -Raw -ErrorAction SilentlyContinue) }
                if (Test-Path $tunnelOutLog) { $logText += (Get-Content $tunnelOutLog -Encoding UTF8 -Raw -ErrorAction SilentlyContinue) }
                if ($logText -match '(https://[a-zA-Z0-9-]+\.trycloudflare\.com)') {
                    $publicUrl = "$($Matches[1])$mcpPath"
                    break
                }
            }
            if (-not $publicUrl) {
                Write-Host "✗ 未能获取 Cloudflare 临时隧道地址，请检查网络或代理：" -ForegroundColor Red
                if (Test-Path $tunnelErrLog) { Get-Content $tunnelErrLog -Encoding UTF8 -Tail 20 | Write-Host -ForegroundColor Yellow }
                return
            }
        } elseif ($tunnelMode -eq "cf-named") {
            Write-Host "[2/2] 正在建立 Cloudflare 固定隧道…" -ForegroundColor Cyan
            $cfArgs = @("tunnel", "--no-autoupdate", "run", "--token", $cfg.cfTunnelToken)
            $tunnelProc = Start-Process -FilePath $tunnelBin -ArgumentList $cfArgs -WorkingDirectory $ScriptDir -RedirectStandardOutput $tunnelOutLog -RedirectStandardError $tunnelErrLog -NoNewWindow -PassThru
            Start-Sleep -Seconds 2
            if ($tunnelProc.HasExited) {
                Write-Host "✗ Cloudflare 固定隧道启动失败，请检查 Tunnel Token 是否正确：" -ForegroundColor Red
                if (Test-Path $tunnelErrLog) { Get-Content $tunnelErrLog -Encoding UTF8 -Tail 20 | Write-Host -ForegroundColor Red }
                return
            }
            $publicUrl = "$($cfg.cfPublicUrl.TrimEnd('/'))$mcpPath"
        } else {
            Write-Host "[2/2] 当前为仅本机直连模式，跳过公网隧道。" -ForegroundColor DarkGray
        }

        $finalUrl = if ($publicUrl) { $publicUrl } else { $localUrl }
        $copied = $false
        try {
            Set-Clipboard -Value $finalUrl
            $copied = $true
        } catch {}

        Write-Host ""
        Write-Host "============================================" -ForegroundColor Green
        Write-Host "  ✓ 回声之桥已就绪！请保持本窗口开启" -ForegroundColor Green
        Write-Host "============================================" -ForegroundColor Green
        Write-Host "  酒馆目录 : $stRoot"
        Write-Host "  权限模式 : $(Get-ModeLabel $effectiveMode)（已加载 $($healthData.tools) 个工具）"
        Write-Host "  本机地址 : $localUrl"
        if ($publicUrl) {
            Write-Host "  公网地址 : $publicUrl" -ForegroundColor Yellow
        }
        if ($copied) {
            Write-Host ""
            Write-Host "  ★ 已自动将完整 MCP 地址复制到剪贴板，去 AI 设置页直接 Ctrl+V 粘贴即可！" -ForegroundColor Cyan
        }
        Write-Host ""
        Write-Host "  按 Ctrl+C 即可安全停止服务并关闭隧道。" -ForegroundColor DarkGray
        Write-Host "============================================" -ForegroundColor Green

        while ($true) {
            Start-Sleep -Seconds 1
            if ($serverProc.HasExited) {
                Write-Host "`n⚠ 本地 MCP 服务已停止（退出码 $($serverProc.ExitCode)）。" -ForegroundColor Yellow
                break
            }
            if ($tunnelProc -and $tunnelProc.HasExited) {
                Write-Host "`n⚠ 公网隧道进程已断开（退出码 $($tunnelProc.ExitCode)），请检查网络后重启。" -ForegroundColor Yellow
                break
            }
        }
    } finally {
        Write-Host ""
        Write-Host "正在停止回声之桥服务与隧道…" -ForegroundColor DarkGray
        if ($tunnelProc -and -not $tunnelProc.HasExited) {
            Stop-Process -Id $tunnelProc.Id -Force -ErrorAction SilentlyContinue
        }
        if ($serverProc -and -not $serverProc.HasExited) {
            Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
        }
        Write-Host "✓ 已安全停止。" -ForegroundColor Green
    }
}

# ==================== 主流程 ====================
Write-Banner

if ($Help) {
    Write-Host "直接双击 start-windows.bat 即可打开交互式控制台。"
    Write-Host "也支持命令行参数："
    Write-Host "  start-windows.bat --start                  跳过菜单直接启动"
    Write-Host "  start-windows.bat --config                 重新选择连接方式与权限模式"
    Write-Host "  start-windows.bat --mode creator|dev|full  本次临时切换权限模式"
    Write-Host "  start-windows.bat --github                 打开 GitHub 免密推送向导"
    Write-Host "  start-windows.bat --update                 一键更新到最新版本"
    Write-Host "  start-windows.bat --reset                  重新选择酒馆目录与全部配置"
    exit 0
}

if ($Update) {
    Invoke-SelfUpdate | Out-Null
    exit 0
}

if ($Github) {
    Invoke-GitHubWizard
    exit 0
}

if (-not (Ensure-Node)) {
    Read-Host "按回车键退出"
    exit 1
}

$cfg = Load-WinConfig
$stRoot = ""

if ($Root) {
    $stRoot = Resolve-ValidStRoot $Root
    if (-not $stRoot) { $stRoot = $Root }
} elseif (-not $Reset -and (Test-Path $RootFile)) {
    $saved = (Get-Content $RootFile -Encoding UTF8 -Raw).Trim()
    if ($saved -and (Test-Path $saved -PathType Container)) {
        $stRoot = $saved
    }
}

$isFirstRun = (-not $stRoot) -or (-not $cfg.tunnelMode)

if (-not $stRoot -or $Reset) {
    $stRoot = Select-SillyTavernRoot
}

if ($Config -or $Reset -or (-not $cfg.tunnelMode)) {
    $cfg = Configure-TunnelAndMode $cfg
}

if (-not $isFirstRun -and -not $Start -and -not $Config -and -not $Reset) {
    $res = Show-MainMenu -curRoot $stRoot -cfg $cfg
    $stRoot = $res.root
    $cfg = $res.cfg
}

Start-EchoBridgeService -stRoot $stRoot -cfg $cfg -listenPort $Port -overrideMode $Mode
