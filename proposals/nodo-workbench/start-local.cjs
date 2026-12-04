const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = portIndex < 0 ? 3000 : Number(args[portIndex + 1]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error('Invalid port (1024-65535).'); process.exit(1); }
const root = __dirname;
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8', '.md':'text/plain; charset=utf-8' };
const server = http.createServer((req, res) => {
  if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); res.end('Invalid URL'); return; }
  if (pathname === '/') { res.writeHead(302, {Location:'/project-workbench.html?view=dashboard'}); res.end(); return; }
  const file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep) || pathname.split(/[\\/]/).some(p => p.startsWith('.'))) { res.writeHead(403); res.end(); return; }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store', 'Content-Length':stat.size});
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(file); stream.on('error', () => res.destroy()); stream.pipe(res);
  });
});
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? 'Port in use. Try: node start-local.cjs --port 3002' : error.message); process.exitCode=1; });
server.listen(port, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + port + '/project-workbench.html?view=dashboard';
  console.log('NODO local: ' + url + '\nKeep this window open. Ctrl+C stops the server.');
  if (!args.includes('--no-open')) {
    const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const params = process.platform === 'win32' ? ['/c','start','',url] : [url];
    const child = spawn(command, params, {stdio:'ignore', detached:true});
    child.on('error', () => console.log('Open the URL above in your browser.')); child.unref();
  }
});
