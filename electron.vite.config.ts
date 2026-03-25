import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import solid from 'vite-plugin-solid'
import { resolve, join } from 'path'
import { cpSync, mkdirSync, existsSync } from 'fs'
import type { Plugin } from 'vite'
import serveStatic from 'serve-static'

/**
 * Cesium static asset plugin for electron-vite.
 * CesiumJS needs Workers, Assets, ThirdParty, and Widgets at runtime.
 * This plugin:
 * - Dev: serves them via middleware at /cesium/
 * - Build: copies them to the output alongside index.html
 */
function cesiumPlugin(): Plugin {
  const cesiumDev = resolve(__dirname, 'node_modules/cesium/Build/CesiumUnminified')
  const cesiumProd = resolve(__dirname, 'node_modules/cesium/Build/Cesium')
  let isBuild = false

  return {
    name: 'vantage-cesium',

    config(_config, { command }) {
      isBuild = command === 'build'

      // Tell CesiumJS where to find its static files
      return {
        define: {
          CESIUM_BASE_URL: JSON.stringify(isBuild ? './cesium/' : '/cesium/')
        }
      }
    },

    // Dev: serve Cesium static files
    configureServer({ middlewares }) {
      middlewares.use('/cesium/', serveStatic(cesiumDev, {
        setHeaders: (res: any) => {
          res.setHeader('Access-Control-Allow-Origin', '*')
        }
      }))
    },

    // Build: copy Cesium Workers/Assets/Widgets to output
    async closeBundle() {
      if (!isBuild) return

      // electron-vite renders to out/renderer/ (root is 'src')
      const outBase = resolve(__dirname, 'out/renderer/cesium')

      try {
        const source = cesiumProd

        mkdirSync(outBase, { recursive: true })

        for (const dir of ['Assets', 'ThirdParty', 'Workers', 'Widgets']) {
          const src = join(source, dir)
          const dest = join(outBase, dir)
          if (existsSync(src)) {
            cpSync(src, dest, { recursive: true })
          }
        }

        console.log('Cesium static assets copied to output')
      } catch (err) {
        console.error('Failed to copy Cesium assets:', err)
      }
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/preload.ts')
        }
      }
    }
  },
  renderer: {
    root: 'src',
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/index.html')
        }
      },
      // CesiumJS is large but this is Electron, not web - size doesn't matter
      chunkSizeWarningLimit: 5000
    },
    plugins: [solid(), cesiumPlugin()],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src')
      }
    }
  }
})
