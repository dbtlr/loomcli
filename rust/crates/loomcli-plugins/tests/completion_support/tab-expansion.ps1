# TabExpansion2 reports both the replacement and its UTF-16 span.
$ErrorActionPreference = 'Stop'
if ($env:LOOM_TEST_SCRIPT) { . $env:LOOM_TEST_SCRIPT } else { . $PROFILE }
$Line = $env:LOOM_TEST_LINE
try { $Completion = TabExpansion2 -inputScript $Line -cursorColumn $Line.Length }
catch {
    # PSReadLine swallows the no-match exception Cobra's empty result uses.
    $Inner = $_.Exception.InnerException
    if (-not ($Inner -is [System.ArgumentNullException] -and $Inner.ParamName -eq 'completionText')) { throw }
    $Completion = $null
}
if ($null -eq $Completion) {
    $Report = @{ index = $Line.Length; length = 0; matches = @() }
} else {
    $Found = @($Completion.CompletionMatches | ForEach-Object { @{ text = $_.CompletionText; tip = $_.ToolTip } })
    $Report = @{ index = $Completion.ReplacementIndex; length = $Completion.ReplacementLength; matches = $Found }
}
[Console]::Out.Write((ConvertTo-Json -Compress -Depth 3 -EscapeHandling EscapeNonAscii -InputObject $Report))
