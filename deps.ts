// deps.ts
const entry = Deno.args[0] || "main.ts";

const cmd = new Deno.Command(Deno.execPath(), {
  args: ["info", "--json", entry],
});

const { success, stdout, stderr } = await cmd.output();
if (!success) {
  console.error(new TextDecoder().decode(stderr));
  Deno.exit(1);
}

const data = JSON.parse(new TextDecoder().decode(stdout));

// 为每个模块分配唯一的合法 Mermaid ID（如 N0, N1...）
const ids = new Map<string, string>();
const getNode = (specifier: string) => {
  if (!ids.has(specifier)) {
    ids.set(specifier, `N${ids.size}`);
  }
  const id = ids.get(specifier)!;
  const label = specifier.split("/").pop() || specifier;
  return `${id}["${label}"]`;
};

const lines = ["graph TD"];

for (const mod of data.modules ?? []) {
  if (!mod.dependencies) continue;
  const fromNode = getNode(mod.specifier);

  for (const dep of mod.dependencies) {
    const target = dep.code?.specifier || dep.type?.specifier;
    if (target) {
      const toNode = getNode(target);
      lines.push(`  ${fromNode} --> ${toNode}`);
    }
  }
}

// 去重并输出标准换行格式
console.log([...new Set(lines)].join("\n"));
