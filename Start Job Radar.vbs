Option Explicit

Dim fso, shell, appDir, port, envFile, line, parts, url, healthUrl, i, dataDir

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
port = "3000"

' Read PORT from .env if present
If fso.FileExists(appDir & "\.env") Then
  Set envFile = fso.OpenTextFile(appDir & "\.env", 1)
  Do Until envFile.AtEndOfStream
    line = Trim(envFile.ReadLine)
    If Left(line, 5) = "PORT=" Then
      parts = Split(line, "=")
      If UBound(parts) >= 1 And Trim(parts(1)) <> "" Then
        port = Trim(parts(1))
      End If
    End If
  Loop
  envFile.Close
End If

url = "http://127.0.0.1:" & port
healthUrl = url & "/api/health"

Function IsServerReady(checkUrl)
  On Error Resume Next
  Dim http
  Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
  http.SetTimeouts 500, 500, 500, 500
  http.Open "GET", checkUrl, False
  http.Send
  If Err.Number = 0 And http.Status = 200 Then
    IsServerReady = True
  Else
    IsServerReady = False
  End If
  Err.Clear
  On Error GoTo 0
End Function

' If already running, just open the browser
If IsServerReady(healthUrl) Then
  shell.Run url, 1, False
  WScript.Quit 0
End If

' Ensure data directory exists for server log
dataDir = appDir & "\data"
If Not fso.FolderExists(dataDir) Then
  fso.CreateFolder(dataDir)
End If

' Launch Job Radar silently in background (window style 0 = hidden)
shell.CurrentDirectory = appDir
shell.Run "cmd.exe /c npm start > data\server.log 2>&1", 0, False

' Wait up to 15 seconds for server health check
For i = 1 To 30
  WScript.Sleep 500
  If IsServerReady(healthUrl) Then
    shell.Run url, 1, False
    WScript.Quit 0
  End If
Next

MsgBox "Job Radar did not respond on " & url & " within 15 seconds." & vbCrLf & _
       "Check " & appDir & "\data\server.log for details.", vbExclamation, "Job Radar"
