; A directory can remain busy briefly after extraction or after the old name is released.
; Retry only the same rename. Never copy over a partly installed runtime.
!macro PF_RENAME source target label failure
  StrCpy $3 60
  ${label}_retry:
  ClearErrors
  Rename "${source}" "${target}"
  IfErrors 0 ${label}_done
  IntOp $3 $3 - 1
  IntCmp $3 0 ${failure}
  Sleep 250
  Goto ${label}_retry
  ${label}_done:
!macroend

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
  !insertmacro PF_RENAME "$INSTDIR\runtime" "$2" park_previous discard_stage
  !insertmacro PF_RENAME "$1" "$INSTDIR\runtime" activate restore_runtime
  RMDir /r "$2"
  Goto installed
  restore_runtime:
  !insertmacro PF_RENAME "$2" "$INSTDIR\runtime" rollback restore_failed
  Goto discard_stage
  restore_failed:
  Abort "Cannot restore the old runtime. Close PixelForge and rename $2 to $INSTDIR\runtime."
  first_install:
  !insertmacro PF_RENAME "$1" "$INSTDIR\runtime" activate_fresh discard_stage
  Goto installed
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
