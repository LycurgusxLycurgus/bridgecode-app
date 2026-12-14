#!/usr/bin/env bash
# G14 (app-fixes): builds and silently installs this tree's installer (once per tree), then reads the
# Start menu shortcut and the exe's icon (G14.C1) and renders the installed app's splash (G14.C2).
cd "$(dirname "$0")/../.."
START=$(date +%s)
bash scripts/contracts/app-464-installed.sh || exit 1
powershell -NoProfile -Command '
Add-Type -AssemblyName System.Drawing
$exe = "$env:LOCALAPPDATA\Programs\bridgecode\Bridgecode.exe"
$lnk = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Bridgecode.lnk"
$b = [System.Drawing.Icon]::ExtractAssociatedIcon($exe).ToBitmap()
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
"G14.C1: shortcut written {0:u} · exe written {1:u} · shortcut icon {2} · exe icon plate {3} mark {4}" -f (Get-Item $lnk).LastWriteTimeUtc, (Get-Item $exe).LastWriteTimeUtc, $s.IconLocation, $b.GetPixel(0,0).Name, $b.GetPixel(16,4).Name
$c = @(Get-ChildItem "$env:LOCALAPPDATA\Packages\Microsoft.Windows.Search_cw5n1h2txyewy\LocalState\AppIconCache" -Recurse -Filter com_bridgecode_app -ErrorAction SilentlyContinue)
"G14.C1 search cache: " + $(if ($c.Count) { ($c | ForEach-Object { "{0} written {1:u}" -f $_.FullName, $_.LastWriteTimeUtc }) -join "; " } else { "no entry (search reads the icon again)" })
'
node scripts/contracts/app-fixes-splash.mjs
