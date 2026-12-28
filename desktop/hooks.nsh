!macro NSIS_HOOK_POSTINSTALL
  ; A Next.js route may move between builds. Never overlay two runtime trees.
  ClearErrors
  GetTempFileName $1 "$INSTDIR"
  IfErrors unpack_failed
  Delete "$1"
  CreateDirectory "$1"
  IfErrors unpack_failed
  nsExec::ExecToLog '"$WINDIR\Sysnative\tar.exe" -xf "$INSTDIR\runtime.zip" -C "$1"'
  Pop $0
  StrCmp $0 "0" done_unpack
  nsExec::ExecToLog '"$SYSDIR\tar.exe" -xf "$INSTDIR\runtime.zip" -C "$1"'
  Pop $0
  StrCmp $0 "0" done_unpack
  Goto discard_stage
  done_unpack:
  IfFileExists "$1\host.mjs" 0 discard_stage
  IfFileExists "$1\windows.pub" 0 discard_stage
  IfFileExists "$INSTDIR\runtime\*.*" 0 first_install
  IfFileExists "$INSTDIR\runtime\host.mjs" 0 discard_stage
  IfFileExists "$INSTDIR\runtime\windows.pub" 0 discard_stage
  ClearErrors
  GetTempFileName $2 "$INSTDIR"
  IfErrors discard_stage
  Delete "$2"
  Rename "$INSTDIR\runtime" "$2"
  IfErrors discard_stage
  Rename "$1" "$INSTDIR\runtime"
  IfErrors restore_runtime
  RMDir /r "$2"
  Goto installed
  restore_runtime:
  Rename "$2" "$INSTDIR\runtime"
  Goto discard_stage
  first_install:
  ClearErrors
  Rename "$1" "$INSTDIR\runtime"
  IfErrors discard_stage installed
  discard_stage:
  RMDir /r "$1"
  unpack_failed:
  Abort "PixelForge runtime extraction failed. Check disk space and Windows tar.exe."
  installed:
  Delete "$INSTDIR\runtime.zip"
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\runtime\host.mjs" 0 skip_cleanup
  IfFileExists "$INSTDIR\runtime\windows.pub" 0 skip_cleanup
  RMDir /r "$INSTDIR\runtime"
  skip_cleanup:
!macroend
