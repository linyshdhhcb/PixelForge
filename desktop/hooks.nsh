!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$INSTDIR\runtime"
  nsExec::ExecToLog '"$WINDIR\Sysnative\tar.exe" -xf "$INSTDIR\runtime.zip" -C "$INSTDIR\runtime"'
  Pop $0
  StrCmp $0 "0" done_unpack
  nsExec::ExecToLog '"$SYSDIR\tar.exe" -xf "$INSTDIR\runtime.zip" -C "$INSTDIR\runtime"'
  Pop $0
  StrCmp $0 "0" done_unpack
  Abort "PixelForge runtime extraction failed. Check disk space and Windows tar.exe."
  done_unpack:
  Delete "$INSTDIR\runtime.zip"
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\runtime\host.mjs" 0 skip_cleanup
  IfFileExists "$INSTDIR\runtime\windows.pub" 0 skip_cleanup
  RMDir /r "$INSTDIR\runtime"
  skip_cleanup:
!macroend
