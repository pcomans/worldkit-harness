// No directory access or listing. Only prebuilt synthetic buffers.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

const {files,log,fault} = workerData;
const server = createServer((request,response)=>{
  const path = request.url.slice(1);
  const entry = files.get(path);
  const mode = Atomics.load(fault,0);
  const index = path.startsWith("indexes/");
  const status = request.method!=="GET" ? 405 : mode===1 ? 503 : !entry ? 404 : 200;
  let body = status===200 ? Buffer.from(entry) : Buffer.alloc(0);
  const size = body.length;
  if (size && mode===(index ? 2 : 3)) body[0]^=1;
  if (size && mode===4 && !index) body = body.subarray(0,size-1);
  appendFileSync(log,JSON.stringify({path,method:request.method,bytes:body.length,status})+"\n");
  response.writeHead(status,{"Content-Length":size,"Connection":"close"});
  response.end(body);
});
server.listen(0,"127.0.0.1",()=>parentPort.postMessage(server.address().port));
