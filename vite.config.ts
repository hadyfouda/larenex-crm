import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  base: "./",
  plugins: [
    tailwindcss(),
    react(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5174,
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        // Long-lived vendor chunks, so an app deploy does not bust their cache.
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          const m = id.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/g);
          const pkg = m ? m[m.length - 1].slice("node_modules/".length) : "";
          if (pkg === "react" || pkg === "react-dom" || pkg === "scheduler") return "react";
          if (pkg.startsWith("@supabase/")) return "supabase";
          // clsx is shared by `cn` and recharts: pin it here, or it lands in "charts" and the entry would load charts eagerly.
          if (pkg.startsWith("@radix-ui/") || pkg === "sonner" || pkg === "clsx" || pkg === "tailwind-merge" || pkg === "class-variance-authority") return "radix";
          if (
            pkg === "recharts" || pkg.startsWith("d3-") || pkg === "victory-vendor" || pkg === "redux" ||
            pkg.startsWith("@reduxjs/") || pkg === "immer" || pkg === "reselect" || pkg === "decimal.js-light" || pkg === "es-toolkit"
          ) return "charts";
        },
      },
    },
  },
});
