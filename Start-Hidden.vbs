Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
rootDir = fso.GetParentFolderName(WScript.ScriptFullName)

extraArgs = ""
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/floating" Then
    extraArgs = " -WithFloating"
  End If
End If

cmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & rootDir & "\Start-Local.ps1"" -NoBrowser" & extraArgs
shell.Run cmd, 0, False
