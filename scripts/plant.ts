// Puts one app file on a deployment (SITE is its address) to look at on a phone: bun scripts/plant.ts <app.ts> <title>
import { compile } from "../builder/compile.ts"
const built = await compile(await Bun.file(process.argv[2]!).text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const child = Bun.spawn(["bunx", "convex", "run", "testing:plant", JSON.stringify({ title: process.argv[3] ?? "Preview", ...built.value })], { stdout: "pipe", stderr: "inherit" })
console.log(`${process.env.SITE}/a/${JSON.parse(await new Response(child.stdout).text()).slug}`)
