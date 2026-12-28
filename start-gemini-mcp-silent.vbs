Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
cliPath = scriptDir & "\packages\proxy\dist\cli.js"
shell.CurrentDirectory = scriptDir
shell.Run "node """ & cliPath & """ --watch", 0, False
