Unicode True
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor zlib
SetOverwrite on
CRCCheck on
ShowInstDetails nevershow
ShowUninstDetails nevershow

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!ifdef RELAY_TRIAL
!define APP "Relay 机械臂工作台 ${PREVIEW_SERIES} 试用版"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Relay.ArmWorkbench.Preview${PREVIEW_SERIES}"
!define PRODUCT "${PREVIEW_PRODUCT}"
!define FOLDER "Relay Arm Preview ${PREVIEW_SERIES}"
!else
!define FOLDER "Relay Arm"
!define APP "Relay 机械臂工作台"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Relay.ArmWorkbench"
!define PRODUCT "{C64B45CB-934D-4E49-A4ED-C80CE70C25EA}"
!endif
!define ENTRY "${APP}.lnk"
!define MUI_ICON "..\native\relay.ico"
!define MUI_UNICON "..\native\relay.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 ${APP}"
!define MUI_WELCOMEPAGE_TEXT "Relay ${VERSION} 提供六轴模型预览、键鼠映射、轨迹回放和负载估算。工作台使用本地模拟信号。可选的手柄观察仅用于查看输入，程序不控制实物。$\r$\n$\r$\n将为当前用户安装，无需另装 Qt、Node.js 或 Python。可在下一步更改安装位置。$\r$\n$\r$\n如已打开 Relay，请先保存录制并退出。"
!define MUI_FINISHPAGE_TITLE "Relay 已安装"
!define MUI_FINISHPAGE_TEXT "今后可从开始菜单打开「${APP}」。安装目录中的「先读我.html」提供图文说明和示例。"
!define MUI_FINISHPAGE_RUN
!ifdef RELAY_TRIAL
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!endif
!define MUI_FINISHPAGE_RUN_TEXT "立即打开 Relay"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchRelay
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "在桌面创建快捷方式"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION PinDesktop
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择当前用户可写的独立文件夹，可选择其他磁盘。安装时仅写入 Relay 的程序和示例。卸载时将保留 RelayData 中的个人模型和偏好设置。"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将卸载 ${APP} 及其快捷方式。请先退出程序。RelayData 中的个人模型与偏好设置将保留在原处。"
!define MUI_UNFINISHPAGE_TEXT "已移除 Relay 的程序文件。个人模型与偏好设置将保留在原来的 RelayData 文件夹中。"

Name "${APP} ${VERSION}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\${FOLDER}"
BrandingText "Relay   ·   ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "CompanyName" "Relay Contributors"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP} 安装向导"
VIAddVersionKey /LANG=2052 "ProductName" "${APP}"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Relay Contributors"

!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ValidatePage
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

Var Prior
Var Problem
Var DesktopLink

Function .onInit
  SetShellVarContext current
  SetRegView 64
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "请使用 64 位 Windows。其他系统可打开单文件离线版。" /SD IDOK
    SetErrorLevel 20
    Abort
  ${EndIf}
!ifdef RELAY_TRIAL
  ; 为首次安装建议 D 盘，保留用户在 /D= 指定的目录。
  ${If} $INSTDIR == "$LOCALAPPDATA\Programs\${FOLDER}"
  ${AndIf} ${FileExists} "D:\."
    StrCpy $INSTDIR "D:\Programs\Relay-${PREVIEW_SERIES}-Preview"
  ${EndIf}
!endif
  ReadRegStr $Prior HKCU "${APPKEY}" "InstallLocation"
  ${If} $Prior != ""
    StrCpy $INSTDIR "$Prior"
  ${EndIf}
FunctionEnd

; 允许全新目录、卸载后仅剩 RelayData 的目录，以及由本安装器维护的目录。
Function CheckDirectory
  StrCpy $Problem ""
  ; GetFullPathName 在目标尚不存在时会清空结果。只对已有目录做路径展开。
  ${If} ${FileExists} "$INSTDIR\."
    GetFullPathName $INSTDIR "$INSTDIR"
  ${EndIf}
  ${GetRoot} "$INSTDIR" $0
  StrLen $1 "$INSTDIR"
  ${If} $0 == ""
  ${OrIf} $0 == "$INSTDIR"
  ${OrIf} "$0\" == "$INSTDIR"
  ${OrIf} $1 > 168
  ${OrIf} $1 < 4
    StrCpy $Problem "请选择磁盘中的独立文件夹，并缩短过长的路径。"
    Return
  ${EndIf}
  ${If} $Prior != ""
  ${AndIf} $Prior != "$INSTDIR"
    StrCpy $Problem "本机已有安装。请使用原安装位置，或先在系统设置中卸载旧版。"
    Return
  ${EndIf}
  ReadINIStr $0 "$INSTDIR\Relay-install.ini" "Product" "Id"
  ${If} $0 == "${PRODUCT}"
    ${If} ${FileExists} "$INSTDIR\Windows\Relay.exe"
      ClearErrors
      FileOpen $1 "$INSTDIR\Windows\Relay.exe" a
      ${If} ${Errors}
        StrCpy $Problem "无法更新程序。请先保存录制并关闭 Relay，确认安装目录可写。"
      ${Else}
        FileClose $1
      ${EndIf}
    ${EndIf}
    Return
  ${EndIf}
  ClearErrors
  StrCpy $1 ""
  FindFirst $0 $1 "$INSTDIR\*"
  ${If} ${Errors}
    ClearErrors
    Return
  ${EndIf}
  ${DoWhile} $1 != ""
    ${If} $1 != "."
    ${AndIf} $1 != ".."
