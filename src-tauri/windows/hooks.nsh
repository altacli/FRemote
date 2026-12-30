; FRemote — Tauri v2 NSIS kurulum ve kaldırma kancaları
; Kurulum / güncelleme ve kaldırma öncesinde arka planda kalmış olabilecek
; fremote.exe ve fremote-server.exe süreçlerini sessizce sonlandırır;
; böylece "Error opening file for writing: fremote-server.exe" hatası önlenir.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Çalışan FRemote süreçleri kapatılıyor..."
  nsExec::ExecToLog 'taskkill /F /IM fremote-server.exe /T'
  nsExec::ExecToLog 'taskkill /F /IM fremote.exe /T'
  Sleep 600
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Çalışan FRemote süreçleri kapatılıyor..."
  nsExec::ExecToLog 'taskkill /F /IM fremote-server.exe /T'
  nsExec::ExecToLog 'taskkill /F /IM fremote.exe /T'
  Sleep 600
!macroend
