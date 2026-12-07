// Electron Forge configuration (CommonJS, since package.json is type:module).
module.exports = {
  packagerConfig: { asar: true, name: "Drone Radio Console" },
  makers: [
    { name: "@electron-forge/maker-zip", platforms: ["darwin", "linux", "win32"] },
    { name: "@electron-forge/maker-squirrel", config: {} },
    { name: "@electron-forge/maker-deb", config: {} },
  ],
  plugins: [
    {
      name: "@electron-forge/plugin-vite",
      config: {
        build: [
          { entry: "src/main.ts", config: "vite.main.config.ts", target: "main" },
          { entry: "src/preload.ts", config: "vite.preload.config.ts", target: "preload" },
        ],
        renderer: [{ name: "main_window", config: "vite.renderer.config.ts" }],
      },
    },
  ],
};
