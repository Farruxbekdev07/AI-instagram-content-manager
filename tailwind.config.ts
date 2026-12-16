import type { Config } from "tailwindcss";
const config: Config = { content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"], theme: { extend: { colors: { ink: "#171717", muted: "#737373", canvas: "#f7f7f5", line: "#e8e8e5", brand: "#6758e8" }, boxShadow: { panel: "0 8px 30px rgba(20,20,20,.04)" } } }, plugins: [] };
export default config;