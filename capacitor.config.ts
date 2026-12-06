import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.larenex.crm",
  appName: "Larenex CRM",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
