// Round 18 local test helper: stands in for Formcarry (/fc) and the FormSubmit owner copy (/notify) so e2e runs never
// post real leads or email anyone. Logs each JSON or form body as one line to the file given as argv[3].
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
const port = Number(process.argv[2] || 9997);
const log = process.argv[3] || "/tmp/mock-lead-delivery.jsonl";
createServer(async (req, res) => {
  const request = new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body: req.method === "POST" ? req : undefined, duplex: "half" });
  let fields = {};
  try {
    const type = req.headers["content-type"] || "";
    if (type.includes("json")) fields = await request.json();
    else for (const [k, v] of (await request.formData()).entries()) fields[k] = typeof v === "string" ? v : `[file ${v.name}]`;
  } catch {
    // unreadable body: log it empty
  }
  appendFileSync(log, JSON.stringify({ path: req.url, fields }) + "\n");
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(req.url.startsWith("/notify") ? { success: "true", message: "sent" } : { code: 200, status: "success" }));
}).listen(port, () => console.log(`mock lead delivery on ${port}`));
