!ifndef BUILD_UNINSTALLER
  Var t3AppWasRunning
!endif

!macro customAppRunningMessages
  !ifndef BUILD_UNINSTALLER
    StrCpy $t3AppWasRunning 1
  !endif
!macroend

!macro customInstall
  # Every install writes the shortcut again: Windows keeps showing the icon it cached for a shortcut
  # it already knows, so an install that changes the app's icon would otherwise keep the old one.
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    !insertmacro createMenuDirectory
    Delete "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  !endif
  # Windows search keeps its own copy of each app's icon, by app id, which no shell notice clears.
  ReadEnvStr $2 LOCALAPPDATA
  FindFirst $0 $1 "$2\Packages\Microsoft.Windows.Search_cw5n1h2txyewy\LocalState\AppIconCache\*"
  ${DoWhile} $1 != ""
    Delete "$2\Packages\Microsoft.Windows.Search_cw5n1h2txyewy\LocalState\AppIconCache\$1\com_bridgecode_app"
    FindNext $0 $1
  ${Loop}
  FindClose $0
  # SHCNE_ASSOCCHANGED: the shell drops its cached icons and reads them again.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  # The template relaunches after a silent install only with --force-run, which WinGet does not pass.
  ${If} ${Silent}
  ${AndIfNot} ${isForceRun}
  ${AndIf} $t3AppWasRunning == 1
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${EndIf}
!macroend
