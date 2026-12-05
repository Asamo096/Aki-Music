; SPDX-License-Identifier: AGPL-3.0-or-later
;
; NSIS 自定义页：歌曲缓存目录（M5）
; 选择结果写入 $INSTDIR\cache-dir.txt，主进程启动时读取；
; 用户在应用设置里选择的目录会覆盖这个默认值。
;
; 该页只在安装器编译时定义；卸载器不引用这些函数，否则 makensis
; 会把未引用的 Function 当成警告并以 error 退出。
!ifndef BUILD_UNINSTALLER

!include nsDialogs.nsh
!include MUI2.nsh

Var CacheDir
Var CacheDirText
Var CacheDirBrowse

!macro customPageAfterChangeDir
  Page custom CacheDirPageCreate CacheDirPageLeave
!macroend

Function CacheDirPageCreate
  ; 升级/重装时优先沿用已有值；否则给一个可读的默认路径
  StrCpy $CacheDir ""
  IfFileExists "$INSTDIR\cache-dir.txt" 0 +7
    FileOpen $0 "$INSTDIR\cache-dir.txt" r
    FileRead $0 $CacheDir
    FileClose $0
    StrCpy $1 $CacheDir 1 -1
    StrCmp $1 "$\r" 0 +2
      StrCpy $CacheDir $CacheDir -1
    StrCpy $1 $CacheDir 1 -1
    StrCmp $1 "$\n" 0 +2
      StrCpy $CacheDir $CacheDir -1
  StrCmp $CacheDir "" 0 +2
    StrCpy $CacheDir "$APPDATA\aki-music\song-cache"

  !insertmacro MUI_HEADER_TEXT "歌曲缓存目录" "选择下载歌曲的缓存位置；安装后也可在设置中修改。"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "歌曲缓存文件将保存到："
  Pop $0
  ${NSD_CreateDirRequest} 0 32u 82% 14u "$CacheDir"
  Pop $CacheDirText
  ${NSD_CreateBrowseButton} 83% 32u 17% 14u "浏览..."
  Pop $CacheDirBrowse
  ${NSD_OnClick} $CacheDirBrowse CacheDirBrowseClick
  nsDialogs::Show
FunctionEnd

Function CacheDirBrowseClick
  ${NSD_GetText} $CacheDirText $0
  nsDialogs::SelectFolderDialog "选择歌曲缓存目录" "$0"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $CacheDirText "$0"
  ${EndIf}
FunctionEnd

Function CacheDirPageLeave
  ${NSD_GetText} $CacheDirText $CacheDir
FunctionEnd

!macro customInstall
  ${If} $CacheDir != ""
    FileOpen $0 "$INSTDIR\cache-dir.txt" w
    FileWrite $0 "$CacheDir"
    FileClose $0
  ${EndIf}
!macroend

!endif

; APP_UNASSOCIATE 只删除 OpenWithProgids 和 ProgID，不会清理
; Software\Classes\.ext 的默认值；卸载后系统会留下指向已删除 ProgID 的
; 默认关联。这里只删除确实由本应用写入的默认值，不碰用户后来改成的其他程序。
!macro AkiRemoveExtDefault EXT
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  StrCmp $0 "Aki Music Audio" 0 +2
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
!macroend

!macro customUnInstall
  SetShellVarContext all
  !insertmacro AkiRemoveExtDefault "mp3"
  !insertmacro AkiRemoveExtDefault "flac"
  !insertmacro AkiRemoveExtDefault "m4a"
  !insertmacro AkiRemoveExtDefault "wav"
  !insertmacro AkiRemoveExtDefault "ogg"
  !insertmacro AkiRemoveExtDefault "opus"
  !insertmacro AkiRemoveExtDefault "aac"
!macroend
