param(
    [ValidateSet('lsnu_demo01','lsnu_demo02')][string]$Account='lsnu_demo01',
    [switch]$CopyPassword
)
$ErrorActionPreference='Stop'
$file=Join-Path (Split-Path -Parent $PSScriptRoot) '.env.business-demo.local'
$state=Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
$secure=ConvertTo-SecureString -String $state.protectedState
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $demo=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) | ConvertFrom-Json
    if ($demo.marker -ne 'LSNU-DEMO-20261128') { throw 'Demo state mismatch.' }
    $student=@($demo.students | Where-Object { $_.username -eq $Account })
    if ($student.Count -ne 1) { throw 'Demo account unavailable.' }
    if ($CopyPassword) {
        Set-Clipboard -Value $student[0].password
        Write-Output 'Demo password copied to clipboard; value not printed.'
    } else {
        [pscustomobject]@{Username=$student[0].username;StudentNo=$student[0].no;Purpose='非正式联调';PasswordStorage='Windows CurrentUser DPAPI'}
    }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secure.Dispose()
    $demo=$null
    $student=$null
}
