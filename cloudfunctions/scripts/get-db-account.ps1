param(
    [Parameter(Mandatory=$true)]
    [ValidateSet('sports_superadmin','sports_migrator','sports_app')]
    [string]$Account,
    [switch]$CopyPassword,
    [switch]$CopyConnectionString
)
$ErrorActionPreference='Stop'
if ($CopyPassword -and $CopyConnectionString) { throw 'Choose one clipboard operation.' }
$credentialName=if ($Account -eq 'sports_superadmin') { '.env.plan-b-superadmin.local' } else { '.env.plan-b-accounts.local' }
$credentialPath=Join-Path (Split-Path -Parent $PSScriptRoot) $credentialName
$state=Get-Content -LiteralPath $credentialPath -Raw | ConvertFrom-Json
$entry=@($state.accounts | Where-Object { $_.name -eq $Account -and $_.status -eq 'created' })
if ($entry.Count -ne 1 -or $state.instanceId -ne 'postgres-3wcf5w26') { throw 'Account state mismatch.' }
if ($CopyPassword -or $CopyConnectionString) {
    $secure=ConvertTo-SecureString -String $entry[0].protectedPassword
    $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $secret=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        $clipboardValue=if ($CopyConnectionString) {
            'postgresql://{0}:{1}@172.17.0.12:5432/postgres-3wcf5w26' -f $Account,[Uri]::EscapeDataString($secret)
        } else { $secret }
        Set-Clipboard -Value $clipboardValue
        Write-Output 'Copied to the Windows clipboard; value is not printed. Clear clipboard after use.'
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $secret=$null; $clipboardValue=$null; $secure.Dispose()
    }
} else {
    [pscustomobject]@{Account=$Account;Database='postgres-3wcf5w26';Host='172.17.0.12';Port=5432;SslMode='verify-full';PasswordStorage='Windows CurrentUser DPAPI';Status=$entry[0].status}
}
