# 在全新解压目录执行 Godot 4.3 导入、启动、输入回放和动画资源往返检查。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Godot,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9_-]+$')][string]$Run
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../artifacts/qa/asset-quality')).Path
$executable = (Resolve-Path -LiteralPath $Godot).Path
$session = Join-Path $root "10/$Run"
$reported = & $executable --version
if ($LASTEXITCODE -or "$reported" -notmatch '^4\.3\.stable\.official\.77dcf97d8') {
    throw "Expected the verified Godot 4.3 console executable. Found $reported"
}
function Invoke-GodotVerification {
    param([string]$Project, [string]$Step, [string[]]$Arguments, [string]$Expected)
    $log = "$Project-$Step.log"
    & $executable --headless --path $Project @Arguments 2>&1 | Tee-Object -FilePath $log
    if ($LASTEXITCODE -or (Select-String -LiteralPath $log -Pattern 'ERROR:|SCRIPT ERROR|MISMATCH') -or
        ($Expected -and !(Select-String -LiteralPath $log -SimpleMatch $Expected))) {
        throw "Godot $Step failed. Inspect $log"
    }
}
foreach ($theme in @('spring','autumn')) {
    $project = Join-Path $session $theme
    $copy = Join-Path $session "$theme-check"
    if (!(Test-Path -LiteralPath "$project/project.godot") -or (Test-Path -LiteralPath "$project/.godot") -or (Test-Path -LiteralPath $copy)) {
        throw 'Use a fresh run directory created by export.ts.'
    }
    Invoke-GodotVerification $project import @('--import') ''
    Invoke-GodotVerification $project start @('--quit-after','3') ''
    Copy-Item -LiteralPath $project -Destination $copy -Recurse
    $qa = (New-Item -Path "$copy/qa" -ItemType Directory).FullName
    foreach ($test in @('replay.gd','resources.gd')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $test) -Destination $qa
    }
    Copy-Item -LiteralPath (Join-Path $root "09/preview/$theme-trace.json") -Destination "$qa/trace.json"
    Invoke-GodotVerification $copy run @('--script','res://qa/replay.gd','--quit-after','120') 'PASS 41'
    foreach ($step in @('edit','verify')) {
        Invoke-GodotVerification $copy $step @('--script','res://qa/resources.gd','--quit-after','120','--',$step) 'PASS 14'
    }
}
