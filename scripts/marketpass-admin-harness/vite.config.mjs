// TEST ONLY. Builds the screenshot harness: the real screens, with sign-in replaced by stand-ins.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

export default defineConfig({
  // The console prints the build mode; these are test screens, never to be read as production.
  mode: "test-harness",
  root: here,
  envDir: here,
  css: { postcss: root },
  define: {
    "import.meta.env.VITE_MARKETPASS_IMAGE_STUDIO_ROUTE": '"on"',
    __BUILD_ID__: '"harness"', __BUILD_TIME__: '"harness"',
  },
  plugins: [react()],
  resolve: {
    alias: [
      { find: "@/integrations/supabase/client", replacement: path.join(here, "stubs/supabase.js") },
      { find: "@/contexts/AuthContext", replacement: path.join(here, "stubs/auth.js") },
      { find: "@", replacement: path.join(root, "src") },
    ],
    dedupe: ["react", "react-dom"],
  },
  build: { chunkSizeWarningLimit: 4000 },
});
