; مثبّت وّهْب ليكس | WHB Lex — Windows x64
; يُبنى بـ NSIS الأصلي من مجلد release/win-unpacked (بدون الحاجة إلى Wine).
Unicode true
!include "MUI2.nsh"

!define APP_NAME "وَهْب ليكس | WHB Lex"
!define APP_EXE "WHB-Lex.exe"
!define APP_VERSION "1.0.0"
!define APP_PUBLISHER "وَهْب ليكس | WHB Lex"
!ifndef ROOT
!define ROOT ".."
!endif

Name "${APP_NAME}"
OutFile "${ROOT}/release/WHB-Lex-Setup-1.0.0.exe"
InstallDir "$LOCALAPPDATA\Programs\WHB Lex"
InstallDirRegKey HKCU "Software\WHB Lex" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP_NAME}"

VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1025 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1025 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1025 "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey /LANG=1025 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=1025 "FileDescription" "مثبّت ${APP_NAME} — مكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت"
VIAddVersionKey /LANG=1025 "LegalCopyright" "Copyright © 2026 ${APP_PUBLISHER}"

!define MUI_ICON "${ROOT}/build\icon.ico"
!define MUI_UNICON "${ROOT}/build\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "${APP_NAME}"
!define MUI_WELCOMEPAGE_TEXT "سيثبّت هذا المعالج ${APP_NAME} على جهازك.$\r$\n$\r$\nمكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت.$\r$\n$\r$\nانقر «التالي» للمتابعة."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "تشغيل ${APP_NAME} الآن"
!define MUI_FINISHPAGE_LINK "الدعم الفني والمبيعات: 771931327 - 738443876"
!define MUI_FINISHPAGE_LINK_LOCATION "https://wa.me/967771931327"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

Section "تثبيت ${APP_NAME}" SecInstall
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "${ROOT}/release\win-unpacked\*.*"

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\إلغاء التثبيت.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\WHB Lex" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\WHBLex"
  DeleteRegKey HKCU "Software\WHB Lex"
  ; البيانات (قاعدة البيانات والنسخ الاحتياطية) لا تُحذف — تبقى في مجلد بيانات المستخدم
  RMDir /r "$INSTDIR"
SectionEnd
