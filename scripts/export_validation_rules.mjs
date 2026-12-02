/** Generate glossary rule text from the exact browser libSBML tables, never hand-maintained text. */
import { isDeepStrictEqual } from "node:util";
import { readFile,writeFile } from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import createValidator from "../frontend/src/parsing/native/validator.mjs";
const root=fileURLToPath(new URL("../",import.meta.url));
const codes=JSON.parse(execFileSync("python3",["-c",String.raw`
import json,tomllib
from pathlib import Path
codes=set()
def visit(value):
 if isinstance(value,dict):
  codes.update(value.get('rules',[]))
  for item in value.values():visit(item)
 elif isinstance(value,list):
  for item in value:visit(item)
for path in Path('glossary').glob('*.toml'):visit(tomllib.loads(path.read_text()))
print(json.dumps(sorted(codes)))
`],{cwd:root,encoding:"utf8"}));
const binary = await readFile(new URL("../frontend/src/parsing/native/sbml4humans_validation.wasm",import.meta.url));
const runtime=await createValidator({instantiateWasm:(imports,receive)=>{
 WebAssembly.instantiate(binary,imports).then(({instance})=>receive(instance)); return {};
}});
const rules={};
const decoder = new TextDecoder();
for (const code of codes) {
  if (runtime._validation_rule(code)) throw new Error(`Unknown validation rule ${code}`);
  const pointer = runtime._validation_output_ptr() >>> 0;
  const bytes = runtime.HEAPU8.subarray(pointer, pointer + (runtime._validation_output_len() >>> 0));
  const { id, package: packageName, severity, message, section, ...extra } = JSON.parse(decoder.decode(bytes));
  rules[code] = { id, package: packageName, severity, message, section, ...extra };
}
const browserSource = JSON.parse(await readFile(new URL("../browser-source.json", import.meta.url), "utf8"));
const contents=JSON.stringify({generator:"scripts/export_validation_rules.mjs",libsbml:browserSource.libsbml.version,rules},null,2)+"\n";
const destination=new URL("../tools/validation-rules.json",import.meta.url);
if(process.argv.includes("--check")){
 const existing=JSON.parse(await readFile(destination,"utf8"));
 if(!isDeepStrictEqual(existing,JSON.parse(contents)))throw new Error("Validation rule snapshot differs from the browser validator. Regenerate it.");
 console.log(`${codes.length} validation rules match browser libSBML.`);
}else await writeFile(destination,contents);
