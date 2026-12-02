!ifdef BUILD_UNINSTALLER
  Var /GLOBAL CleanDataCheckbox
  Var /GLOBAL CleanDataChecked
  Var /GLOBAL CustomDataRootDir

  !macro un.readDataRootHint CANDIDATE_FILE
    ${if} $CustomDataRootDir == ""
    ${andIf} ${FileExists} "${CANDIDATE_FILE}"
      ClearErrors
      FileOpen $R9 "${CANDIDATE_FILE}" r
      ${ifNot} ${Errors}
        FileReadUTF16LE $R9 $CustomDataRootDir
        FileClose $R9
        ${if} ${Errors}
          StrCpy $CustomDataRootDir ""
        ${endIf}
      ${endIf}
    ${endIf}
  !macroend

  !macro un.resolveCustomDataRoot
    StrCpy $CustomDataRootDir ""
    !insertmacro un.readDataRootHint "$APPDATA\${APP_FILENAME}\data-root.path"
    !ifdef APP_PRODUCT_FILENAME
      !insertmacro un.readDataRootHint "$APPDATA\${APP_PRODUCT_FILENAME}\data-root.path"
    !endif
    !ifdef APP_PACKAGE_NAME
      !insertmacro un.readDataRootHint "$APPDATA\${APP_PACKAGE_NAME}\data-root.path"
    !endif
  !macroend

  !macro customUnInit
    StrCpy $CleanDataChecked "${BST_UNCHECKED}"
  !macroend

  !macro customUnWelcomePage
    !insertmacro MUI_UNPAGE_WELCOME
    UninstPage custom un.CleanDataPageCreate un.CleanDataPageLeave

    Function un.CleanDataPageCreate
      !insertmacro MUI_HEADER_TEXT "清理本地缓存与数据" "选择卸载时是否一并删除本机保存的缓存与笔记数据"
      nsDialogs::Create 1018
      Pop $R0
      ${If} $R0 == error
        Abort
      ${EndIf}

      ${NSD_CreateLabel} 0u 0u 300u 26u "默认情况下，卸载「随记」会保留您的笔记数据、配置与附件，方便日后重装恢复。"
      Pop $R0

      ${NSD_CreateCheckbox} 0u 30u 300u 16u "同时删除全部本地缓存、配置与笔记数据（不可恢复）"
      Pop $CleanDataCheckbox
      ${NSD_SetState} $CleanDataCheckbox $CleanDataChecked

      ${NSD_CreateLabel} 12u 50u 288u 68u "勾选后将清理以下「随记」内部数据与缓存：$\r$\n• 应用配置与渲染/浏览器缓存（AppData）$\r$\n• 更新包下载缓存（LocalAppData\suiji-updater）$\r$\n• 若曾修改数据目录，仅清理其中的 notes、backups、attachments、suiji.db 与 settings.json，绝不删除其它外部源文件。"
      Pop $R0

      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      !insertmacro un.resolveCustomDataRoot
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}

      ${if} $CustomDataRootDir != ""
        ${NSD_CreateLabel} 12u 122u 288u 18u "当前自定义数据目录：$CustomDataRootDir"
        Pop $R0
      ${endif}

      nsDialogs::Show
    FunctionEnd

    Function un.CleanDataPageLeave
      ${NSD_GetState} $CleanDataCheckbox $CleanDataChecked
    FunctionEnd
  !macroend

  !macro customUnInstall
    ${ifNot} ${isUpdated}
      StrCpy $R8 "0"
      ClearErrors
      ${GetParameters} $R0
      ${GetOptions} $R0 "--delete-app-data" $R1
      ${ifNot} ${Errors}
        StrCpy $R8 "1"
      ${ElseIfNot} ${Silent}
      ${andIf} $CleanDataChecked == ${BST_CHECKED}
        StrCpy $R8 "1"
      ${endif}

      ${if} $R8 == "1"
        ${if} $installMode == "all"
          SetShellVarContext current
        ${endif}

        !insertmacro un.resolveCustomDataRoot

        ${if} $CustomDataRootDir != ""
        ${andIf} $CustomDataRootDir != "$APPDATA\${APP_FILENAME}"
        !ifdef APP_PRODUCT_FILENAME
          ${andIf} $CustomDataRootDir != "$APPDATA\${APP_PRODUCT_FILENAME}"
        !endif
        !ifdef APP_PACKAGE_NAME
          ${andIf} $CustomDataRootDir != "$APPDATA\${APP_PACKAGE_NAME}"
        !endif
          RMDir /r "$CustomDataRootDir\notes"
          RMDir /r "$CustomDataRootDir\backups"
          RMDir /r "$CustomDataRootDir\attachments"
          RMDir /r "$CustomDataRootDir\.suiji-migrating-tmp"
          Delete "$CustomDataRootDir\suiji.db"
          Delete "$CustomDataRootDir\suiji.db-wal"
          Delete "$CustomDataRootDir\suiji.db-shm"
          Delete "$CustomDataRootDir\settings.json"
          RMDir "$CustomDataRootDir"
        ${endif}

        RMDir /r "$APPDATA\${APP_FILENAME}"
        !ifdef APP_PRODUCT_FILENAME
          RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
        !endif
        !ifdef APP_PACKAGE_NAME
          RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
        !endif

        RMDir /r "$LOCALAPPDATA\${APP_FILENAME}"
        !ifdef APP_PRODUCT_FILENAME
          RMDir /r "$LOCALAPPDATA\${APP_PRODUCT_FILENAME}"
        !endif
        !ifdef APP_PACKAGE_NAME
          RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}"
        !endif
        RMDir /r "$LOCALAPPDATA\suiji-updater"
        RMDir /r "$LOCALAPPDATA\${APP_FILENAME}-updater"
        !ifdef APP_PACKAGE_NAME
          RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
        !endif

        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_FILENAME}"
        !ifdef APP_PACKAGE_NAME
          DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_PACKAGE_NAME}"
        !endif

        ${if} $installMode == "all"
          SetShellVarContext all
        ${endif}
      ${endif}
    ${endif}
  !macroend
!endif
