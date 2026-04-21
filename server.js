import { createServer } from "http";
import { createReadStream, existsSync, statSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const distPath = join(__dirname, "dist");

const PUBLIC_PORT = parseInt(process.env.PUBLIC_PORT ?? "5173");
const ADMIN_PORT  = parseInt(process.env.ADMIN_PORT  ?? "5174");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js":   "application/javascript",
  ".css":  "text/css",
  ".json": "application/json",
  ".png":  "image/png",
  ".ico":  "image/x-icon",
  ".svg":  "image/svg+xml",
  ".woff2": "font/woff2",
};

function serveFile(filePath, res) {
  const contentType = MIME[extname(filePath)] ?? "application/octet-stream";
  res.writeHead(200, { "Content-Type": contentType });
  createReadStream(filePath).on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end("Server error");
  }).pipe(res);
}

function makeHandler(allowAdmin) {
  return (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;

    if (!allowAdmin && pathname.startsWith("/admin")) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }

    // On the admin server, landing on / redirects to /admin so the
    // admin subdomain goes straight to the settings panel.
    // Preserve the query string so OAuth callbacks (?code=&state=) survive.
    if (allowAdmin && pathname === "/") {
      const search = new URL(req.url, "http://localhost").search;
      res.writeHead(302, { Location: "/admin" + search });
      res.end();
      return;
    }

    const filePath = join(distPath, pathname);
    const isFile = existsSync(filePath) && !statSync(filePath).isDirectory();
    serveFile(isFile ? filePath : join(distPath, "index.html"), res);
  };
}

createServer(makeHandler(false)).listen(PUBLIC_PORT, () => {
  console.log(`Public server (no admin): http://localhost:${PUBLIC_PORT}`);
});

createServer(makeHandler(true)).listen(ADMIN_PORT, () => {
  console.log(`Admin server:             http://localhost:${ADMIN_PORT}`);
});
