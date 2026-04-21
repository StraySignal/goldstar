import { createServer } from "http";
import { createReadStream, existsSync, statSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const distPath = join(__dirname, "dist");
const PORT = parseInt(process.env.PORT ?? "3000");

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

createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const filePath = join(distPath, pathname);
  const isFile = existsSync(filePath) && !statSync(filePath).isDirectory();
  serveFile(isFile ? filePath : join(distPath, "index.html"), res);
}).listen(PORT, () => {
  console.log(`dstash-panel: http://localhost:${PORT}`);
});
