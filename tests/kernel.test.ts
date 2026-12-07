import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Kernel, ReadPolicy } from "../plugin/mcp/kernel";

const dir = mkdtempSync(join(tmpdir(), "supergravity-kernel-"));
const workspace = join(dir, "workspace");
const plugin = join(dir, "plugin");
const granted = join(dir, "granted");
const secret = join(workspace, "secret");
for (const path of [join(workspace, "src"), plugin, granted, secret]) mkdirSync(path, { recursive: true });
writeFileSync(join(workspace, "src/a.ts"), "export const alpha = 1;\nexport const beta = 2;\n");
writeFileSync(join(workspace, "src/b.ts"), "const gamma = 3;\n");
writeFileSync(join(workspace, "notes.md"), "line1\nline2\nline3\n");
writeFileSync(join(secret, "key.txt"), "secret");
writeFileSync(join(plugin, "SKILL.md"), "skill");
writeFileSync(join(granted, "log.txt"), "granted");
writeFileSync(join(dir, "outside.txt"), "outside");
symlinkSync(join(dir, "outside.txt"), join(workspace, "escape.txt"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const policy = new ReadPolicy([workspace], [plugin], { allow: [`read_file(${granted})`], deny: [`read_file(${secret})`] });

describe("ReadPolicy", () => {
  test.each([
    ["a workspace file by relative path", "notes.md", true],
    ["a plugin file", join(plugin, "SKILL.md"), true],
    ["a read_file allow rule target", join(granted, "log.txt"), true],
    ["a file outside every root", join(dir, "outside.txt"), false],
    ["a workspace symlink pointing outside", "escape.txt", false],
    ["a .. escape", "../outside.txt", false],
    ["a denied path inside the workspace", "secret/key.txt", false],
  ])("%s", (_label, path, readable) => {
    if (readable) expect(policy.check(path)).toBeString();
    else expect(() => policy.check(path)).toThrow("Eval cannot read");
  });

  test("an ask rule blocks reads like a deny rule", () => {
    expect(() => new ReadPolicy([workspace], [], { ask: [`read_file(${secret})`] }).check("secret/key.txt")).toThrow("Eval cannot read");
  });

  test("read_file(*) allows everything except denied paths", () => {
    const open = new ReadPolicy([workspace], [], { allow: ["read_file(*)"], deny: [`read_file(${secret})`] });
    expect(open.check(join(dir, "outside.txt"))).toBeString();
    expect(() => open.check("secret/key.txt")).toThrow("Eval cannot read");
  });

  test("relative paths need a known workspace root", () => {
    expect(() => new ReadPolicy([], [], {}).check("notes.md")).toThrow("No workspace root");
  });
});

describe("Kernel", () => {
  const run = (kernel: Kernel, code: string) => kernel.run(code, 5_000);

  test("top-level declarations persist and the last expression is printed", async () => {
    const kernel = new Kernel(() => policy);
    expect(await run(kernel, "const count = 2; function twice(n) { return n * 2 }")).toEqual({ text: "(no output)", isError: false });
    expect(await run(kernel, "twice(count)")).toEqual({ text: "4", isError: false });
  });

  test("await cells run, print, and return values", async () => {
    const kernel = new Kernel(() => policy);
    const result = await run(kernel, 'const text = await tool.read({path: "notes.md", offset: 2, limit: 1}); print("got", text); return text.length');
    expect(result).toEqual({ text: "got line2\n5", isError: false });
  });

  test("the bridge reads, lists, globs and greps inside the policy", async () => {
    const kernel = new Kernel(() => policy);
    const result = await run(kernel, `
      const [files, entries, hits] = await Promise.all([
        tool.glob({pattern: "*.ts", path: "src"}),
        tool.ls({}),
        tool.grep({pattern: "const (alpha|gamma)", path: "src"}),
      ]);
      return JSON.stringify({ files, entries: entries.sort(), hits: hits.map(h => h.path + ":" + h.line).sort() })`);
    expect(JSON.parse(result.text)).toEqual({
      files: ["a.ts", "b.ts"],
      entries: ["escape.txt", "notes.md", "secret/", "src/"],
      hits: ["src/a.ts:1", "src/b.ts:1"],
    });
  });

  test("reads outside the policy fail inside the cell", async () => {
    const result = await run(new Kernel(() => policy), `await tool.read({path: "${join(dir, "outside.txt")}"})`);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Eval cannot read");
  });

  test("write-class tools point at agy's native tools", async () => {
    const result = await run(new Kernel(() => policy), 'await tool.bash({command: "ls"})');
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Use agy's native run_command tool");
  });

  test("host globals are not exposed", async () => {
    expect(await run(new Kernel(() => policy), "[typeof process, typeof Bun, typeof require, typeof fetch].join(',')"))
      .toEqual({ text: "undefined,undefined,undefined,undefined", isError: false });
  });

  test("a synchronous infinite loop times out", async () => {
    const result = await new Kernel(() => policy).run("while (true) {}", 200);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("timed out");
  });

  test("errors keep earlier output", async () => {
    const result = await run(new Kernel(() => policy), 'print("before"); throw new Error("boom")');
    expect(result.isError).toBe(true);
    expect(result.text).toStartWith("before\nError: boom");
  });
});