!ifndef RELAY_TRIAL
    ${AndIf} $1 != "RelayData"
!endif
      StrCpy $Problem "这个文件夹中已有其他文件。请选择一个独立的空文件夹，以免覆盖数据。"
      ${ExitDo}
    ${EndIf}
    FindNext $0 $1
  ${Loop}
  FindClose $0
  ClearErrors
FunctionEnd

Function ValidatePage
  Call CheckDirectory
  ${If} $Problem != ""
    MessageBox MB_ICONEXCLAMATION "$Problem" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Function LaunchRelay
  SetOutPath "$INSTDIR\Windows"
  ExecShell "open" "$INSTDIR\Windows\Relay.exe"
FunctionEnd

Function PinDesktop
  SetOutPath "$INSTDIR\Windows"
  ${IfNot} ${FileExists} "$DESKTOP\${ENTRY}"
    ClearErrors
    CreateShortCut "$DESKTOP\${ENTRY}" "$INSTDIR\Windows\Relay.exe" "" "$INSTDIR\Windows\Relay.exe" 0
    ${IfNot} ${Errors}
      WriteINIStr "$INSTDIR\Relay-install.ini" "Links" "Desktop" "$DESKTOP\${ENTRY}"
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Relay"
  Call CheckDirectory
  ${If} $Problem != ""
    MessageBox MB_ICONSTOP "$Problem" /SD IDOK
    SetErrorLevel 21
    Abort
  ${EndIf}
  ClearErrors
  SetOutPath "$INSTDIR"
  WriteINIStr "$INSTDIR\Relay-install.ini" "Product" "Id" "${PRODUCT}"
  ${If} ${Errors}
    SetErrorLevel 22
    Abort "无法写入文件。请选择可写的安装目录。"
  ${EndIf}
  !include "${BUNDLE}\install.nsh"
  ${If} ${Errors}
    SetErrorLevel 23
    Abort "部分文件未能安装。请检查磁盘空间与目录权限后重试。"
  ${EndIf}
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APPKEY}" "Publisher" "Relay Contributors"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\Windows\Relay.exe,0"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "URLInfoAbout" "https://github.com/Richardxrz/arm-controller"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APPKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${APPKEY}" "EstimatedSize" ${SIZE_KIB}
  ${If} ${Errors}
    SetErrorLevel 24
    Abort "无法完成卸载信息注册。"
  ${EndIf}
  SetOutPath "$INSTDIR\Windows"
  ${IfNot} ${FileExists} "$SMPROGRAMS\${ENTRY}"
    ClearErrors
    CreateShortCut "$SMPROGRAMS\${ENTRY}" "$INSTDIR\Windows\Relay.exe" "" "$INSTDIR\Windows\Relay.exe" 0
    ${IfNot} ${Errors}
      WriteINIStr "$INSTDIR\Relay-install.ini" "Links" "Menu" "$SMPROGRAMS\${ENTRY}"
    ${EndIf}
  ${EndIf}
SectionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  ReadINIStr $0 "$INSTDIR\Relay-install.ini" "Product" "Id"
  ReadRegStr $1 HKCU "${APPKEY}" "InstallLocation"
  ${If} $0 != "${PRODUCT}"
  ${OrIf} $1 != "$INSTDIR"
    MessageBox MB_ICONSTOP "没有匹配的 Relay 安装记录。未删除任何文件。" /SD IDOK
    SetErrorLevel 30
    Abort
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\Windows\Relay.exe"
    ClearErrors
    FileOpen $2 "$INSTDIR\Windows\Relay.exe" a
    ${If} ${Errors}
      MessageBox MB_ICONSTOP "请先退出 Relay 再卸载。" /SD IDOK
      SetErrorLevel 31
      Abort
    ${EndIf}
    FileClose $2
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetOutPath "$TEMP"
  ReadINIStr $DesktopLink "$INSTDIR\Relay-install.ini" "Links" "Desktop"
  ${If} $DesktopLink == "$DESKTOP\${ENTRY}"
    Delete "$DESKTOP\${ENTRY}"
  ${EndIf}
  ReadINIStr $0 "$INSTDIR\Relay-install.ini" "Links" "Menu"
  ${If} $0 == "$SMPROGRAMS\${ENTRY}"
    Delete "$SMPROGRAMS\${ENTRY}"
  ${EndIf}
  ; 只移除构建时逐一列出的文件。非空目录、用户模型和个人文件始终保留。
  !include "${BUNDLE}\uninstall.nsh"
  DeleteRegKey HKCU "${APPKEY}"
  Delete "$INSTDIR\Relay-install.ini"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
