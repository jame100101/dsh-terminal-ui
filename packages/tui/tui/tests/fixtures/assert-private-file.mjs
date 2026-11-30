import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync } from 'node:fs'

export function assertPrivateFile(file) {
  const stat = lstatSync(file)
  assert.ok(stat.isFile())
  assert.equal(stat.nlink, 1)
  if (process.platform !== 'win32') {
    assert.equal(stat.mode & 0o777, 0o600)
    return
  }

  // NTFS files inherit the user temp directory's ACL. stat.mode only exposes writability.
  const broadReaders = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $acl = [System.IO.File]::GetAccessControl($env:DSH_TEST_FILE)
    $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    $read = [System.Security.AccessControl.FileSystemRights]::ReadData
    foreach ($rule in $rules) {
      if ($rule.AccessControlType -eq 'Allow' -and ($rule.FileSystemRights -band $read) -and
          $rule.IdentityReference.Value -in 'S-1-1-0','S-1-5-11','S-1-5-32-545') {
        $rule.IdentityReference.Value
      }
    }
  `], { encoding: 'utf8', env: { ...process.env, DSH_TEST_FILE: file } })
  assert.equal(broadReaders.trim(), '', 'private file grants read access to a broad Windows group')
}
