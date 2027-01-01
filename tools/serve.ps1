# Small static web server for local testing. Only this computer can reach it.
param([int]$Port = 8080)
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\') + '\'
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8' }
$server = New-Object System.Net.HttpListener
$server.Prefixes.Add("http://localhost:$Port/")
$server.Start()
Write-Output "http://localhost:$Port/"
try {
  while ($server.IsListening) {
    $ctx = $server.GetContext()
    try {
      $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
      if (-not $rel) { $rel = 'index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $root $rel))
      $type = $types[[IO.Path]::GetExtension($file)]
      # Only serve web files from inside the project folder.
      if ($type -and $file.StartsWith($root, 'OrdinalIgnoreCase') -and [IO.File]::Exists($file)) {
        $bytes = [IO.File]::ReadAllBytes($file)
        $ctx.Response.ContentType = $type
        $ctx.Response.Headers.Add('Cache-Control', 'no-store')
        $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      } else { $ctx.Response.StatusCode = 404 }
    } catch { Write-Output $_.Exception.Message } finally { try { $ctx.Response.Close() } catch {} }
  }
} finally { $server.Stop() }
