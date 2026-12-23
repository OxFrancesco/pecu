import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [tailwindcss()],
  build: { target: "es2023", sourcemap: false },
  server: { host: true, port: 5180 }
})
