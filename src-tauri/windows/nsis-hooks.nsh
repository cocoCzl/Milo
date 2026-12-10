; Tauri CLI 2.11.4's APP_ASSOCIATE overwrites .ext's default value and
; APP_UNASSOCIATE restores an unconditional backup. Register an Open With
; candidate instead. Never write .ext defaults or Explorer UserChoice.
!define MILO_MARKDOWN_PROGID "io.github.milo.editor.Markdown"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\${MILO_MARKDOWN_PROGID}" "" "Markdown document"
  WriteRegStr SHCTX "Software\Classes\${MILO_MARKDOWN_PROGID}\DefaultIcon" "" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0'
  WriteRegStr SHCTX "Software\Classes\${MILO_MARKDOWN_PROGID}\shell\open\command" "" '$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\"'
  WriteRegBin SHCTX "Software\Classes\.md\OpenWithProgids" "${MILO_MARKDOWN_PROGID}" ""
  WriteRegBin SHCTX "Software\Classes\.markdown\OpenWithProgids" "${MILO_MARKDOWN_PROGID}" ""
  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Do not remove a registration subsequently owned by another install path.
  ReadRegStr $R0 SHCTX "Software\Classes\${MILO_MARKDOWN_PROGID}\shell\open\command" ""
  ${If} $R0 == '$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\"'
    DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "${MILO_MARKDOWN_PROGID}"
    DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "${MILO_MARKDOWN_PROGID}"
    DeleteRegKey /ifempty SHCTX "Software\Classes\.md\OpenWithProgids"
    DeleteRegKey /ifempty SHCTX "Software\Classes\.markdown\OpenWithProgids"
    DeleteRegKey /ifempty SHCTX "Software\Classes\.md"
    DeleteRegKey /ifempty SHCTX "Software\Classes\.markdown"
    DeleteRegKey SHCTX "Software\Classes\${MILO_MARKDOWN_PROGID}"
    !insertmacro UPDATEFILEASSOC
  ${EndIf}
!macroend
