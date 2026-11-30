/** Inspect model assets through the shared WASM reader, without Python SBML dependencies. */
import { readFile } from "node:fs/promises";
import { createReader } from "../frontend/vendor/sbml4humans-core/index.mjs";
const reader=await createReader();
try {
 const packages=new Set();
 for(const path of process.argv.slice(2)){
  const response=await reader.source(await readFile(path));
  for(const entry of Object.values(response.reports))for(const item of entry.report.document.packages)packages.add(item.prefix);
 }
 console.log(JSON.stringify([...packages].sort()));
}finally{reader.dispose();}
