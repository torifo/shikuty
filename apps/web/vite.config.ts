import { defineConfig } from "vite";
import { prefPages } from "./pref-pages.ts";

export default defineConfig({
  plugins: [prefPages()],
  // Vite 8 の既定（Safari 16.4〜）だと、幅の条件が range 構文になり、古い iPhone で並びが崩れる
  build: { target: ["chrome107", "edge107", "firefox104", "safari16"] },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
});
