# 只运行于指定的隔离副本。在打开的编辑器内按 F5。
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Godot,
 [Parameter(Mandatory)][ValidatePattern('^[a-z0-9_-]+$')][string]$Run,
 [Parameter(Mandatory)][ValidatePattern('^[a-z0-9_-]+$')][string]$Name
)
$ErrorActionPreference='Stop'
$dir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../artifacts/qa/asset-quality/10')).Path
$g=(Resolve-Path -LiteralPath $Godot).Path
$target=Join-Path $dir 'desktop-proof'
$record=Get-Content -Raw -Encoding UTF8 "$dir/$Run/results.json"|ConvertFrom-Json|Where-Object tag -eq 'autumn'
if(!$record -or (Get-FileHash "$dir/$Run/autumn.zip").Hash -ne $record.sha){throw 'Invalid source ZIP'}
$p=Join-Path $target $Name
if(Test-Path $p){throw 'Choose an unused name'}
Expand-Archive -LiteralPath "$dir/$Run/autumn.zip" -DestinationPath $p
& $g --headless --path $p --import
if($LASTEXITCODE){throw 'Import failed'}
New-Item -ItemType Directory -Force -Path "$p/addons/verify","$p/.proof"|Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/desktop-input.gd" -Destination "$p/addons/verify/exercise.gd"
Copy-Item -LiteralPath "$PSScriptRoot/desktop-editor.gd" -Destination "$p/addons/verify/editor.gd"
@'
[plugin]
name="PixelForge QA"
description="Isolated editor import and input check"
author="PixelForge"
version="1"
script="editor.gd"
'@|Set-Content -Encoding utf8 "$p/addons/verify/plugin.cfg"
if(!(Select-String -LiteralPath "$p/project.godot" -SimpleMatch 'addons/verify')){
@'

[autoload]
NativeQA="*res://addons/verify/exercise.gd"
[editor_plugins]
enabled=PackedStringArray("res://addons/verify/plugin.cfg")
'@|Add-Content -Encoding utf8 "$p/project.godot"
}
foreach ($tag in 'saved','reopen'){
    & $g --editor --path $p --single-window --log-file "$target/$Name-$tag.log"
    if($LASTEXITCODE -or !(Test-Path "$p/.proof/$tag.json") -or (Select-String -Path "$target/$Name-$tag.log" -Pattern 'ERROR:')){throw 'Check editor evidence'}
}
if(!(Get-Content -Raw "$p/.proof/desktop.json"|ConvertFrom-Json).passed){throw 'Check interaction proof'}
