; 자동 업데이트용으로 설치 파일 사본(약 100MB)이 남는데, 자동 업데이트를 쓰지 않으므로 지운다.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\cutly-updater"
!macroend
