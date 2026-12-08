param([switch]$CopyPassword)
$ErrorActionPreference='Stop'
$file=Join-Path (Split-Path -Parent $PSScriptRoot) '.env.business-admin.local'
$state=Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
if ($state.scope -ne 'LSNU' -or $state.username -ne 'lsnu_admin') { throw 'Administrator state mismatch.' }
if ($CopyPassword) {
    $secure=ConvertTo-SecureString -String $state.protectedPassword
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { Set-Clipboard -Value ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)); Write-Output 'Administrator password copied to clipboard; value not printed.' }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() }
} else {
    [pscustomobject]@{Username=$state.username;School='乐山师范学院';Scope=$state.scope;Website='https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/';PasswordStorage='Windows CurrentUser DPAPI'}
}
