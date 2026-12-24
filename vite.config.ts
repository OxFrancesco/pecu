import tailwindcss from "@tailwindcss/vite"
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [tailwindcss(), wgslVitePlugin()],
  build: { target: "es2023", sourcemap: false },
  server: { host: true, port: 5180 }
})
