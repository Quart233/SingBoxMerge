export async function loadData(url: string | URL): Promise<string> {
  const target = url instanceof URL ? url : new URL(url);
  if (target.protocol === "file:") {
    return await Deno.readTextFile(target);
  }
  const res = await fetch(target);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${target}: ${res.statusText}`);
  }
  return await res.text();
}
