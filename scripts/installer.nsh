; K Music Player: extra installer steps (included by electron-builder, see "nsis.include").
;
; The audio types themselves are declared by "fileAssociations" (package.json): they make the app
; show up in "Open with". The lines below register it as an application with capabilities, which
; is what puts it in Windows Settings > Apps > Default apps, with every audio type it opens
; (Windows 11 then offers one "Set default" button). Nothing is forced: Windows leaves the choice of
; the default player to the user.

!macro kmpAudioType EXT
  WriteRegStr HKCU "Software\KMusicPlayer\Capabilities\FileAssociations" ".${EXT}" "KMusicPlayer.Audio"
!macroend

!macro customInstall
  WriteRegStr HKCU "Software\KMusicPlayer\Capabilities" "ApplicationName" "K Music Player"
  WriteRegStr HKCU "Software\KMusicPlayer\Capabilities" "ApplicationDescription" "Lecteur de musique"
  WriteRegStr HKCU "Software\KMusicPlayer\Capabilities" "ApplicationIcon" "$appExe,0"
  !insertmacro kmpAudioType "mp3"
  !insertmacro kmpAudioType "flac"
  !insertmacro kmpAudioType "m4a"
  !insertmacro kmpAudioType "aac"
  !insertmacro kmpAudioType "ogg"
  !insertmacro kmpAudioType "oga"
  !insertmacro kmpAudioType "opus"
  !insertmacro kmpAudioType "wav"
  WriteRegStr HKCU "Software\RegisteredApplications" "K Music Player" "Software\KMusicPlayer\Capabilities"
  ; tell Explorer that file associations changed
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "K Music Player"
  DeleteRegKey HKCU "Software\KMusicPlayer"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
