# Tells Windows about ra3d: an entry in the Start menu, and ra3d as a browser that can be chosen
# in Settings > Apps > Default apps. Only for the current user, so nobody has to be administrator.
#
#   windows.ps1 -App <folder>            register, or bring up to date
#   windows.ps1 -App <folder> -Desktop   also put a shortcut on the desktop
#   windows.ps1 -App <folder> -Remove    take all of it away again
param([Parameter(Mandatory)] [string] $App, [switch] $Desktop, [switch] $Remove)
$ErrorActionPreference = 'Stop'

$exe = Join-Path $App 'ra3d.exe'
$startMenu = [Environment]::GetFolderPath('Programs')
$startLink = Join-Path $startMenu 'ra3d.lnk'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'ra3d.lnk'
$client = 'HKCU:\Software\Clients\StartMenuInternet\ra3d'
$class = 'HKCU:\Software\Classes\ra3dHTM'
$registered = 'HKCU:\Software\RegisteredApplications'

$shell = New-Object -ComObject WScript.Shell
function Set-Link($path) {
  $link = $shell.CreateShortcut($path)
  $link.TargetPath = $exe
  $link.Arguments = ''
  $link.WorkingDirectory = $App
  $link.IconLocation = Join-Path $App 'ra3d.ico'
  $link.Description = 'A browser with a map instead of tabs'
  $link.Save()
}
function Set-Key($path, $values) {
  New-Item -Path $path -Force | Out-Null # also empties a key that is there already
  foreach ($name in $values.Keys) { Set-ItemProperty -LiteralPath $path -Name $name -Value $values[$name] }
}

# The engine used to make this entry for a helper program that only works for LibreWolf itself.
$dead = Join-Path $startMenu 'ra3d Private Browsing.lnk'
if ((Test-Path $dead) -and $shell.CreateShortcut($dead).TargetPath -like "$App\*") { Remove-Item $dead }

if ($Remove) {
  foreach ($link in $startLink, $desktopLink) { if (Test-Path $link) { Remove-Item $link } }
  foreach ($key in $client, $class) { if (Test-Path $key) { Remove-Item $key -Recurse } }
  Remove-ItemProperty -LiteralPath $registered -Name 'ra3d' -ErrorAction SilentlyContinue
} else {
  Set-Link $startLink
  if ($Desktop -or (Test-Path $desktopLink)) { Set-Link $desktopLink }

  # What Windows runs for a link or a file. With -osint first, the engine accepts nothing but one
  # address after it, so a link cannot smuggle in other options.
  Set-Key $class @{ '(default)' = 'ra3d page'; 'URL Protocol' = '' }
  Set-Key "$class\DefaultIcon" @{ '(default)' = "$exe,0" }
  Set-Key "$class\shell\open\command" @{ '(default)' = "`"$exe`" -osint -url `"%1`"" }

  # What ra3d offers to open. The person chooses; nothing here changes the default browser.
  Set-Key $client @{ '(default)' = 'ra3d' }
  Set-Key "$client\DefaultIcon" @{ '(default)' = "$exe,0" }
  Set-Key "$client\shell\open\command" @{ '(default)' = "`"$exe`"" }
  Set-Key "$client\Capabilities" @{
    ApplicationName = 'ra3d'; ApplicationIcon = "$exe,0"; ApplicationDescription = 'A browser with a map instead of tabs'
  }
  Set-Key "$client\Capabilities\StartMenu" @{ StartMenuInternet = 'ra3d' }
  Set-Key "$client\Capabilities\URLAssociations" @{ http = 'ra3dHTM'; https = 'ra3dHTM' }
  Set-Key "$client\Capabilities\FileAssociations" @{ '.htm' = 'ra3dHTM'; '.html' = 'ra3dHTM'; '.pdf' = 'ra3dHTM' }
  if (-not (Test-Path $registered)) { New-Item -Path $registered | Out-Null } # shared with other programs: never emptied
  Set-ItemProperty -LiteralPath $registered -Name 'ra3d' -Value 'Software\Clients\StartMenuInternet\ra3d\Capabilities'
}

# Windows keeps its own copy of all this, and of the icons, until it is told to look again.
Add-Type -Namespace Ra3d -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int what, uint how, IntPtr a, IntPtr b);'
[Ra3d.Shell]::SHChangeNotify(0x08000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)
